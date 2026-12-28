// Files dropped on the desktop app's window (docs/desktop.md, "Dropped files"), as plain data: which
// become a path in the chat's message and which a copy attached to it, and how a path is written
// there and in a terminal. The app says what was dropped (lib/desktop-app.ts); a browser never tells
// a page a file's path, so there every file is a copy as before.
import { mention, tooBig } from './attachments';
import type { DroppedFile } from './desktop-app';

const TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  pdf: 'application/pdf',
};

/** A file's type by its name, as a browser gives it; empty for one the chat takes as text. */
export const typeOf = (name: string): string =>
  TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? '';

/** A path from the folder it is in; null for the folder itself and for one outside it. */
export function within(folder: string | null | undefined, path: string): string | null {
  const root = folder?.replace(/\/+$/, '');
  return root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : null;
}

export interface Taken {
  /** Written in the message as their paths. */
  paths: DroppedFile[];
  /** Attached as copies. */
  copies: DroppedFile[];
}

/**
 * What a chat makes of a drop. A picture is a copy always: Claude sees it. Another file of the
 * session's folder is its path, as Claude can open it there; from elsewhere it is a copy. A folder,
 * and a file too large to attach, can only be a path.
 */
export function taken(files: readonly DroppedFile[], folder: string | null | undefined): Taken {
  const asPath = (f: DroppedFile) =>
    f.folder ||
    tooBig(f.size) ||
    (!typeOf(f.name).startsWith('image/') && within(folder, f.path) !== null);
  return { paths: files.filter(asPath), copies: files.filter((f) => !asPath(f)) };
}

/** Whether it can be a copy at all. */
export const canCopy = (f: DroppedFile): boolean => !f.folder && !tooBig(f.size);

/**
 * Paths as the message has them, each as the @ menu writes one: from the session's folder where
 * they are in it.
 */
export const pathWords = (
  files: readonly DroppedFile[],
  folder: string | null | undefined,
): string => files.map((f) => mention(within(folder, f.path) ?? f.path)).join(' ');

/** Words put in at a place of a text, with a space on each side that needs one. */
export function spaced(text: string, words: string, from: number, to: number): string {
  const before = from > 0 && !/\s$/.test(text.slice(0, from)) ? ' ' : '';
  return `${before}${words}${/^\s/.test(text.slice(to)) ? '' : ' '}`;
}

/** The text without words put in before; as it is when they have been changed since. */
export function without(text: string, words: string): string {
  const at = text.lastIndexOf(words);
  if (at < 0) return text;
  const after = text.slice(at + words.length);
  return text.slice(0, at) + (/\s$|^$/.test(text.slice(0, at)) ? after.replace(/^ /, '') : after);
}

const PLAIN = /^[\p{L}\p{N}_/.,:=@%+-]+$/u;
/** A line's end among them, which a terminal takes for Enter. */
const CONTROL = /\p{Cc}/u;

/**
 * Paths for a terminal's prompt, each in quotes when a shell would read anything in it, with a space
 * after the last and never an Enter; empty when none can be written so.
 */
export function shellWords(files: readonly DroppedFile[]): string {
  const quoted = files
    .map((f) => f.path)
    .filter((path) => !CONTROL.test(path))
    .map((path) => (PLAIN.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`));
  return quoted.length > 0 ? `${quoted.join(' ')} ` : '';
}
