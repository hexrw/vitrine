// A small streaming tar (POSIX ustar, with pax headers for long paths), so a
// backup of many gigabytes of video is written and read a megabyte at a time.
import { closeSync, openSync, readSync } from 'node:fs';

const BLOCK = 512;
const CHUNK = 1 << 20;
const MAX_OCTAL_SIZE = 8 ** 11 - 1;

export interface TarEntry {
  /** Path inside the archive, with forward slashes. */
  path: string;
  size: number;
  mtime: number;
  /**
   * A file to copy in, a file already open (read from its start; whoever opened it closes it),
   * or the bytes themselves.
   */
  source: { file: string } | { fd: number } | { bytes: Uint8Array };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function writeString(block: Uint8Array, offset: number, length: number, text: string): void {
  block.set(encoder.encode(text).subarray(0, length), offset);
}

function writeOctal(block: Uint8Array, offset: number, length: number, value: number): void {
  writeString(
    block,
    offset,
    length,
    `${Math.floor(value)
      .toString(8)
      .padStart(length - 1, '0')}\0`,
  );
}

function header(path: string, size: number, mtime: number, type: string): Uint8Array {
  const block = new Uint8Array(BLOCK);
  // Long paths go in a pax header first; the name field gets a short stand-in.
  const name = encoder.encode(path).length <= 100 ? path : path.slice(-100).replace(/^[^/]*\//, '');
  writeString(block, 0, 100, name);
  writeOctal(block, 100, 8, 0o644);
  writeOctal(block, 108, 8, 0);
  writeOctal(block, 116, 8, 0);
  writeOctal(block, 124, 12, Math.min(size, MAX_OCTAL_SIZE));
  writeOctal(block, 136, 12, mtime / 1000);
  block.fill(0x20, 148, 156);
  writeString(block, 156, 1, type);
  writeString(block, 257, 6, 'ustar\0');
  writeString(block, 263, 2, '00');
  let sum = 0;
  for (const byte of block) sum += byte;
  writeString(block, 148, 8, `${sum.toString(8).padStart(6, '0')}\0 `);
  return block;
}

/** A pax record: "<length> key=value\n", the length counting itself. */
function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  const base = encoder.encode(body).length;
  let digits = String(base).length;
  if (String(base + digits).length > digits) digits++;
  return `${base + digits}${body}`;
}

const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK;

/** The pax header an entry needs, or null when ustar holds it. */
function pax(entry: TarEntry): Uint8Array | null {
  const records: string[] = [];
  if (encoder.encode(entry.path).length > 100) records.push(paxRecord('path', entry.path));
  if (entry.size > MAX_OCTAL_SIZE) records.push(paxRecord('size', String(entry.size)));
  return records.length > 0 ? encoder.encode(records.join('')) : null;
}

/** Bytes the archive of these entries takes, so a download can say its length. */
export function tarSize(entries: TarEntry[]): number {
  let total = BLOCK * 2;
  for (const entry of entries) {
    const extra = pax(entry);
    if (extra) total += BLOCK + extra.length + padding(extra.length);
    total += BLOCK + entry.size + padding(entry.size);
  }
  return total;
}

/**
 * The archive, chunk by chunk. A file that shrank or vanished since its size
 * was taken is padded with zeros, so the archive stays readable.
 */
export async function* tarChunks(entries: Iterable<TarEntry>): AsyncGenerator<Uint8Array> {
  for (const entry of entries) {
    const extra = pax(entry);
    if (extra) {
      yield header(`PaxHeaders/${entry.path.slice(-80)}`, extra.length, entry.mtime, 'x');
      yield extra;
      if (padding(extra.length)) yield new Uint8Array(padding(extra.length));
    }
    yield header(entry.path, entry.size, entry.mtime, '0');
    let left = entry.size;
    if ('bytes' in entry.source) {
      yield entry.source.bytes.subarray(0, entry.size);
      left -= Math.min(entry.size, entry.source.bytes.length);
    } else {
      const own = 'file' in entry.source;
      let fd: number | null = null;
      try {
        fd = 'fd' in entry.source ? entry.source.fd : openSync(entry.source.file, 'r');
        const buffer = Buffer.alloc(Math.min(CHUNK, Math.max(left, 1)));
        while (left > 0) {
          const n = readSync(fd, buffer, 0, Math.min(buffer.length, left), entry.size - left);
          if (n <= 0) break;
          yield Uint8Array.from(buffer.subarray(0, n));
          left -= n;
        }
      } catch {
        // gone since its size was taken: zeros below
      } finally {
        if (own && fd !== null) closeSync(fd);
      }
    }
    while (left > 0) {
      const n = Math.min(left, CHUNK);
      yield new Uint8Array(n);
      left -= n;
    }
    if (padding(entry.size)) yield new Uint8Array(padding(entry.size));
  }
  yield new Uint8Array(BLOCK * 2);
}

export interface TarReadEntry {
  path: string;
  size: number;
  /** Where its bytes start in the archive. */
  offset: number;
  type: string;
}

function parseOctal(block: Uint8Array, offset: number, length: number): number {
  const text = decoder
    .decode(block.subarray(offset, offset + length))
    .replace(/[\0 ].*$/s, '')
    .trim();
  return text ? Number.parseInt(text, 8) : 0;
}

function parseString(block: Uint8Array, offset: number, length: number): string {
  const raw = block.subarray(offset, offset + length);
  const end = raw.indexOf(0);
  return decoder.decode(end < 0 ? raw : raw.subarray(0, end));
}

/** Throws when the archive is not a tar this module can read. */
export class TarError extends Error {}

/** Reads an archive's entries (files only), in order, without reading their contents. */
export function* tarEntries(fd: number): Generator<TarReadEntry> {
  const block = new Uint8Array(BLOCK);
  let position = 0;
  let paxPath: string | null = null;
  let paxSize: number | null = null;
  for (;;) {
    const n = readSync(fd, block, 0, BLOCK, position);
    if (n === 0) return;
    if (n < BLOCK) throw new TarError('the archive ends in the middle of a header');
    if (block.every((b) => b === 0)) return;
    if (parseString(block, 257, 5) !== 'ustar') throw new TarError('not a tar archive');
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : (block[i] ?? 0);
    if (sum !== parseOctal(block, 148, 8)) throw new TarError('a damaged header (checksum)');
    const type = parseString(block, 156, 1) || '0';
    const size = paxSize ?? parseOctal(block, 124, 12);
    const prefix = parseString(block, 345, 155);
    const name = parseString(block, 0, 100);
    const path = paxPath ?? (prefix ? `${prefix}/${name}` : name);
    const offset = position + BLOCK;
    position = offset + size + padding(size);
    if (type === 'x') {
      const data = new Uint8Array(size);
      readSync(fd, data, 0, size, offset);
      paxPath = null;
      paxSize = null;
      for (const line of decoder.decode(data).split('\n')) {
        const m = /^\d+ ([^=]+)=(.*)$/.exec(line);
        if (m?.[1] === 'path') paxPath = m[2] ?? null;
        if (m?.[1] === 'size') paxSize = Number(m[2]);
      }
      continue;
    }
    paxPath = null;
    paxSize = null;
    if (type === '0' || type === '\0') yield { path, size, offset, type };
  }
}

/** Copies an entry's bytes from the archive to `write`, a megabyte at a time. */
export function copyEntry(
  fd: number,
  entry: TarReadEntry,
  write: (chunk: Uint8Array) => void,
): void {
  const buffer = Buffer.alloc(Math.min(CHUNK, Math.max(entry.size, 1)));
  let left = entry.size;
  let position = entry.offset;
  while (left > 0) {
    const n = readSync(fd, buffer, 0, Math.min(buffer.length, left), position);
    if (n <= 0) throw new TarError('the archive ends in the middle of a file');
    write(buffer.subarray(0, n));
    left -= n;
    position += n;
  }
}
