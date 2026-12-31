// One session packed whole on the computer it leaves, and unpacked whole on the one it goes to: its
// conversation (conversation.ts), its folder's work (git.ts, folder.ts) and its records
// (records.ts), in one folder of parts with a list, pack.json, that is written last. How the parts
// travel is not this file's: it reads and writes a folder. plan.ts says which step comes when.
//
// There, everything is worked out before anything is done (placeSession) and the answer is written
// down; undoSession needs that alone, however far the unpack got.
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from '../db.ts';
import { realFolder } from '../paths.ts';
import {
  type ConversationArrival,
  type ConversationPack,
  isKept,
  packConversation,
  placeConversation,
  undoConversation,
  unpackConversation,
} from './conversation.ts';
import {
  type FolderArrival,
  type FolderPack,
  packFolder,
  placeFolder,
  tidyFolder,
  undoFolder,
  unpackFolder,
} from './folder.ts';
import {
  dropMoveRefs,
  type GitArrival,
  type GitPack,
  gitFacts,
  packGit,
  placeGit,
  undoGit,
  unpackGit,
} from './git.ts';
import { MoveError, type Part, present, readJson } from './parts.ts';
import type { Signpost } from './plan.ts';
import {
  packRecords,
  placeRecords,
  type RecordsArrival,
  type RecordsPack,
  type RecordsUnpacked,
  settleRecords,
  undoRecords,
  unpackRecords,
} from './records.ts';

export const PACK_VERSION = 1;
export const PACK_LIST = 'pack.json';
/** Inside the move's folder: what lay where the session's parts now go. */
const ASIDE = 'before';

export interface SessionPack {
  version: number;
  moveId: string;
  sessionId: string;
  /** How often the session has moved, this move included. */
  count: number;
  /** The folder it had, for the signpost and for words. */
  folder: string;
  conversation: ConversationPack;
  /** Null: nothing was carried (the folder is gone, or the person copies it by hand). */
  work: GitPack | FolderPack | null;
  records: RecordsPack;
}

export interface PackSession {
  db: Db;
  /** This Vitrine's data folder. */
  home: string;
  claudeDir: string;
  sessionId: string;
  /** The session's folder. */
  folder: string;
  /** The move's own folder, new and empty; made 0700 when it is not there. */
  dir: string;
  moveId: string;
  count: number;
  /** `.env` files the person ticked. */
  take?: readonly string[];
  /** The folder's work stays: the person copies it by hand. */
  leaveFolder?: boolean;
  settleMs?: number;
}

/** Packs the work of a session's folder into `dir`; null when there is no folder. */
export async function packWork({
  folder,
  dir,
  moveId,
  take = [],
}: Pick<PackSession, 'folder' | 'dir' | 'moveId' | 'take'>): Promise<GitPack | FolderPack | null> {
  if (!present(folder)) return null;
  return (await gitFacts(folder))
    ? packGit({ folder, dir, moveId, take })
    : packFolder({ folder, dir, take });
}

/** Steps 2 to 4 at once: the whole session, its list written last. */
export async function packSession(given: PackSession): Promise<SessionPack> {
  const { db, home, claudeDir, sessionId, folder, dir, moveId, count, take, settleMs } = given;
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const conversation = await packConversation({
    claudeDir,
    sessionId,
    cwd: folder,
    dir,
    ...(settleMs === undefined ? {} : { settleMs }),
  });
  const work = given.leaveFolder ? null : await packWork({ folder, dir, moveId, take });
  const records = await packRecords({ db, home, sessionId, dir });
  return writeList(dir, {
    version: PACK_VERSION,
    moveId,
    sessionId,
    count,
    folder,
    conversation,
    work,
    records,
  });
}

/** Writes a pack's list, the last of its files: a folder without one is no pack. */
export async function writeList(dir: string, pack: SessionPack): Promise<SessionPack> {
  await writeFile(join(dir, PACK_LIST), JSON.stringify(pack), { mode: 0o600 });
  return pack;
}

