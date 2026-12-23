// Files the owner attaches in the chat's prompt box (docs/chat.md, "Attachments"): a picked,
// pasted or dropped file is saved under the data folder, in a folder of the hosted session's own,
// under a name the server makes, and the prompt names it as `@path`, which Claude Code reads as it
// reads any file a prompt names. What is kept is checked on its bytes, not on what the page says
// it is: an image (PNG, JPEG, GIF, WebP; an iPhone's HEIC becomes a JPEG first, heic.ts), a PDF, or
// text (UTF-8 without NUL bytes), at most ATTACHMENT_MAX bytes. Images are served back to the page for the conversation's thumbnails, as
// images only, never with a type a browser would run.
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { ChatAttachment } from '../shared/types.ts';
import { homeDir } from './paths.ts';

/** The largest file kept: an image Claude Code can read, a long log or a PDF of some pages. */
export const ATTACHMENT_MAX = 10 << 20;

export class AttachmentError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 413 | 415,
  ) {
    super(message);
  }
}

const HOSTED_ID = /^[\w-]{1,100}$/;
/** A name the server made: when, and eight random letters, then the kind's extension. */
export const ATTACHMENT_NAME = /^\d{8}-\d{6}-[a-z0-9]{8}\.[a-z0-9]{1,8}$/;

/** Extensions a text file keeps (so Claude Code and the person see what it is); else .txt. */
const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'log',
  'csv',
  'tsv',
  'json',
  'jsonl',
  'yaml',
  'yml',
  'toml',
  'xml',
  'html',
  'css',
  'scss',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'kt',
  'swift',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'php',
  'sh',
  'bash',
  'zsh',
  'sql',
  'diff',
  'patch',
  'ini',
  'conf',
  'env',
  'svg',
]);

export const isJpeg = (b: Uint8Array): boolean => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

