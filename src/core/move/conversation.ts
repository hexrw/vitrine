// A session's conversation as a move between two computers carries it: Claude Code's file of it,
// <claude dir>/projects/<folder>/<id>.jsonl, and the folder <id>/ beside it (its subagents, large
// tool outputs), whole and byte for byte. Nothing in them is ever rewritten: the old folder's path
// stays in the lines that name it, and Claude Code says to the model where it is now.
//
// `claude --resume <id>` looks in the project folder of the folder it is started in, then in all
// others, and finds nothing when two others hold the id. So the file goes into the project folder
// of its new place, whose name is Claude Code's own (projectFolderName).
import { createReadStream, readdirSync, readlinkSync, statSync } from 'node:fs';
import { link, mkdir, rm, stat, utimes } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { encodeCwd } from '../indexer.ts';
import { realFolder } from '../paths.ts';
import {
  beginsWith,
  checkId,
  checkPart,
  copyHashed,
  hashFile,
  hashTree,
  MoveError,
  type Part,
  packTree,
  present,
  putAside,
  readTree,
  relocate,
  type TreeEntry,
  unpackTree,
  walkTree,
} from './parts.ts';

/** Claude Code shortens the project folder's name of a longer path. */
const NAME_MAX = 200;

/**
 * Claude Code's name for the project folder of a path: every character but letters and digits as
 * `-`, and past 200 characters the first 200 with a hash of the path as it is written. The hash is
 * internal to Claude Code: the rule was confirmed on one plain ASCII path of 268 characters with
 * Claude Code 2.1.358, so a long folder is one to confirm after the first start (longFolder).
 */
export function projectFolderName(path: string): string {
  const name = encodeCwd(path);
  if (name.length <= NAME_MAX) return name;
  let hash = 0;
  for (let i = 0; i < path.length; i++) hash = ((hash << 5) - hash + path.charCodeAt(i)) | 0;
  return `${name.slice(0, NAME_MAX)}-${Math.abs(hash).toString(36)}`;
}

/** Whether the path's project folder carries the hash above. */
export const longFolder = (path: string): boolean => encodeCwd(path).length > NAME_MAX;

/**
 * A folder that may not be there yet, with the links of those that are followed, as it will read.
 * One at the top of the disk is never opened, as `realpath` does: on a Mac `/home` is the
 * automounter's, an open of it may not come back, and a path of a Linux computer leads there.
 */
export function futureFolder(path: string, real: (path: string) => string = realFolder): string {
  const up = dirname(path);
  if (path === up) return path;
  if (up === dirname(up)) return topFolder(path);
  if (present(path)) return real(path);
  return join(futureFolder(up, real), basename(path));
}

/** A folder at the top of the disk, by the link it may be (`/tmp` on a Mac). */
function topFolder(path: string): string {
  try {
    return resolve(dirname(path), readlinkSync(path));
  } catch {
    return path;
  }
}

const projectsOf = (claudeDir: string) => join(claudeDir, 'projects');

/** Every project folder that holds the session's file, by name. */
export function projectsHolding(claudeDir: string, sessionId: string): string[] {
  const file = `${checkId(sessionId)}.jsonl`;
  let names: string[];
  try {
    names = readdirSync(projectsOf(claudeDir)).sort();
  } catch {
    return [];
  }
  return names.filter((name) => present(join(projectsOf(claudeDir), name, file)));
}

export interface ConversationPlace {
  /** The project folder's name. */
  project: string;
  transcript: string;
  /** The `<id>/` folder beside it; null when there is none. */
  files: string | null;
}

/**
 * Where the session's conversation is, looked up as Claude Code looks it up: its folder's project
 * first, then the one other that holds the id. `no-conversation` when none does, `ambiguous` when
 * two others do.
 */
