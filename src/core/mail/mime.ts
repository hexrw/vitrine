// One mail's raw bytes read as headers, a text part, an HTML part and the attachments' names and
// sizes (docs/mail.md, "Reading a mail"): multipart at any depth (bounded), base64 and
// quoted-printable, common charsets, encoded words in headers (RFC 2047) and parameters
// (RFC 2231). Every string here comes from a mail and is data. No dependency, no network; the
// attachments' bytes are never decoded.

/** A header as the mail wrote it: lower-cased name, the value unfolded and still encoded. */
export interface RawHeader {
  name: string;
  value: string;
}

export interface MailAddress {
  address: string;
  name: string | null;
}

export interface MailAttachment {
  /** Its file name as the mail gives it, or a made one ("part 3.bin"). */
  name: string;
  type: string;
  /** Decoded bytes, counted without decoding. */
  size: number;
}

export interface MimeMail {
  headers: RawHeader[];
  /** The first text/plain part that is not an attachment, decoded. */
  text: string | null;
  /** The first text/html part that is not an attachment, decoded, still HTML. */
  html: string | null;
  attachments: MailAttachment[];
  /** What was left out, in words: a part past the limits, a mail cut short. */
  notes: string[];
}

const MAX_DEPTH = 12;
const MAX_PARTS = 300;
const MAX_HEADER_BYTES = 256 * 1024;

const CRLF2 = Buffer.from('\r\n\r\n');
const LF2 = Buffer.from('\n\n');

/** The header block (as latin1 text) and the body after the first empty line. */
export function splitMessage(raw: Buffer): { head: string; body: Buffer } {
  const a = raw.indexOf(CRLF2);
  const b = raw.indexOf(LF2);
  let end = -1;
  let skip = 0;
  if (a !== -1 && (b === -1 || a <= b)) {
    end = a;
    skip = 4;
  } else if (b !== -1) {
    end = b;
    skip = 2;
  }
  if (end === -1)
    return { head: raw.subarray(0, MAX_HEADER_BYTES).toString('latin1'), body: Buffer.alloc(0) };
  return {
    head: raw.subarray(0, Math.min(end, MAX_HEADER_BYTES)).toString('latin1'),
    body: raw.subarray(end + skip),
  };
}

/** Header lines unfolded, names lower-cased; at most 500. */
export function parseHeaders(head: string): RawHeader[] {
  const out: RawHeader[] = [];
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && out.length > 0) {
      const last = out[out.length - 1] as RawHeader;
      last.value += ` ${line.trim()}`;
      continue;
    }
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    if (out.length >= 500) break;
    out.push({
      name: line.slice(0, colon).trim().toLowerCase(),
      value: line.slice(colon + 1).trim(),
    });
  }
  return out;
}

export const header = (headers: readonly RawHeader[], name: string): string | null =>
  headers.find((h) => h.name === name)?.value ?? null;

// ------------------------------------------------------------------------------- charsets

const LATIN1 = new Set(['iso-8859-1', 'latin1', 'l1', 'us-ascii', 'ascii', 'iso_8859-1']);

/** Bytes in a charset as text: TextDecoder for the labels it knows, else Latin-1 or UTF-8. */
export function decodeCharset(bytes: Uint8Array, charset: string | null): string {
  const label = (charset ?? 'utf-8').trim().toLowerCase().replace(/^"|"$/g, '') || 'utf-8';
  if (label === 'utf-8' || label === 'utf8') return Buffer.from(bytes).toString('utf8');
  try {
    // Any label a message names: the constructor throws on one it lacks, which the catch handles.
    return new TextDecoder(label as Bun.Encoding).decode(bytes);
  } catch {
    // A label this runtime's TextDecoder lacks: Latin-1 for its family, UTF-8 for the rest.
    return LATIN1.has(label) || label.startsWith('iso-8859') || label.startsWith('windows-125')
      ? Buffer.from(bytes).toString('latin1')
      : Buffer.from(bytes).toString('utf8');
  }
}

