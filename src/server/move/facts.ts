// Step 0 of a move (docs/computers.md, "Moving a session"): what this computer knows of a session it
// is asked to send, and what it says to one that wants to send it a session. Both read; neither
// changes a file, a branch or a row of the person's. What follows from the facts is planMove's
// (src/core/move/plan.ts).

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { open, readdir, stat, statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { claudeVersion, findClaude } from '../../core/agent/claude.ts';
import { sessionCalls } from '../../core/calls.ts';
import { freeFolder, usualParent } from '../../core/clone.ts';
import { sessionContext } from '../../core/compact.ts';
import type { Db } from '../../core/db.ts';
import {
  type HostedRow,
  hostedIdsOf,
  hostedStartOptions,
  listHosted,
  withSdkStatus,
} from '../../core/hosted.ts';
import {
  type ClaudeWorktree,
  claudeWorktree,
  conversationAt,
  futureFolder,
  projectFolderName,
  projectsHolding,
} from '../../core/move/conversation.ts';
import { canBeMade, folderFacts, placeFolder } from '../../core/move/folder.ts';
import { asLeft, gitFacts } from '../../core/move/git.ts';
import { foldsNames, hashFile, MoveError, type Part, walkTree } from '../../core/move/parts.ts';
import type { Held, Signpost, SourceFacts, TargetFacts } from '../../core/move/plan.ts';
import { routinesOf } from '../../core/move/records.ts';
import { signpostOf } from '../../core/moves.ts';
import { claudeDir, HOST, homeDir, realFolder } from '../../core/paths.ts';
import { locate, remoteFromConfig } from '../../core/projects.ts';
import { openWakes } from '../../core/schedule-store.ts';
import * as t from '../../core/schema.ts';
import { readLive } from '../../core/sessions.ts';
import { getSettings } from '../../core/settings.ts';
import { getSession } from '../../core/store.ts';
import { claudeCommand } from '../../daemon/launch.ts';
import { claudeJsonPath } from '../../hooks/question-tool.ts';
import { startDefaults } from '../../shared/start-options.ts';
import type { ComputerLevel, HostedSession } from '../../shared/types.ts';
import { claudeHere } from '../claude-here.ts';
import type { FactsAsk, FactsSaid } from './words.ts';

// ------------------------------------------------------------------ Claude Code, on either side

/** Its version here; a word when it is there and does not say; null when there is none. */
export async function claudeNow(): Promise<string | null> {
  const command = claudeCommand();
  const path = command === 'claude' ? findClaude() : Bun.which(command);
  const version = path === null ? null : await claudeVersion(path);
  if (version !== null) return version;
  return (await claudeHere()) === false ? null : 'of a version it does not say';
}

/** Any of these signs Claude Code in without an account in its own file. */
const SIGNED_IN_BY = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
];

/**
 * The account Claude Code is signed in to, by its own file, as a hash: the two computers compare it
 * and neither learns the other's. `signedIn` is false only when that file is there and names none
 * and nothing else could: a start that finds itself signed out is taken back anyway.
 */
export function accountNow(file = claudeJsonPath()): { account: string | null; signedIn: boolean } {
  let own: Record<string, unknown>;
  try {
    own = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    return { account: null, signedIn: true };
  }
  const id = (own.oauthAccount as { accountUuid?: unknown } | null | undefined)?.accountUuid;
  if (typeof id === 'string' && id !== '') {
    return {
      account: createHash('sha256').update(`vitrine move\n${id}`).digest('hex').slice(0, 24),
      signedIn: true,
    };
  }
  const other =
    SIGNED_IN_BY.some((name) => process.env[name]) ||
    existsSync(join(claudeDir(), '.credentials.json')) ||
    /"(apiKeyHelper|ANTHROPIC_[A-Z_]+|CLAUDE_CODE_[A-Z_]+)"/.test(
      readText(join(claudeDir(), 'settings.json')),
    );
  return { account: null, signedIn: other || own.hasCompletedOnboarding !== true };
}

const readText = (path: string): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

// ------------------------------------------------------------------ the computer it leaves

/** The session's records the daemon runs, the one that ran last first. */
export const recordsOf = (db: Db, sessionId: string): HostedRow[] => {
  const ids = new Set(hostedIdsOf(db, sessionId));
  return listHosted(db)
    .filter((row) => ids.has(row.id))
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
};

/** The session's folder here; null when Vitrine does not know the session. */
export function folderOf(db: Db, sessionId: string): string | null {
  const session = getSession(db, sessionId);
  if (!session) return null;
  return recordsOf(db, sessionId)[0]?.cwd ?? session.cwd ?? null;
}