export function conversationAt(
  claudeDir: string,
  sessionId: string,
  cwd: string,
): ConversationPlace {
  const holding = projectsHolding(claudeDir, sessionId);
  const own = [projectFolderName(realFolder(cwd)), projectFolderName(cwd)];
  const project = own.find((name) => holding.includes(name)) ?? holding[0];
  if (!project) {
    throw new MoveError('no-conversation', `Claude Code has no conversation ${sessionId} here`);
  }
  if (!own.includes(project) && holding.length > 1) {
    throw new MoveError(
      'ambiguous',
      `the conversation ${sessionId} lies in ${holding.length} project folders of Claude Code, none of them its own folder’s`,
    );
  }
  const base = join(projectsOf(claudeDir), project);
  const files = join(base, sessionId);
  return {
    project,
    transcript: join(base, `${sessionId}.jsonl`),
    files: present(files) ? files : null,
  };
}

// ------------------------------------------------------------------ what it says of a worktree

/** The worktree Claude Code made for a session, as the transcript's last word on it says. */
export interface ClaudeWorktree {
  path: string;
  name: string | null;
  branch: string | null;
  /** The folder the session was in before. */
  from: string | null;
}

/**
 * The worktree the conversation is bound to; null when it is bound to none. Resumed anywhere,
 * Claude Code goes on in that worktree without a word while its path exists, and lets go of it
 * with a notice when it does not: a move asks whether the path exists on the other computer.
 */
