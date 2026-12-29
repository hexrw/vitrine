// What a move between two computers is made of on disk: parts, each a file in the move's own folder
// (0700) with its SHA-256, and trees of files kept in one part. A tree is a tar as a backup's
// (src/core/tar.ts) whose first entry lists what it holds: each file's path, mode, time and
// SHA-256, each folder (an empty one too) and each link. The files themselves are named by number,
// so no name of theirs is ever read as a path of the archive. What arrives was written on another
// computer: every path is checked to lie inside the folder it goes to, links are made last, so
// nothing is written through one, and no file that is there already is written over.
import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readFileSync, statSync, writeSync } from 'node:fs';
import {
  chmod,
  cp,
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  rename,
  rm,
  symlink,
  utimes,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { copyEntry, type TarEntry, TarError, tarChunks, tarEntries } from '../tar.ts';

/** Why a move cannot go on, in a word for the code and a sentence for the person. */
export class MoveError extends Error {
  constructor(
    readonly code: MoveRefusal,
    message: string,
  ) {
    super(message);
  }
}

export type MoveRefusal =
  /** The session's file, its folder or its git work changed while it was packed. */
  | 'still-written'
  | 'no-conversation'
  /** Something with that name or id is there already. */
  | 'exists'
  /** Two other project folders hold the id: Claude Code would find neither. */
  | 'ambiguous'
  /** What arrived is not what left, or cannot be read. */
  | 'damaged'
  /** The conversation there is not the beginning of the one that comes. */
  | 'diverged'
  | 'too-big'
  | 'home-folder'
  /** A rebase, a merge or the like is under way. */
  | 'under-way'
  | 'submodule'
  | 'no-commit'
  /** Files kept in Git LFS that only this computer has. */
  | 'lfs'
  /** The repository there lacks a commit the bundle builds on. */
  | 'base-missing'
  | 'git-failed'
  /** Its records say something this version cannot read. */
  | 'version';

/** One file of a pack. */
export interface Part {
  name: string;
  size: number;
  sha256: string;
}

const CHUNK = 1 << 20;
/** A session's id as a file name: it cannot leave its folder (src/core/removal.ts has the same). */
const ID = /^[\w-][\w.-]{0,199}$/;

export function checkId(id: string): string {
  if (!ID.test(id)) throw new MoveError('damaged', `not a session’s id: ${id.slice(0, 60)}`);
  return id;
}

/** A file's SHA-256 and size, read a megabyte at a time without holding up the event loop. */
export async function hashFile(path: string): Promise<{ sha256: string; size: number }> {
  const hash = createHash('sha256');
  const file = await open(path, 'r');
  let size = 0;
  try {
    const buffer = Buffer.alloc(CHUNK);
    for (;;) {
      const { bytesRead } = await file.read(buffer, 0, CHUNK, size);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      size += bytesRead;
    }
  } finally {
    await file.close();
  }
  return { sha256: hash.digest('hex'), size };
}

/** Copies a file to a new one (0600) and answers the hash of what was written. */
export async function copyHashed(
  from: string,
  to: string,
): Promise<{ sha256: string; size: number }> {
  const hash = createHash('sha256');
  const source = await open(from, 'r');
  let size = 0;
  try {
    const target = await open(to, 'wx', 0o600);
    try {
      const buffer = Buffer.alloc(CHUNK);
      for (;;) {
        const { bytesRead } = await source.read(buffer, 0, CHUNK, size);
        if (bytesRead === 0) break;
        const bytes = buffer.subarray(0, bytesRead);
        hash.update(bytes);
        await target.writeFile(bytes);
        size += bytesRead;
      }
    } finally {
      await target.close();
    }
  } finally {
    await source.close();
  }
  return { sha256: hash.digest('hex'), size };
}

/** The part `name` of the pack in `dir`, as it stands. */
export async function partOf(dir: string, name: string): Promise<Part> {
  return { name, ...(await hashFile(join(dir, name))) };
}

/** Refuses a part that is not, byte for byte, the one that was packed. */
export async function checkPart(dir: string, part: Part): Promise<string> {
  const path = join(dir, checkId(part.name));
  let now: { sha256: string; size: number };
  try {
    now = await hashFile(path);
  } catch {
    throw new MoveError('damaged', `${part.name} did not arrive`);
  }
  if (now.size !== part.size || now.sha256 !== part.sha256) {
    throw new MoveError('damaged', `${part.name} is not what was sent (its SHA-256 differs)`);
  }
  return path;
}

// ------------------------------------------------------------------ trees

export interface TreeEntry {
  /** With forward slashes, inside the tree. */
  path: string;
  kind: 'file' | 'dir' | 'link';
  mode: number;
  mtimeMs: number;
  /** A file's. */
  size?: number;
  sha256?: string;
  /** Where a link points, as it is written. */
  target?: string;
}

export interface Tree {
  entries: TreeEntry[];
  /** What cannot be carried (a socket, a pipe, a device), by path. */
  special: string[];
  files: number;
  bytes: number;
}

const TREE_VERSION = 1;
const TREE_INDEX = 'tree.json';
/** The list of a tree's files is read whole: 200 bytes a file make this a million of them. */
const TREE_INDEX_MAX = 256 << 20;

const byPath = (a: { path: string }, b: { path: string }) =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

/** What to put in a tree: a file or folder of this computer, and its path in the tree ('' its root). */
export interface TreeSource {
  from: string;
  as: string;
}

export interface WalkOptions {
  /** Left out, with all it holds. */
  leave?: (path: string, kind: TreeEntry['kind']) => boolean;
  /** Stops with `too-big` past this. */
  maxBytes?: number;
}

/** Lists the files, folders and links under each source, links never followed. Hashes nothing. */
export async function walkTree(
  sources: readonly TreeSource[],
  { leave, maxBytes = Number.POSITIVE_INFINITY }: WalkOptions = {},
): Promise<Tree> {
  const tree: Tree = { entries: [], special: [], files: 0, bytes: 0 };
  const walk = async (from: string, path: string): Promise<void> => {
    const st = await lstat(from);
    const kind = st.isDirectory()
      ? 'dir'
      : st.isFile()
        ? 'file'
        : st.isSymbolicLink()
          ? 'link'
          : null;
    if (kind === null) {
      tree.special.push(path);
      return;
    }
    if (path !== '' && leave?.(path, kind)) return;
    const entry: TreeEntry = { path, kind, mode: st.mode & 0o777, mtimeMs: st.mtimeMs };
    if (kind === 'file') {
      entry.size = st.size;
      tree.files++;
      tree.bytes += st.size;
      if (tree.bytes > maxBytes) throw new MoveError('too-big', 'more than can be carried');
    }
    if (kind === 'link') entry.target = await readlink(from);
    if (path !== '') tree.entries.push(entry);
    if (kind !== 'dir') return;
    for (const name of (await readdir(from)).sort()) {
      await walk(join(from, name), path === '' ? name : `${path}/${name}`);
    }
  };
  for (const { from, as } of sources) await walk(from, as);
  tree.entries.sort(byPath);
  return tree;
}

/** Where in this computer an entry of the tree lies. */
function placeOf(sources: readonly TreeSource[], path: string): string {
  for (const { from, as } of sources) {
    if (as === '') return join(from, path);
    if (path === as) return from;
    if (path.startsWith(`${as}/`)) return join(from, path.slice(as.length + 1));
  }
  throw new Error(`${path} is in none of the tree’s sources`);
}

/**
 * One hash of what a tree holds: every path with what is there (a file's bytes, a link's target)
 * and whether it can be run. Times and the rest of a mode are left out: they differ between two
 * computers that hold the same files.
 */
export function treeHash(entries: readonly TreeEntry[]): string {
  const hash = createHash('sha256');
  for (const e of [...entries].sort(byPath)) {
    const run = e.kind === 'file' && (e.mode & 0o100) !== 0;
    hash.update(`${JSON.stringify([e.path, e.kind, run, e.sha256 ?? e.target ?? null])}\n`);
  }
  return hash.digest('hex');
}

/** The tree with each file's SHA-256; `still-written` when a file is not what the walk found. */
export async function hashTree(sources: readonly TreeSource[], tree: Tree): Promise<Tree> {
  const entries: TreeEntry[] = [];
  for (const entry of tree.entries) {
    if (entry.kind !== 'file') {
      entries.push(entry);
      continue;
    }
    let now: { sha256: string; size: number };
    try {
      now = await hashFile(placeOf(sources, entry.path));
    } catch {
      throw new MoveError('still-written', `${entry.path} went while it was being read`);
    }
    if (now.size !== entry.size) {
      throw new MoveError('still-written', `${entry.path} changed while it was being read`);
    }
    entries.push({ ...entry, sha256: now.sha256 });
  }
  return { ...tree, entries };
}

/** Writes the sources into the part `name` of `dir`: its files, modes, empty folders and links. */
export async function packTree(
  dir: string,
  name: string,
  sources: readonly TreeSource[],
  options: WalkOptions = {},
): Promise<{ part: Part; tree: Tree; hash: string }> {
  const tree = await hashTree(sources, await walkTree(sources, options));
  const index = Buffer.from(JSON.stringify({ version: TREE_VERSION, entries: tree.entries }));
  const files = tree.entries.filter((e) => e.kind === 'file');
  const entries: TarEntry[] = [
    { path: TREE_INDEX, size: index.length, mtime: 0, source: { bytes: index } },
    ...files.map((e, n) => ({
      path: `f/${n}`,
      size: e.size ?? 0,
      mtime: 0,
      source: { file: placeOf(sources, e.path) },
    })),
  ];
  const out = await open(join(dir, name), 'wx', 0o600);
  try {
    for await (const chunk of tarChunks(entries)) await out.writeFile(chunk);
  } finally {
    await out.close();
  }
  // A file that shrank is padded in the tar: what was packed is what was listed, or nothing is.
  for (const e of files) {
    const st = await lstat(placeOf(sources, e.path)).catch(() => null);
    if (st?.size !== e.size || st?.mtimeMs !== e.mtimeMs) {
      await rm(join(dir, name), { force: true });
      throw new MoveError('still-written', `${e.path} changed while it was being packed`);
    }
  }
  return { part: await partOf(dir, name), tree, hash: treeHash(tree.entries) };
}

/**
 * The paths a Mac's disk takes for one: the same but for upper and lower case, or for how an accent
 * is written (one letter, or a letter and a mark). Linux keeps them apart.
 */
export function twinNames(paths: Iterable<string>): string[][] {
  const alike = new Map<string, Set<string>>();
  for (const path of paths) {
    const key = path.normalize('NFC').toLowerCase();
    alike.set(key, (alike.get(key) ?? new Set()).add(path));
  }
  return [...alike.values()].filter((names) => names.size > 1).map((names) => [...names].sort());
}

const inodeAt = (path: string): string | null => {
  try {
    const st = statSync(path, { throwIfNoEntry: false });
    return st ? `${st.dev}:${st.ino}` : null;
  } catch {
    return null;
  }
};

/**
 * Whether the disk at a path takes such names for one: the nearest folder that is there and has a
 * letter in its name is looked up in the other case. Writes nothing.
 */
export function foldsNames(path: string, inode: (path: string) => string | null = inodeAt) {
  for (let at = path; at !== dirname(at); at = dirname(at)) {
    const name = basename(at);
    const other = name === name.toLowerCase() ? name.toUpperCase() : name.toLowerCase();
    const is = other === name ? null : inode(at);
    if (is !== null) return inode(join(dirname(at), other)) === is;
  }
  return false;
}

/** Whether a path from another computer stays inside the folder it is joined to. */
export const insidePath = (path: unknown): path is string =>
  typeof path === 'string' &&
  path !== '' &&
  !path.includes('\0') &&
  !path.split('/').some((name) => name === '' || name === '.' || name === '..');

function readIndex(fd: number, first: ReturnType<typeof tarEntries>): TreeEntry[] {
  const bad = (why: string) => new MoveError('damaged', `an archive that cannot be read: ${why}`);
  const head = first.next();
  if (head.done || head.value.path !== TREE_INDEX || head.value.size > TREE_INDEX_MAX) {
    throw bad('it does not start with its list');
  }
  const chunks: Uint8Array[] = [];
  copyEntry(fd, head.value, (chunk) => chunks.push(Uint8Array.from(chunk)));
  const given = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
    version?: unknown;
    entries?: unknown;
  };
  if (given.version !== TREE_VERSION || !Array.isArray(given.entries)) throw bad('its version');
  const seen = new Map<string, TreeEntry['kind']>();
  for (const e of given.entries as TreeEntry[]) {
    if (!insidePath(e?.path) || seen.has(e.path)) throw bad('a path that leaves its folder');
    if (e.kind === 'file' ? typeof e.sha256 !== 'string' || typeof e.size !== 'number' : false) {
      throw bad(`${e.path} without its hash`);
    }
    if (e.kind === 'link' && typeof e.target !== 'string') throw bad(`${e.path} without its end`);
    if (!['file', 'dir', 'link'].includes(e.kind)) throw bad(`${e.path} is of no known kind`);
    seen.set(e.path, e.kind);
  }
  // Nothing lies under what is no folder.
  for (const path of seen.keys()) {
    for (let up = dirname(path); up !== '.'; up = dirname(up)) {
      if (seen.has(up) && seen.get(up) !== 'dir') throw bad(`${path} lies under a file`);
    }
  }
  return given.entries as TreeEntry[];
}

