// A session's folder that lies in no git repository, as a move between two computers carries it:
// all of it as one archive, up to 1 GB, never a home folder. `.env` and its like stay unless they
// are named. A larger one is for the person to copy by hand, and to say where it went.
import { accessSync, constants, type Stats, statSync } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { realFolder } from '../paths.ts';
import {
  checkPart,
  hashTree,
  MoveError,
  type Part,
  packTree,
  present,
  type TreeEntry,
  treeHash,
  twinNames,
  unpackTree,
  walkTree,
} from './parts.ts';

/** The largest folder carried without git. */
export const FOLDER_MAX = 1_000_000_000;
/** A folder's size is counted up to this many files; past it, it is at least what was counted. */
const COUNT_MAX = 50_000;

/** A file or folder and its size. */
export interface Sized {
  path: string;
  bytes: number;
  files: number;
  /** Counted only in part: it holds more. */
  more?: true;
}

/** The size of a file or of all a folder holds, links not followed. */
export async function sizeOf(path: string, max = COUNT_MAX): Promise<Omit<Sized, 'path'>> {
  let bytes = 0;
  let files = 0;
  const waiting = [path];
  for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
    if (files >= max) return { bytes, files, more: true };
    const st: Stats | null = await lstat(at).catch(() => null);
    if (st?.isDirectory()) {
      const folder = at;
      const names = await readdir(folder).catch(() => []);
      waiting.push(...names.map((name) => join(folder, name)));
    } else if (st) {
      files++;
      bytes += st.size;
    }
  }
  return { bytes, files };
}

/** Whether a folder is the person's home folder, or one that holds it. */
export function isHomeFolder(path: string, home = homedir()): boolean {
  const [folder, own] = [realFolder(path), realFolder(home)];
  return folder === own || own.startsWith(folder === '/' ? '/' : `${folder}/`);
}

/** A path on this disk: nothing there, a folder that takes new ones, or neither. */
export type Standing = 'none' | 'open' | 'shut';

function standingAt(path: string): Standing {
  try {
    const st = statSync(path, { throwIfNoEntry: false });
    if (!st) return 'none';
    if (!st.isDirectory()) return 'shut';
    accessSync(path, constants.W_OK | constants.X_OK);
    return 'open';
  } catch {
    return 'shut';
  }
}

/**
 * Whether a folder can be made at a path here: the nearest of its folders that is there takes new
 * ones. The top of the disk does not count as one: a path of the other kind of computer
 * (`/Users/me/...` on Linux) leads there, and a server run by root would make it.
 */
export function canBeMade(path: string, standing: (path: string) => Standing = standingAt) {
  for (let at = path; at !== dirname(at); at = dirname(at)) {
    const is = standing(at);
    if (is !== 'none') return is === 'open';
  }
  return false;
}

/** Names that hold keys and passwords by custom: never taken along unasked. */
export const envLike = (path: string): boolean =>
  /^(\.env(\..+)?|.+\.env|\.envrc|\.dev\.vars(\..+)?)$/i.test(basename(path)) &&
  !/\.(example|sample|template|dist)$/i.test(path);

export interface FolderFacts {
  kind: 'folder';
  top: string;
  bytes: number;
  files: number;
  /** `.env` and its like: they stay unless they are named. */
  env: Sized[];
  /** Files whose names a Mac's disk takes for one (twinNames). */
  twins: string[][];
  blocked: { code: 'too-big' | 'home-folder'; why: string }[];
}

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/** What a folder in no repository is, and what stands in the way of moving it; read only. */
export async function folderFacts(
  folder: string,
  { home = homedir(), max = FOLDER_MAX }: { home?: string; max?: number } = {},
): Promise<FolderFacts> {
  const facts: FolderFacts = {
    kind: 'folder',
    top: realFolder(folder),
    bytes: 0,
    files: 0,
    env: [],
    twins: [],
    blocked: [],
  };
  if (isHomeFolder(folder, home)) {
    const why = `The session works in your home folder (${facts.top}): that is never copied`;
    facts.blocked.push({ code: 'home-folder', why });
    return facts;
  }
  let entries: TreeEntry[] = [];
  try {
    entries = (await walkTree([{ from: facts.top, as: '' }], { maxBytes: max })).entries;
  } catch (error) {
    if (!(error instanceof MoveError && error.code === 'too-big')) throw error;
    facts.blocked.push({
      code: 'too-big',
      why: `The folder holds more than ${gb(max)}: copy it by hand (rsync does that well) and say where it is there`,
    });
  }
  facts.twins = twinNames(entries.filter((e) => e.kind !== 'dir').map((e) => e.path));
  for (const e of entries) {
    if (e.kind !== 'file') continue;
    const size = { path: e.path, bytes: e.size ?? 0, files: 1 };
    if (envLike(e.path)) facts.env.push(size);
    else {
      facts.files++;
      facts.bytes += size.bytes;
    }
  }
  return facts;
}

export const FOLDER_PART = 'folder.tar';