/** A header's raw latin1 text as Unicode: 8-bit bytes are read as UTF-8 (RFC 6532). */
const rawHeaderText = (s: string): string =>
  /[\x80-\xff]/.test(s) ? Buffer.from(s, 'latin1').toString('utf8') : s;

const hexByte = (s: string): number | null =>
  /^[0-9A-Fa-f]{2}$/.test(s) ? Number.parseInt(s, 16) : null;

/** Quoted-printable bytes decoded: soft line breaks dropped, =XX read, the rest as it is. */
export function decodeQuotedPrintable(input: Buffer): Buffer {
  const out = Buffer.alloc(input.length);
  let n = 0;
  for (let i = 0; i < input.length; i++) {
    const c = input[i] as number;
    if (c !== 0x3d) {
      out[n++] = c;
      continue;
    }
    if (input[i + 1] === 0x0d && input[i + 2] === 0x0a) {
      i += 2;
      continue;
    }
    if (input[i + 1] === 0x0a) {
      i += 1;
      continue;
    }
    const byte = hexByte(input.subarray(i + 1, i + 3).toString('latin1'));
    if (byte === null) out[n++] = c;
    else {
      out[n++] = byte;
      i += 2;
    }
  }
  return out.subarray(0, n);
}

const base64Clean = (input: Buffer): string =>
  input.toString('latin1').replace(/[^A-Za-z0-9+/]/g, '');

const decodeBase64 = (input: Buffer): Buffer => Buffer.from(base64Clean(input), 'base64');

/** The decoded size of a part without decoding it. */
function decodedSize(body: Buffer, encoding: string): number {
  if (encoding === 'base64') return Math.floor((base64Clean(body).length * 3) / 4);
  if (encoding === 'quoted-printable') return decodeQuotedPrintable(body).length;
  return body.length;
}

function decodeTransfer(body: Buffer, encoding: string): Buffer {
  if (encoding === 'base64') return decodeBase64(body);
  if (encoding === 'quoted-printable') return decodeQuotedPrintable(body);
  return body;
}

// ----------------------------------------------------------------- encoded words, parameters

/** One encoded word's text, or null when it does not decode. */
function decodeWord(charset: string, enc: string, text: string): string | null {
  const cs = charset.split('*')[0] ?? charset;
  if (enc.toUpperCase() === 'B') return decodeCharset(Buffer.from(text, 'base64'), cs);
  const bytes = decodeQuotedPrintable(Buffer.from(text.replace(/_/g, ' '), 'latin1'));
  return decodeCharset(bytes, cs);
}

const ENCODED_WORD = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g;

/** A header value with its encoded words decoded; space between two encoded words dropped. */
export function decodeWords(value: string): string {
  const s = rawHeaderText(value);
  let out = '';
  let last = 0;
  let prevEncodedEnd = -1;
  for (const m of s.matchAll(ENCODED_WORD)) {
    const at = m.index ?? 0;
    const between = s.slice(last, at);
    if (!(prevEncodedEnd === last && /^[ \t]*$/.test(between))) out += between;
    out += decodeWord(m[1] ?? '', m[2] ?? '', m[3] ?? '') ?? m[0];
    last = at + m[0].length;
    prevEncodedEnd = last;
  }
  return out + s.slice(last);
}