/** What the tree in this archive holds, without unpacking it. */
export function readTree(archive: string): TreeEntry[] {
  const fd = openSync(archive, 'r');
  try {
    return readIndex(fd, tarEntries(fd));
  } catch (error) {
    if (error instanceof MoveError) throw error;
    throw new MoveError('damaged', `an archive that cannot be read: ${(error as Error).message}`);
  } finally {
    closeSync(fd);
  }
}

/**
 * Unpacks a tree into `dest`, which is made when it is not there. `place` says where an entry goes
 * under it (null: left out). Nothing that is there already is written over: `exists`. Each file is
 * checked against its SHA-256 as it is written.
 */
export async function unpackTree(
  archive: string,
  dest: string,
  place: (path: string) => string | null = (path) => path,
): Promise<TreeEntry[]> {
  const fd = openSync(archive, 'r');
  try {
    const reader = tarEntries(fd);
    const entries = readIndex(fd, reader);
    await mkdir(dest, { recursive: true, mode: 0o700 });
    const at = (entry: TreeEntry): string | null => {
      const path = place(entry.path);
      if (path === null) return null;
      if (!insidePath(path)) throw new MoveError('damaged', `${path} leaves its folder`);
      return join(dest, path);
    };
    const dirs = entries.filter((e) => e.kind === 'dir');
    for (const e of dirs) {
      const path = at(e);
      if (path) await mkdir(path, { recursive: true, mode: 0o700 });
    }
    const files = entries.filter((e) => e.kind === 'file');
    let n = 0;
    for (const packed of reader) {
      const e = files[n];
      if (!e || packed.path !== `f/${n}` || packed.size !== e.size) {
        throw new MoveError('damaged', 'an archive that holds other files than its list');
      }
      n++;
      const path = at(e);
      if (!path) continue;
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      writeEntry(fd, packed, path, e);
      await chmod(path, e.mode & 0o777);
      await utimes(path, new Date(), new Date(e.mtimeMs));
    }
    if (n !== files.length) throw new MoveError('damaged', 'an archive that ends too early');
    for (const e of entries) {
      const path = e.kind === 'link' ? at(e) : null;
      if (!path) continue;
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await symlink(e.target ?? '', path);
    }
    // Modes and times last, the deepest first: a folder that cannot be written is still filled.
    for (const e of dirs.reverse()) {
      const path = at(e);
      if (!path) continue;
      await utimes(path, new Date(), new Date(e.mtimeMs));
      await chmod(path, e.mode & 0o777);
    }
    return entries;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new MoveError('exists', `there already: ${(error as NodeJS.ErrnoException).path}`);
    }
    if (error instanceof TarError || error instanceof SyntaxError) {
      throw new MoveError('damaged', `an archive that cannot be read: ${error.message}`);
    }
    throw error;
  } finally {
    closeSync(fd);
  }
}