export interface FolderPack {
  kind: 'folder';
  archive: Part;
  /** The folder here. */
  top: string;
  /** One hash of all that went (treeHash): for a move back. */
  hash: string;
  /** The `.env` files that went, by name. */
  take: string[];
}

const leaving = (take: readonly string[]) => (path: string, kind: TreeEntry['kind']) =>
  kind === 'file' && envLike(path) && !take.includes(path);

/** Packs a folder in no repository into `dir`; refused as folderFacts says. */
export async function packFolder({
  folder,
  dir,
  take = [],
  home,
  max = FOLDER_MAX,
}: {
  folder: string;
  dir: string;
  take?: readonly string[];
  home?: string;
  max?: number;
}): Promise<FolderPack> {
  const facts = await folderFacts(folder, { max, ...(home ? { home } : {}) });
  const [first] = facts.blocked;
  if (first) throw new MoveError(first.code, first.why);
  const sources = [{ from: facts.top, as: '' }];
  const { part, hash } = await packTree(dir, FOLDER_PART, sources, {
    leave: leaving(take),
    maxBytes: max,
  });
  return { kind: 'folder', archive: part, top: facts.top, hash, take: [...take] };
}

/** Where a folder goes there, written down before anything is done. */
export interface FolderArrival {
  kind: 'folder';
  folder: string;
  /** Where the old folder lies while the move is under way (a move back); null: none was there. */
  before: string | null;
}

/** What left a folder, kept with the move's record for a move back. */
export type FolderLeft = Pick<FolderPack, 'hash' | 'take'>;

/**
 * Works out where a packed folder goes there. Refused when there is one already (`exists`), unless
 * it is the one that left and is exactly as it was (`left`; `diverged` when it is not).
 */
export async function placeFolder({
  folder,
  moveId,
  left = null,
}: {
  folder: string;
  moveId: string;
  left?: FolderLeft | null;
}): Promise<FolderArrival> {
  if (!isAbsolute(folder)) throw new MoveError('damaged', `not a whole path: ${folder}`);
  if (!present(folder)) return { kind: 'folder', folder, before: null };
  if (left) {
    const sources = [{ from: realFolder(folder), as: '' }];
    const now = await hashTree(sources, await walkTree(sources, { leave: leaving(left.take) }));
    if (treeHash(now.entries) !== left.hash) {
      throw new MoveError('diverged', `The folder ${folder} has changed since the session left it`);
    }
  } else if ((await readdir(folder).catch(() => ['a file'])).length > 0) {
    throw new MoveError('exists', `A folder is at ${folder} already`);
  }
  return { kind: 'folder', folder, before: besideOf(folder, `before-${moveId}`) };
}

const besideOf = (folder: string, word: string) =>
  join(dirname(folder), `.${basename(folder)}.${word}`);

/** Unpacks a folder where `arrival` says: whole under another name first, then in its place. */
export async function unpackFolder(
  dir: string,
  pack: FolderPack,
  arrival: FolderArrival,
): Promise<void> {
  const archive = await checkPart(dir, pack.archive);
  const { folder, before } = arrival;
  const making = besideOf(folder, 'arriving');
  await rm(making, { recursive: true, force: true });
  await mkdir(dirname(folder), { recursive: true });
  try {
    const entries = await unpackTree(archive, making);
    if (treeHash(entries) !== pack.hash) {
      throw new MoveError('damaged', 'the folder that arrived is not what its list says');
    }
    if (before && present(folder)) {
      // What stayed there when it left (`.env` and its like) goes on lying there.
      const stayed = await walkTree([{ from: folder, as: '' }]);
      for (const e of stayed.entries) {
        const to = join(making, e.path);
        if (!leaving(pack.take)(e.path, e.kind) || present(to)) continue;
        await mkdir(dirname(to), { recursive: true });
        await copyFile(join(folder, e.path), to);
      }
      await rename(folder, before);
    }
    if (present(folder)) throw new MoveError('exists', `A folder is at ${folder} already`);
    await rename(making, folder);
  } finally {
    await rm(making, { recursive: true, force: true });
  }
}

/**
 * Takes an arrived folder out again and puts back what lay there before; done twice it does
 * nothing more. One whose files have changed since it arrived is moved beside its place and named.
 */
export async function undoFolder(
  pack: FolderPack,
  arrival: FolderArrival,
): Promise<{ kept: string | null }> {
  const { folder, before } = arrival;
  // Not begun, or undone before.
  if (before && !present(before)) return { kept: null };
  let kept: string | null = null;
  if (present(folder)) {
    const sources = [{ from: realFolder(folder), as: '' }];
    const now = await hashTree(sources, await walkTree(sources, { leave: leaving(pack.take) }));
    if (treeHash(now.entries) === pack.hash) await rm(folder, { recursive: true });
    else {
      kept = besideOf(folder, `went-on-${Date.now()}`);
      await rename(folder, kept);
    }
  }
  if (before) await rename(before, folder);
  return { kept };
}

/** The old folder goes once the move back is over: it is, file for file, what had left. */
export async function tidyFolder(arrival: FolderArrival): Promise<void> {
  if (arrival.before) await rm(arrival.before, { recursive: true, force: true });
}