/** What holds the session open here besides a turn that will end. */
export function heldBy(db: Db, sessionId: string, views: readonly HostedSession[]): Held[] {
  const ids = new Set(hostedIdsOf(db, sessionId));
  const own = views.filter((v) => ids.has(v.id) && v.state === 'running').map(withSdkStatus);
  const held: Held[] = [];
  if (own.some((v) => v.status === 'waiting')) held.push({ by: 'question' });
  const live = readLive().get(sessionId);
  if (live && !own.some((v) => v.pid === live.pid || v.backing === 'chat')) {
    held.push({ by: 'process', where: `process ${live.pid}, in ${live.cwd ?? 'another folder'}` });
  }
  if (own.length > 0) {
    const cwd = own[0]?.cwd ?? null;
    const { state } = sessionCalls(sessionId, Number.MAX_SAFE_INTEGER, {
      locate: () => transcriptOf(sessionId, cwd),
      live: true,
    });
    const agents = (state?.background ?? []).filter(
      (task) => (task.kind === 'subagent' || task.kind === 'teammate') && task.state === 'running',
    );
    if (agents.length > 0) held.push({ by: 'subagents', count: agents.length });
  }
  return held;
}

function transcriptOf(sessionId: string, cwd: string | null): string | null {
  try {
    return conversationAt(claudeDir(), sessionId, cwd ?? '/').transcript;
  } catch (error) {
    if (error instanceof MoveError) return null;
    throw error;
  }
}

const sizeUnder = async (folder: string): Promise<number> =>
  existsSync(folder) ? (await walkTree([{ from: folder, as: '' }])).bytes : 0;

export interface FoundHere {
  facts: SourceFacts;
  cwd: string;
  /** The working tree's root, or the folder. */
  top: string;
  transcript: string;
  worktree: ClaudeWorktree | null;
}

/** Everything step 0 needs to know of a session here. Throws a MoveError in words. */
export async function sourceFacts(
  db: Db,
  sessionId: string,
  { take, views }: { take: readonly string[]; views: readonly HostedSession[] },
): Promise<FoundHere> {
  const cwd = folderOf(db, sessionId);
  if (cwd === null) {
    throw new MoveError('no-conversation', 'Vitrine does not know this session’s folder');
  }
  const at = conversationAt(claudeDir(), sessionId, cwd);
  const files = at.files === null ? [] : await readdir(join(at.files, 'subagents')).catch(() => []);
  const rows = recordsOf(db, sessionId);
  const ids = new Set(rows.map((row) => row.id));
  const work = existsSync(cwd) ? ((await gitFacts(cwd)) ?? (await folderFacts(cwd))) : null;
  const worktree = await claudeWorktree(at.transcript);
  const { size } = await stat(at.transcript);
  let recordBytes = await sizeUnder(join(homeDir(), 'files', sessionId));
  for (const id of ids) recordBytes += await sizeUnder(join(homeDir(), 'attachments', id));
  const facts: SourceFacts = {
    claude: await claudeNow(),
    account: accountNow().account,
    conversation: {
      bytes: size + (at.files === null ? 0 : await sizeUnder(at.files)),
      tokens: sessionContext(sessionId, at.transcript, cwd)?.tokens ?? null,
      subagents: files.filter((name) => /^agent-.*\.jsonl$/.test(name)).length,
      worktree,
    },
    work,
    take,
    recordBytes,
    wakeUps: openWakes(db, null).filter(
      (w) => w.sessionId === sessionId || (w.targetId !== null && ids.has(w.targetId)),
    ).length,
    routines: routinesOf(db, sessionId),
    options: (rows[0] && hostedStartOptions(rows[0])) ?? {},
    held: heldBy(db, sessionId, views),
  };
  return { facts, cwd, top: work?.top ?? resolve(cwd), transcript: at.transcript, worktree };
}

/** What the other computer is asked, from what was found here. */
export function askOf(sessionId: string, found: FoundHere, folder: string | null): FactsAsk {
  const { work } = found.facts;
  const inHome = relative(realFolder(homedir()), realFolder(found.top));
  const carried = work !== null && !work.blocked.some((b) => b.code === 'too-big');
  return {
    session: sessionId,
    folder,
    top: found.top,
    fromHome: inHome && !inHome.startsWith('..') && !isAbsolute(inHome) ? inHome : null,
    kind: carried ? work.kind : null,
    origin: work?.kind === 'git' ? work.origin : null,
    worktree: found.worktree?.path ?? null,
  };
}

/** Whether the first bytes of a file are the ones named. */
export async function startsWith(path: string, part: Part): Promise<boolean> {
  const { size } = await stat(path);
  if (size < part.size) return false;
  const hash = createHash('sha256');
  const file = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(1 << 20);
    for (let at = 0; at < part.size; ) {
      const want = Math.min(buffer.length, part.size - at);
      const { bytesRead } = await file.read(buffer, 0, want, at);
      if (bytesRead === 0) return false;
      hash.update(buffer.subarray(0, bytesRead));
      at += bytesRead;
    }
  } finally {
    await file.close();
  }
  return hash.digest('hex') === part.sha256;
}

// ------------------------------------------------------------------ the computer it goes to