export function readList(dir: string): SessionPack {
  const pack = readJson<SessionPack>(join(dir, PACK_LIST));
  if (pack?.version !== PACK_VERSION) {
    throw new MoveError(
      'version',
      'The other computer’s Vitrine packs a session in a way this one does not know: update this one',
    );
  }
  if (
    pack.conversation?.sessionId !== pack.sessionId ||
    pack.records?.sessionId !== pack.sessionId
  ) {
    throw new MoveError('damaged', 'a pack of two sessions');
  }
  return pack;
}

/** Every file of a pack besides its list, for what sends them: name, size and SHA-256. */
export function partsOf(pack: SessionPack): Part[] {
  const { conversation, work, records } = pack;
  const { name, size, sha256 } = conversation.transcript;
  const all = [
    { name, size, sha256 },
    conversation.files,
    ...(work?.kind === 'git' ? [work.bundle, work.taken] : [work?.archive ?? null]),
    records.document,
    records.files,
  ];
  return all.filter((part): part is Part => part !== null);
}

// ------------------------------------------------------------------ there

/** Where every part of a session goes there: written down before the unpack begins. */
export interface SessionArrival {
  moveId: string;
  sessionId: string;
  /** The folder the session goes on in. */
  folder: string;
  work: GitArrival | FolderArrival | null;
  conversation: ConversationArrival;
  records: RecordsArrival;
}

export interface PlaceSession {
  db: Db;
  home: string;
  claudeDir: string;
  /** The parts, as they arrived. */
  dir: string;
  pack: SessionPack;
  /** The folder to make there: the working tree's root, or the plain folder's. */
  top: string;
  /** A checkout of the repository there; null for a session in none, or in one with no remote. */
  repo: string | null;
  /** What it left here before, when it comes back to a computer it was on. */
  post?: Signpost | null;
  fetch?: boolean;
}

/**
 * Works out where a packed session goes, and refuses what cannot go there. It comes back (`post`)
 * into the folder it left only when that is as it was, and over the conversation and the records it
 * left only when those are the beginning of what comes. Changes no file, branch or row of the
 * person's.
 */
export async function placeSession(given: PlaceSession): Promise<SessionArrival> {
  const { db, home, claudeDir, dir, pack, top, repo, post = null, fetch } = given;
  const { moveId, sessionId, work } = pack;
  // Apart from the parts, which are what arrived and are checked against their list.
  const aside = join(dir, ASIDE);
  const back = post !== null;
  // The old folder is taken again where it was; in any other place a new one is made.
  const old = post?.left ?? null;
  const left = old && present(top) && realFolder(top) === old.top ? old : null;
  let placed: SessionArrival['work'] = null;
  try {
    if (work?.kind === 'git') {
      placed = await placeGit({
        dir,
        pack: work,
        repo,
        top,
        left: left?.kind === 'git' ? left : null,
        ...(fetch === undefined ? {} : { fetch }),
      });
    } else if (work) {
      const was = left?.kind === 'folder' ? left : null;
      placed = await placeFolder({ folder: top, moveId, left: was });
    } else if (!present(top)) {
      throw new MoveError(
        'exists',
        `No folder is at ${top}: copy the session’s folder there first`,
      );
    }
    const folder = placed?.folder ?? top;
    const conversation = await placeConversation({
      dir,
      pack: pack.conversation,
      claudeDir,
      folder,
      aside,
      back,
    });
    const branch = placed?.kind === 'git' ? placed.branch.name : null;
    const records = await placeRecords({
      db,
      home,
      dir,
      pack: pack.records,
      folder,
      branch,
      aside,
      back,
    });
    return { moveId, sessionId, folder, work: placed, conversation, records };
  } catch (error) {
    if (placed?.kind === 'git') await dropMoveRefs(placed.repo, moveId);
    throw error;
  }
}