/** A value and its parameters (`text/plain; charset="utf-8"`), RFC 2231's `name*` read too. */
export function parseParams(value: string): { value: string; params: Map<string, string> } {
  const parts: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i] as string;
    if (c === '\\' && quoted) {
      cur += value[i + 1] ?? '';
      i++;
    } else if (c === '"') quoted = !quoted;
    else if (c === ';' && !quoted) {
      parts.push(cur);
      cur = '';
    } else cur += c;
  }
  parts.push(cur);
  const params = new Map<string, string>();
  const continued = new Map<string, Array<{ n: number; text: string; encoded: boolean }>>();
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq <= 0) continue;
    const key = p.slice(0, eq).trim().toLowerCase();
    const v = p.slice(eq + 1).trim();
    const m = /^([^*]+)\*(\d+)?(\*)?$/.exec(key);
    if (!m) {
      params.set(key, decodeWords(v));
      continue;
    }
    const name = m[1] as string;
    const list = continued.get(name) ?? [];
    list.push({ n: Number(m[2] ?? 0), text: v, encoded: m[3] === '*' || m[2] === undefined });
    continued.set(name, list);
  }
  for (const [name, list] of continued) {
    list.sort((a, b) => a.n - b.n);
    let charset = 'utf-8';
    const bytes: Buffer[] = [];
    list.forEach((piece, i) => {
      let t = piece.text;
      if (piece.encoded && i === 0) {
        const q = /^([^']*)'[^']*'(.*)$/.exec(t);
        if (q) {
          charset = q[1] || charset;
          t = q[2] ?? '';
        }
      }
      bytes.push(
        piece.encoded
          ? Buffer.from(
              t.replace(/%([0-9A-Fa-f]{2})/g, (_, h: string) =>
                String.fromCharCode(Number.parseInt(h, 16)),
              ),
              'latin1',
            )
          : Buffer.from(t, 'latin1'),
      );
    });
    params.set(name, decodeCharset(Buffer.concat(bytes), charset));
  }
  return { value: (parts[0] ?? '').trim().toLowerCase(), params };
}

// ------------------------------------------------------------------------------- addresses

/** Splits on commas outside quotes, angle brackets and comments. */
function splitList(value: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  let angle = 0;
  let comment = 0;
  for (const c of value) {
    if (c === '"' && comment === 0) quoted = !quoted;
    else if (!quoted && c === '<') angle++;
    else if (!quoted && c === '>') angle = Math.max(0, angle - 1);
    else if (!quoted && c === '(') comment++;
    else if (!quoted && c === ')') comment = Math.max(0, comment - 1);
    if (c === ',' && !quoted && angle === 0 && comment === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

function oneAddress(raw: string): MailAddress | null {
  const angle = /<([^<>]*)>\s*(?:\([^)]*\))?\s*$/.exec(raw);
  if (angle) {
    const address = (angle[1] ?? '').trim();
    const name = decodeWords(raw.slice(0, angle.index).trim().replace(/^"|"$/g, '')).trim();
    return address ? { address, name: name || null } : null;
  }
  const bare = raw.replace(/\([^)]*\)/g, '').trim();
  return /\S@\S/.test(bare) ? { address: bare, name: null } : null;
}

/** The addresses of a From, To or Cc header, at most 100. */
export function parseAddresses(value: string | null): MailAddress[] {
  if (!value) return [];
  const out: MailAddress[] = [];
  for (const raw of splitList(rawHeaderText(value))) {
    // A group ("team: a@x, b@y;") keeps its members.
    const member = raw.replace(/^[^:<>"@]*:\s*/, '').replace(/;\s*$/, '');
    const a = oneAddress(member);
    if (a) out.push(a);
    if (out.length >= 100) break;
  }
  return out;
}

/** A Date header as epoch milliseconds, or null. */
export function parseDate(value: string | null): number | null {
  if (!value) return null;
  const at = Date.parse(value.replace(/\s*\([^)]*\)\s*$/, ''));
  return Number.isNaN(at) ? null : at;
}

// --------------------------------------------------------------------------------- the parts

interface Part {
  headers: RawHeader[];
  body: Buffer;
}

/** A multipart body's parts by its boundary; `closed` false when the closing line is missing. */
function splitMultipart(body: Buffer, boundary: string): { parts: Buffer[]; closed: boolean } {
  const marker = Buffer.from(`--${boundary}`, 'latin1');
  const starts: Array<{ at: number; end: number; close: boolean }> = [];
  let from = 0;
  while (from <= body.length) {
    const at = body.indexOf(marker, from);
    if (at === -1) break;
    const lineStart = at === 0 || body[at - 1] === 0x0a;
    const after = at + marker.length;
    const close = body[after] === 0x2d && body[after + 1] === 0x2d;
    let end = body.indexOf(0x0a, after);
    end = end === -1 ? body.length : end + 1;
    if (lineStart) starts.push({ at, end, close });
    from = after;
    if (lineStart && close) break;
    if (starts.length > MAX_PARTS) break;
  }
  const parts: Buffer[] = [];
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i] as { at: number; end: number; close: boolean };
    if (s.close) break;
    const next = starts[i + 1];
    let stop = next ? next.at : body.length;
    // The line break before the next boundary belongs to it.
    if (next && body[stop - 1] === 0x0a) stop -= body[stop - 2] === 0x0d ? 2 : 1;
    parts.push(body.subarray(s.end, Math.max(s.end, stop)));
  }
  return { parts, closed: starts.some((s) => s.close) };
}

function partOf(raw: Buffer): Part {
  const { head, body } = splitMessage(raw);
  return { headers: parseHeaders(head), body };
}

/**
 * A whole mail read: headers, the first text and HTML parts that are not attachments (decoded to
 * text in their charset), every other leaf part as an attachment's name, type and size. `cut`
 * says the bytes stop before the mail's end (a capped fetch), noted when a part is left open.
 */
export function parseMail(raw: Buffer, cut = false): MimeMail {
  const top = partOf(raw);
  const mail: MimeMail = {
    headers: top.headers,
    text: null,
    html: null,
    attachments: [],
    notes: [],
  };
  let parts = 0;
  let unclosed = false;
  const walk = (part: Part, depth: number): void => {
    if (++parts > MAX_PARTS) return;
    const ct = parseParams(header(part.headers, 'content-type') ?? 'text/plain');
    const type = ct.value.includes('/') ? ct.value : 'text/plain';
    const encoding = (header(part.headers, 'content-transfer-encoding') ?? '7bit')
      .trim()
      .toLowerCase();
    if (type.startsWith('multipart/')) {
      const boundary = ct.params.get('boundary');
      if (!boundary || depth >= MAX_DEPTH) return;
      const { parts: children, closed } = splitMultipart(part.body, boundary);
      if (!closed) unclosed = true;
      for (const child of children) walk(partOf(child), depth + 1);
      return;
    }
    const disposition = parseParams(header(part.headers, 'content-disposition') ?? '');
    const filename = disposition.params.get('filename') ?? ct.params.get('name') ?? null;
    const isAttachment = disposition.value === 'attachment' || filename !== null;
    if (!isAttachment && type === 'text/plain' && mail.text === null) {
      mail.text = decodeCharset(
        decodeTransfer(part.body, encoding),
        ct.params.get('charset') ?? null,
      );
      return;
    }
    if (!isAttachment && type === 'text/html' && mail.html === null) {
      mail.html = decodeCharset(
        decodeTransfer(part.body, encoding),
        ct.params.get('charset') ?? null,
      );
      return;
    }
    if (!isAttachment && type.startsWith('text/')) return;
    mail.attachments.push({
      name: filename?.trim() || `part ${parts}.${type === 'message/rfc822' ? 'eml' : 'bin'}`,
      type,
      size: decodedSize(part.body, encoding),
    });
  };
  walk(top, 0);
  if (parts > MAX_PARTS) mail.notes.push(`Only the first ${MAX_PARTS} parts were read.`);
  if (cut || unclosed) {
    mail.notes.push(
      cut
        ? 'The mail was read only in part: its end, and any part there, is missing.'
        : 'A multipart section has no closing line: the mail may be cut short.',
    );
  }
  return mail;
}