function writeEntry(
  fd: number,
  packed: Parameters<typeof copyEntry>[1],
  path: string,
  entry: TreeEntry,
): void {
  const hash = createHash('sha256');
  const out = openSync(path, 'wx', 0o600);
  try {
    copyEntry(fd, packed, (chunk) => {
      hash.update(chunk);
      writeSync(out, chunk);
    });
  } finally {
    closeSync(out);
  }
  if (hash.digest('hex') !== entry.sha256) {
    throw new MoveError('damaged', `${entry.path} is not what was packed (its SHA-256 differs)`);
  }
}

// ------------------------------------------------------------------ small

export function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Whether `longer` begins with every byte of `shorter`. */
export async function beginsWith(longer: string, shorter: string): Promise<boolean> {
  const [a, b] = [await open(longer, 'r'), await open(shorter, 'r')];
  try {
    const [one, two] = [Buffer.alloc(CHUNK), Buffer.alloc(CHUNK)];
    for (let at = 0; ; ) {
      const { bytesRead } = await b.read(two, 0, CHUNK, at);
      if (bytesRead === 0) return true;
      const from = await a.read(one, 0, bytesRead, at);
      if (from.bytesRead !== bytesRead) return false;
      if (!one.subarray(0, bytesRead).equals(two.subarray(0, bytesRead))) return false;
      at += bytesRead;
    }
  } finally {
    await a.close();
    await b.close();
  }
}

/** Moves a file or folder to a place that is free, on another disk too. */
export async function relocate(from: string, to: string): Promise<void> {
  if (present(to)) throw new MoveError('exists', `there already: ${to}`);
  try {
    await rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await cp(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
    await rm(from, { recursive: true });
  }
}

/** Moves a file or folder that is there into `aside` under `name`; null when there is none. */
export async function putAside(path: string, aside: string, name: string): Promise<string | null> {
  if (!present(path)) return null;
  await mkdir(aside, { recursive: true, mode: 0o700 });
  const to = join(aside, name);
  await relocate(path, to);
  return to;
}

/** The JSON of a part, read whole. */
export function readJson<T>(path: string): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (error) {
    throw new MoveError('damaged', `${path} cannot be read: ${(error as Error).message}`);
  }
}