export interface SessionUnpacked extends RecordsUnpacked {
  /** Lines of `git status` that are not the same there as here; empty: all the same. */
  differs: string[];
}

/** Step 6: unpacks a session where `arrival` says. When it throws, undoSession takes it back. */
export async function unpackSession({
  db,
  dir,
  pack,
  arrival,
}: {
  db: Db;
  dir: string;
  pack: SessionPack;
  arrival: SessionArrival;
}): Promise<SessionUnpacked> {
  const { work } = arrival;
  let differs: string[] = [];
  if (work?.kind === 'git' && pack.work?.kind === 'git') {
    differs = (await unpackGit(dir, pack.work, work)).differs;
  } else if (work?.kind === 'folder' && pack.work?.kind === 'folder') {
    await unpackFolder(dir, pack.work, work);
  }
  // A folder of the working tree that held nothing git knows is not in its commits.
  await mkdir(arrival.folder, { recursive: true });
  await unpackConversation(dir, pack.conversation, arrival.conversation);
  const { records } = arrival;
  const unpacked = await unpackRecords({ db, dir, pack: pack.records, arrival: records });
  return { ...unpacked, differs };
}

/**
 * Takes an unpacked session out again, however far the unpack got, the last part first. What was
 * written since and is nowhere else is never deleted: `kept` says where it is.
 */
export async function undoSession(
  db: Db,
  pack: SessionPack,
  arrival: SessionArrival,
): Promise<{ kept: string[] }> {
  await undoRecords(db, arrival.records);
  const conversation = await undoConversation(pack.conversation, arrival.conversation);
  const { work } = arrival;
  const files =
    work?.kind === 'git' && pack.work?.kind === 'git'
      ? await undoGit(pack.work, work)
      : work?.kind === 'folder' && pack.work?.kind === 'folder'
        ? await undoFolder(pack.work, work)
        : { kept: null };
  return { kept: [conversation.kept, files.kept].filter((k): k is string => k !== null) };
}

/** Step 8 there: the session runs, so its records are its own again. */
export const settleSession = (db: Db, dir: string, pack: SessionPack): Promise<void> =>
  settleRecords(db, dir, pack.records);

/** What a move back needs of the folder that is left, kept with the signpost. */
export function leftOf(pack: SessionPack): Signpost['left'] {
  const { work } = pack;
  if (work?.kind === 'git') {
    const { branch, head, indexTree, filesTree } = work.work;
    return { kind: 'git', top: work.top, branch, head, indexTree, filesTree };
  }
  return work ? { kind: 'folder', top: work.top, hash: work.hash, take: work.take } : null;
}

/**
 * Step 8 here: the signpost's own words and facts. To be stored together with leaveRecords
 * (records.ts), in one transaction.
 */
export const signpostFor = (
  pack: SessionPack,
  computer: { id: string; name: string },
  movedAt: number,
): Signpost => ({
  sessionId: pack.sessionId,
  computerId: computer.id,
  computerName: computer.name,
  movedAt,
  count: pack.count,
  folder: pack.folder,
  left: leftOf(pack),
});

/** What undos of this move kept in its folder, also one that was cut off: the files' paths. */
export async function keptIn(dir: string): Promise<string[]> {
  const names = await readdir(join(dir, ASIDE)).catch(() => []);
  return names.filter(isKept).map((name) => join(dir, ASIDE, name));
}

/**
 * Step 9, and an undo's end: the parts go, and what only they needed. What an undo kept in the
 * move's folder stays there.
 */
export async function tidySession(
  dir: string,
  arrival: SessionArrival | null = null,
): Promise<void> {
  if (arrival?.work?.kind === 'folder') await tidyFolder(arrival.work);
  if (arrival?.work?.kind === 'git') await dropMoveRefs(arrival.work.repo, arrival.moveId);
  if ((await keptIn(dir)).length === 0) return rm(dir, { recursive: true, force: true });
  for (const name of await readdir(dir)) if (name !== ASIDE) await rm(join(dir, name));
}