export async function claudeWorktree(transcript: string): Promise<ClaudeWorktree | null> {
  let found: ClaudeWorktree | null = null;
  const lines = createInterface({
    input: createReadStream(transcript),
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  for await (const line of lines) {
    if (!line.includes('"worktree-state"')) continue;
    let rec: { type?: unknown; worktreeSession?: Record<string, unknown> | null };
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec.type !== 'worktree-state') continue;
    const w = rec.worktreeSession;
    const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
    const path = text(w?.worktreePath);
    found = path
      ? {
          path,
          name: text(w?.worktreeName),
          branch: text(w?.worktreeBranch),
          from: text(w?.originalCwd),
        }
      : null;
  }
  return found;
}

// ------------------------------------------------------------------ pack

export const TRANSCRIPT_PART = 'conversation.jsonl';
export const FILES_PART = 'conversation-files.tar';

export interface ConversationPack {
  sessionId: string;
  transcript: Part & { mtimeMs: number };
  /** The `<id>/` folder; null when the session has none. */
  files: Part | null;
}

/** How long a file must stand still to count as no longer written to. */
const SETTLE_MS = 1000;

const stamp = async (path: string): Promise<string> => {
  const st = await stat(path);
  return `${st.ino}:${st.size}:${st.mtimeMs}`;
};

const written = (what: string) =>
  new MoveError(
    'still-written',
    `${what} is still being written to: another process runs this session`,
  );

/**
 * Packs the conversation into `dir`. Refused (`still-written`) when its file or its folder changes
 * while it is packed, or within `settleMs` after.
 */
export async function packConversation({
  claudeDir,
  sessionId,
  cwd,
  dir,
  settleMs = SETTLE_MS,
}: {
  claudeDir: string;
  sessionId: string;
  cwd: string;
  dir: string;
  settleMs?: number;
}): Promise<ConversationPack> {
  const at = conversationAt(claudeDir, sessionId, cwd);
  const before = await stamp(at.transcript);
  const out = join(dir, TRANSCRIPT_PART);
  const copied = await copyHashed(at.transcript, out);
  const sources = at.files ? [{ from: at.files, as: '' }] : [];
  const files = at.files ? await packTree(dir, FILES_PART, sources) : null;
  try {
    await Bun.sleep(settleMs);
    if ((await stamp(at.transcript)) !== before) throw written('the conversation');
    const now = await conversationNow(at);
    if (now !== (files ? files.tree.entries.length : null)) throw written('a subagent’s file');
    if (files) await hashTree(sources, files.tree);
  } catch (error) {
    await rm(out, { force: true });
    await rm(join(dir, FILES_PART), { force: true });
    throw error;
  }
  const { mtimeMs } = await stat(at.transcript);
  return {
    sessionId,
    transcript: { name: TRANSCRIPT_PART, ...copied, mtimeMs },
    files: files?.part ?? null,
  };
}

/** How many entries the session's folder holds now; null when it is not there. */
async function conversationNow(at: ConversationPlace): Promise<number | null> {
  const files = at.transcript.slice(0, -'.jsonl'.length);
  if (!present(files)) return null;
  return (await walkTree([{ from: files, as: '' }])).entries.length;
}

// ------------------------------------------------------------------ unpack

/**
 * Where a conversation goes there, worked out before anything is done and written down first: an
 * undo needs nothing else, however far the unpack got.
 */
export interface ConversationArrival {
  sessionId: string;
  project: string;
  transcript: string;
  /** Its folder; null when the session has none. */
  files: string | null;
  /** Where what lies there now goes (a session that moves back); null when nothing does. */
  before: { transcript: string; files: string | null } | null;
  /** The folder of `before`, and of lines written since, which an undo keeps. */
  aside: string;
  /**
   * One other project folder there that holds the id: started in the new folder Claude Code finds
   * the right one, but `claude --resume` from any third folder then finds neither.
   */
  other: string | null;
}

/**
 * Works out where a packed conversation goes for `folder`, there already or not (links on its way
 * are followed, as Claude Code does), and refuses when it cannot: `exists` when the id is there
 * already, `ambiguous` when two other project folders hold it. A session that moves back (`back`)
 * replaces what is there when that is its beginning (`diverged` otherwise). Changes nothing.
 */
export async function placeConversation({
  dir,
  pack,
  claudeDir,
  folder,
  aside,
  back = false,
}: {
  dir: string;
  pack: ConversationPack;
  claudeDir: string;
  folder: string;
  aside: string;
  back?: boolean;
}): Promise<ConversationArrival> {
  const sessionId = checkId(pack.sessionId);
  const project = projectFolderName(futureFolder(folder));
  const holding = projectsHolding(claudeDir, sessionId);
  const others = holding.filter((name) => name !== project);
  if (others.length > 1) {
    throw new MoveError(
      'ambiguous',
      `the conversation ${sessionId} lies in ${others.length} other project folders of Claude Code there`,
    );
  }
  const base = join(projectsOf(claudeDir), project);
  const transcript = join(base, `${sessionId}.jsonl`);
  const files = join(base, sessionId);
  const here = { transcript: present(transcript), files: present(files) };
  const arrival: ConversationArrival = {
    sessionId,
    project,
    transcript,
    files: pack.files ? files : null,
    before: null,
    aside,
    other: others[0] ?? null,
  };
  if (!here.transcript && !here.files) return arrival;
  if (!back || !here.transcript) {
    throw new MoveError('exists', `Claude Code has a conversation ${sessionId} there already`);
  }
  const packed = await checkPart(dir, pack.transcript);
  if (!(await beginsWith(packed, transcript))) throw apart(sessionId);
  if (here.files) {
    const coming = pack.files ? readTree(await checkPart(dir, pack.files)) : [];
    await checkFilesBegin(files, coming, sessionId);
  }
  arrival.before = {
    transcript: join(aside, TRANSCRIPT_PART),
    files: here.files ? join(aside, 'conversation-files') : null,
  };
  return arrival;
}

const apart = (sessionId: string) =>
  new MoveError(
    'diverged',
    `the conversation ${sessionId} went on there after it had left: neither is the beginning of the other`,
  );

/** Each transcript of a subagent that is there is the beginning of the one that comes. */
async function checkFilesBegin(
  files: string,
  coming: readonly TreeEntry[],
  sessionId: string,
): Promise<void> {
  const next = new Map(coming.map((e) => [e.path, e]));
  for (const e of (await walkTree([{ from: files, as: '' }])).entries) {
    const to = next.get(e.path);
    if (!to || to.kind !== e.kind) throw apart(sessionId);
    if (e.kind !== 'file' || !e.path.endsWith('.jsonl')) continue;
    if ((to.size ?? 0) < (e.size ?? 0)) throw apart(sessionId);
    if (to.size === e.size && (await hashFile(join(files, e.path))).sha256 !== to.sha256) {
      throw apart(sessionId);
    }
  }
}

/**
 * Puts a packed conversation where `arrival` says, each part checked against its SHA-256 first.
 * It is made under names Claude Code reads as no session and then named, so a reader finds all of
 * it or none.
 */
export async function unpackConversation(
  dir: string,
  pack: ConversationPack,
  arrival: ConversationArrival,
): Promise<void> {
  const packed = await checkPart(dir, pack.transcript);
  const packedFiles = pack.files ? await checkPart(dir, pack.files) : null;
  const { sessionId, transcript, before } = arrival;
  const base = dirname(transcript);
  const files = join(base, sessionId);
  await mkdir(base, { recursive: true, mode: 0o700 });
  const making = join(base, `.${sessionId}.arriving`);
  const makingFiles = join(base, `.${sessionId}.arriving-files`);
  const sweep = async () => {
    await rm(making, { force: true });
    await rm(makingFiles, { recursive: true, force: true });
  };
  await sweep();
  try {
    await copyHashed(packed, making);
    const at = new Date(pack.transcript.mtimeMs);
    await utimes(making, at, at);
    if (packedFiles) await unpackTree(packedFiles, makingFiles);
    if (before) {
      await mkdir(arrival.aside, { recursive: true, mode: 0o700 });
      await relocate(transcript, before.transcript);
      if (before.files) await relocate(files, before.files);
    }
    // `link` fails when a file with that name has come since; a rename would write over it.
    await link(making, transcript);
    if (packedFiles) await relocate(makingFiles, files);
  } finally {
    await sweep();
  }
}

/** How the name of such a file begins; a move's tidying leaves it. */
export const KEPT = 'went-on-';
/** Whether a file of `aside` holds what was written after the session had arrived. */
export const isKept = (name: string): boolean => name.startsWith(KEPT);

/**
 * Takes an arrived conversation out again and puts back what lay there before, however far the
 * unpack got; done twice it does nothing more. Lines Claude Code has written in it since are
 * nowhere else: that copy is kept in `aside` and named in the answer, for the caller not to delete
 * it unread.
 */
export async function undoConversation(
  pack: ConversationPack,
  arrival: ConversationArrival,
): Promise<{ kept: string | null }> {
  const { transcript, before, aside } = arrival;
  // Not begun, or undone before: what is there is what lay there first.
  if (before && !present(before.transcript)) return { kept: null };
  let kept: string | null = null;
  if (present(transcript)) {
    const wentOn = (await hashFile(transcript)).sha256 !== pack.transcript.sha256;
    if (wentOn) kept = await putAside(transcript, aside, `${KEPT}${Date.now()}.jsonl`);
    else await rm(transcript);
  }
  const files = transcript.slice(0, -'.jsonl'.length);
  // Not put aside yet: what is there is still the old one.
  if (!before?.files || present(before.files)) {
    if (kept) await putAside(files, aside, `${KEPT}${Date.now()}-files`);
    else await rm(files, { recursive: true, force: true });
  }
  if (before?.files && present(before.files)) await relocate(before.files, files);
  // The transcript last: while it is aside, the undo is not over.
  if (before) await relocate(before.transcript, transcript);
  return { kept };
}

/**
 * The folders the conversation's lines name from byte `from` on: after the first start in the new
 * folder, only that one. Any other says that Claude Code went on elsewhere.
 */
export async function foldersSince(transcript: string, from: number): Promise<string[]> {
  const { size } = statSync(transcript);
  if (size <= from) return [];
  const found = new Set<string>();
  const lines = createInterface({
    input: createReadStream(transcript, { start: from }),
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  for await (const line of lines) {
    try {
      const cwd = (JSON.parse(line) as { cwd?: unknown }).cwd;
      if (typeof cwd === 'string') found.add(cwd);
    } catch {
      // a line cut in two, or not whole yet
    }
  }
  return [...found];
}