/** An origin as two computers may write it apart: host and path, else the address itself. */
export function sameOrigin(a: string, b: string): boolean {
  const plain = (url: string) =>
    url
      .trim()
      .replace(/^[a-z+]+:\/\//i, '')
      .replace(/^[^@/]*@/, '')
      .replace(/^([^:/]+):(?!\d+\/)/, '$1/')
      .replace(/^([^:/]+):\d+\//, '$1/')
      .replace(/\/+$/, '')
      .replace(/\.git$/, '')
      .toLowerCase();
  return plain(a) === plain(b);
}

/** How many folders are looked at for a clone nobody told Vitrine of. */
const LOOK_MAX = 500;

/**
 * A checkout of the repository on this computer: one of a known project or session, or one beside
 * them or beside the folder that was named.
 */
export function repositoryHere(db: Db, origin: string, near: readonly string[]): string | null {
  const roots = db
    .select()
    .from(t.projectRoots)
    .all()
    .filter((r) => r.host === HOST && !r.worktree)
    .map((r) => r.path);
  const cwds = db.selectDistinct({ cwd: t.sessions.cwd }).from(t.sessions).all();
  const worked = cwds.flatMap(({ cwd }) => (cwd ? (locate(cwd).mainRoot ?? []) : []));
  const parents = [...near.map((path) => dirname(path)), usualParent(db)];
  const beside = parents.flatMap((parent) => {
    try {
      return readdirSync(parent)
        .slice(0, LOOK_MAX)
        .map((name) => join(parent, name));
    } catch {
      return [];
    }
  });
  for (const path of new Set([...roots, ...worked, ...beside])) {
    const url = remoteFromConfig(readText(join(path, '.git', 'config')));
    if (url && sameOrigin(url, origin)) return realFolder(path);
  }
  return null;
}

/** Whether a folder that is there holds nothing. One that may not be written to is not looked into. */
const isEmpty = async (path: string): Promise<boolean> =>
  canBeMade(path) && (await readdir(path).catch(() => ['a file'])).length === 0;

/** The folder as the person typed it: whole, or from the home folder. */
export function typedFolder(typed: string): string {
  const home = homedir();
  const path = typed.trim();
  if (path === '~' || path.startsWith('~/')) return resolve(home, path.slice(2));
  if (!isAbsolute(path)) {
    throw new MoveError('damaged', `Name a whole path for the folder, or one from ~/: ${path}`);
  }
  return resolve(path);
}

function usualFolder(db: Db, ask: FactsAsk, repo: string | null, post: Signpost | null): string {
  // Where it was before: taken again when it is as it was, and said to be in the way when not.
  if (post?.left) return post.left.top;
  if (repo !== null) return freeFolder(join(dirname(repo), basename(ask.top)));
  if (ask.fromHome !== null) return freeFolder(join(homedir(), ask.fromHome));
  return freeFolder(join(usualParent(db), basename(ask.top)));
}

async function folderState(
  path: string,
  ask: FactsAsk,
  post: Signpost | null,
): Promise<TargetFacts['folder']['state']> {
  const left = post?.left ?? null;
  if (!existsSync(path)) return canBeMade(path) ? 'free' : 'shut';
  if (await isEmpty(path)) return 'free';
  if (left !== null && realFolder(path) === left.top) {
    if (left.kind === 'git') return (await asLeft(path, left, ask.session)) ? 'left' : 'changed';
    try {
      await placeFolder({ folder: path, moveId: ask.session, left });
      return 'left';
    } catch (error) {
      if (error instanceof MoveError) return 'changed';
      throw error;
    }
  }
  return ask.kind === null ? 'copied' : 'taken';
}

/** What this computer says to one that would send it a session. */
export async function targetFacts(
  db: Db,
  ask: FactsAsk,
  { name, level }: { name: string; level: ComputerLevel },
): Promise<FactsSaid> {
  const post = signpostOf(db, ask.session);
  const named = ask.folder === null ? null : typedFolder(ask.folder);
  const repo =
    ask.origin === null ? null : repositoryHere(db, ask.origin, named === null ? [] : [named]);
  const path = named ?? usualFolder(db, ask, repo, post);
  const holding = projectsHolding(claudeDir(), ask.session);
  const own = projectFolderName(futureFolder(path));
  const others = holding.filter((project) => project !== own);
  const here = holding.includes(own);
  const record = post !== null ? 'left' : getSession(db, ask.session) ? 'own' : 'none';
  const copy = join(claudeDir(), 'projects', own, `${ask.session}.jsonl`);
  const disk = await statfs(homeDir()).catch(() => null);
  return {
    facts: {
      name,
      level,
      claude: await claudeNow(),
      ...accountNow(),
      repository:
        ask.origin === null
          ? null
          : repo === null
            ? { state: 'missing' }
            : { state: 'there', path: repo },
      folder: { path, state: await folderState(path, ask, post) },
      freeBytes: disk === null ? null : Number(disk.bavail) * Number(disk.bsize),
      folds: foldsNames(path),
      conversation:
        others.length > 1 ? 'two-others' : !here ? 'none' : post === null ? 'other' : 'beginning',
      elsewhere: others.length === 1,
      record,
      worktreeExists: ask.worktree !== null && existsSync(ask.worktree),
      defaults: startDefaults(getSettings(db)),
    },
    copy: here && post !== null ? { name: 'copy', ...(await hashFile(copy)) } : null,
  };
}