const IMAGES: { type: string; ext: string; is: (b: Uint8Array) => boolean }[] = [
  {
    type: 'image/png',
    ext: 'png',
    is: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  },
  { type: 'image/jpeg', ext: 'jpg', is: isJpeg },
  {
    type: 'image/gif',
    ext: 'gif',
    is: (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38,
  },
  {
    type: 'image/webp',
    ext: 'webp',
    is: (b) =>
      Buffer.from(b.subarray(0, 4)).toString('latin1') === 'RIFF' &&
      Buffer.from(b.subarray(8, 12)).toString('latin1') === 'WEBP',
  },
];

/** What the bytes are, told by the bytes; null when they are none of what is kept. */
export function kindOf(
  bytes: Uint8Array,
  original: string,
): (Pick<ChatAttachment, 'kind' | 'type'> & { ext: string }) | null {
  const image = IMAGES.find((i) => i.is(bytes));
  if (image) return { kind: 'image', type: image.type, ext: image.ext };
  if (Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-') {
    return { kind: 'pdf', type: 'application/pdf', ext: 'pdf' };
  }
  if (bytes.includes(0)) return null;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const said = /\.([a-z0-9]{1,8})$/i.exec(original)?.[1]?.toLowerCase() ?? '';
  // An SVG is text to Claude, and never served back: a browser would run its scripts.
  return { kind: 'text', type: 'text/plain', ext: TEXT_EXTENSIONS.has(said) ? said : 'txt' };
}

/** The hosted session's own folder of attachments (made 0700 when first used). */
export function attachmentsDir(hostedId: string): string {
  if (!HOSTED_ID.test(hostedId)) throw new AttachmentError('no such session', 404);
  return join(homeDir(), 'attachments', hostedId);
}

const stamp = (at: Date) => at.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/** A new name for a file kept (ATTACHMENT_NAME). */
export const attachmentName = (ext: string, now = new Date()): string =>
  `${stamp(now)}-${randomBytes(8).toString('hex').slice(0, 8)}.${ext}`;

/** Keeps a file attached in the chat; the name it had is only shown, never part of the path. */
export function saveAttachment(
  hostedId: string,
  bytes: Uint8Array,
  original: string,
  now = new Date(),
): ChatAttachment {
  if (bytes.length === 0) throw new AttachmentError('The file is empty.', 400);
  if (bytes.length > ATTACHMENT_MAX) {
    throw new AttachmentError(`Larger than ${ATTACHMENT_MAX >> 20} MB.`, 413);
  }
  const kind = kindOf(bytes, original);
  if (!kind) {
    throw new AttachmentError(
      'Only images (PNG, JPEG, HEIC, GIF, WebP), PDFs and text files.',
      415,
    );
  }
  const dir = attachmentsDir(hostedId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(join(homeDir(), 'attachments'), 0o700);
  const name = attachmentName(kind.ext, now);
  const path = join(dir, name);
  writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' });
  // Shown as text only; control characters left out.
  const shown =
    [...original]
      .filter((ch) => (ch.codePointAt(0) ?? 0) >= 0x20 && ch !== '\u007f')
      .join('')
      .trim()
      .slice(0, 200) || name;
  return { path, name, original: shown, kind: kind.kind, type: kind.type, bytes: bytes.length };
}

/** An attachment by the name the server made; null when the name is not one, or it is gone. */
function fileOf(hostedId: string, name: string): string | null {
  if (!ATTACHMENT_NAME.test(name)) return null;
  const path = join(attachmentsDir(hostedId), name);
  return existsSync(path) ? path : null;
}

/** An attachment's size in bytes, without reading it; null when it is not kept (any more). */
export function attachmentSize(hostedId: string, name: string): number | null {
  const path = fileOf(hostedId, name);
  return path ? statSync(path).size : null;
}

/** An attached image, for the conversation's thumbnail: images only, by their bytes. */
export function attachmentImage(
  hostedId: string,
  name: string,
): { bytes: Buffer; type: string } | null {
  const path = fileOf(hostedId, name);
  if (!path) return null;
  const bytes = readFileSync(path);
  const image = IMAGES.find((i) => i.is(bytes));
  return image ? { bytes, type: image.type } : null;
}

/** Taken out of the box before it was sent: the file goes. */
export function removeAttachment(hostedId: string, name: string): boolean {
  const path = fileOf(hostedId, name);
  if (!path) return false;
  rmSync(path, { force: true });
  return true;
}

/** How long an attachment is kept without a conversation that shows it. */
export const ATTACHMENT_KEEP_DAYS = 30;
const DAY = 86_400_000;
const CHUNK = 1 << 20;

/** Which of `names` the file holds, read a piece at a time (a transcript can be hundreds of MB). */
function namedIn(path: string, names: readonly string[]): Set<string> {
  const found = new Set<string>();
  if (names.length === 0) return found;
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return found;
  }
  try {
    const longest = Math.max(...names.map((n) => n.length));
    const buffer = Buffer.alloc(CHUNK);
    let tail = '';
    for (;;) {
      const n = readSync(fd, buffer, 0, CHUNK, null);
      if (n <= 0) break;
      // Names are plain ASCII: latin1 keeps them whole, and the tail keeps one cut between reads.
      const text = tail + buffer.toString('latin1', 0, n);
      for (const name of names) if (!found.has(name) && text.includes(name)) found.add(name);
      if (found.size === names.length) break;
      tail = text.slice(-longest);
    }
  } finally {
    closeSync(fd);
  }
  return found;
}

/**
 * The hourly sweep's part (src/server/serve.ts): an attachment older than ATTACHMENT_KEEP_DAYS
 * (by its file's time) goes unless a transcript of its hosted session still names it, which is
 * what a conversation shows it from; one still named is kept and its time set to now, so it is
 * looked for again only after as long. `transcriptsOf` gives a hosted session's transcripts, none
 * for one Vitrine no longer knows. A folder left empty goes too. Returns how many files went.
 */
export function sweepAttachments(
  transcriptsOf: (hostedId: string) => string[],
  now = Date.now(),
): number {
  const root = join(homeDir(), 'attachments');
  let hosted: string[];
  try {
    hosted = readdirSync(root);
  } catch {
    return 0;
  }
  let gone = 0;
  for (const id of hosted) {
    if (!HOSTED_ID.test(id)) continue;
    const dir = join(root, id);
    let names: string[];
    try {
      names = readdirSync(dir).filter((name) => ATTACHMENT_NAME.test(name));
    } catch {
      continue;
    }
    const old = names.filter((name) => {
      try {
        return statSync(join(dir, name)).mtimeMs + ATTACHMENT_KEEP_DAYS * DAY <= now;
      } catch {
        return false;
      }
    });
    if (old.length === 0) continue;
    const shown = new Set<string>();
    for (const transcript of transcriptsOf(id)) {
      for (const name of namedIn(
        transcript,
        old.filter((n) => !shown.has(n)),
      ))
        shown.add(name);
      if (shown.size === old.length) break;
    }
    for (const name of old) {
      const path = join(dir, name);
      if (shown.has(name)) {
        const at = new Date(now);
        utimesSync(path, at, at);
      } else {
        rmSync(path, { force: true });
        gone++;
      }
    }
    try {
      if (readdirSync(dir).length === 0) rmdirSync(dir);
    } catch {
      // another sweep or a new file: left as it is
    }
  }
  return gone;
}
