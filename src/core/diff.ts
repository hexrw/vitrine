// What a session changed in code, read from git, read-only.
//
// The session's branch (as Claude Code recorded it in the transcript) is
// compared with the closest of its likely bases (the pull request's target,
// origin/HEAD, main, master, staging, develop...): the one it left last.
// When the branch is gone, or the session worked on the base itself, the
// commits the activity index saw it make are used, as far as git still has
// them. Changes not committed yet are listed apart, while the session's folder
// still has the branch checked out.
//
// A session can also commit or edit in other repositories than its folder's
// (a session in ~/Work committing in ~/Work/shop). Those are found from what
// the activity index saw: the folder each commit was made in, and the files
// the session edited. Each gets its own entry: the session's own commits
// there, and changes not committed yet to the files the session edited. A
// commit counts in one repository only: the one it was made in when the
// transcript shows it, else the folder's, else the first that has it.
//
// Only commands that read are run, with optional locks off (no index
// refresh), no pager, no prompts and none of the programs a repository's own
// configuration names (git.ts), nor external diff and textconv programs, with
// a time limit and an output cap. A file's diff is only
// ever produced for a path that is one of the diff's own files, in a
// repository the diff lists, so nothing else can be read through it.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import type {
  DiffFile,
  DiffFileStatus,
  DiffRepository,
  DiffResponse,
  DiffUnavailable,
  FileDiffResponse,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import { gitRead, gitReadEnv, gitTreeEnv, SUBMODULES_SHUT } from './git.ts';
import { HOST } from './paths.ts';
import * as t from './schema.ts';

const GIT_TIMEOUT_MS = 8000;
const MAX_OUTPUT = 8 << 20;
export const MAX_FILE_DIFF = 256 << 10;
export const MAX_FILES = 1000;
const MAX_UNTRACKED = 200;
/** Other repositories looked at, and folders looked up to find them. */
const MAX_REPOSITORIES = 10;
const MAX_FOLDERS = 50;
/** Edited files whose uncommitted changes another repository shows. */
const MAX_EDITED = 500;
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
/** Branches a feature branch is usually cut from, in order of preference on a tie. */
const BASE_NAMES = ['main', 'master', 'staging', 'develop', 'dev', 'trunk'];

// ----------------------------------------------------------------- running

/** The code of a command that was not run: none of git's own. */
const UNREAD = -1;
const READS_FILES: ReadonlySet<string> = new Set([
  'diff',
  'update-index',
  'read-tree',
  'write-tree',
]);

/** The command among git's arguments, past the settings before it. */
function commandOf(args: readonly string[]): string {
  let i = 0;
  while (args[i] === '-c') i += 2;
  return args[i] ?? '';
}

export interface GitResult {
  code: number;
  out: Buffer;
  truncated: boolean;
}

export async function git(
  cwd: string,
  args: string[],
  {
    maxBytes = MAX_OUTPUT,
    input,
    env: more,
  }: { maxBytes?: number; input?: string; env?: Record<string, string> } = {},
): Promise<GitResult> {
  // These may read the working tree, whose files go through filters, or write an index.
  const own = READS_FILES.has(commandOf(args)) ? await gitTreeEnv(cwd) : gitReadEnv();
  const env = own && { ...own, ...more };
  if (env === null) return { code: UNREAD, out: Buffer.alloc(0), truncated: false };
  const proc = Bun.spawn(gitRead(['-c', 'core.quotePath=false', ...args]), {
    cwd,
    env,
    stdin: input === undefined ? 'ignore' : new TextEncoder().encode(input),
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const timer = setTimeout(() => proc.kill(), GIT_TIMEOUT_MS);
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  try {
    for await (const chunk of proc.stdout) {
      if (size + chunk.length > maxBytes) {
        chunks.push(chunk.subarray(0, maxBytes - size));
        size = maxBytes;
        truncated = true;
        proc.kill();
        break;
      }
      chunks.push(chunk);
      size += chunk.length;
    }
    const code = await proc.exited;
    return { code: truncated ? 0 : code, out: Buffer.concat(chunks), truncated };
  } finally {
    clearTimeout(timer);
  }
}

const text = (r: GitResult) => r.out.toString('utf8').trim();

async function ok(cwd: string, args: string[]): Promise<string | null> {
  const r = await git(cwd, args);
  return r.code === 0 ? text(r) : null;
}

// ----------------------------------------------------------------- parsing

const STATUS: Record<string, DiffFileStatus> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  T: 'typechange',
};

type NameStatus = Pick<DiffFile, 'path' | 'oldPath' | 'status'>;
type NumStat = Pick<DiffFile, 'path' | 'added' | 'removed' | 'binary'>;

/** `--name-status -z` output, in order. */
function nameStatuses(text: string): NameStatus[] {
  const out: NameStatus[] = [];
  const parts = text.split('\0');
  for (let i = 0; i < parts.length; ) {
    const code = parts[i++] ?? '';
    if (!code) continue;
    const status = STATUS[code[0] ?? ''] ?? 'modified';
    const two = status === 'renamed' || status === 'copied';
    const oldPath = two ? (parts[i++] ?? null) : null;
    const path = parts[i++] ?? '';
    if (path) out.push({ path, oldPath, status });
  }
  return out;
}

/** `--numstat -z` output, in order; a rename's entry names its new path. */
function numStats(text: string): NumStat[] {
  const out: NumStat[] = [];
  const parts = text.split('\0');
  for (let i = 0; i < parts.length; ) {
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(parts[i++] ?? '');
    if (!m) continue;
    let path = m[3] ?? '';
    if (path === '') {
      i++; // the old path of a rename
      path = parts[i++] ?? '';
    }
    const binary = m[1] === '-';
    out.push({
      path,
      binary,
      added: binary ? null : Number(m[1]),
      removed: binary ? null : Number(m[2]),
    });
  }
  return out;
}

/** `git diff --name-status -z` and `--numstat -z` (same options), joined by path. */
export function parseDiff(nameStatus: string, numstat: string): DiffFile[] {
  const files = new Map<string, DiffFile>();
  for (const e of nameStatuses(nameStatus)) {
    files.set(e.path, { ...e, added: null, removed: null, binary: false });
  }
  for (const n of numStats(numstat)) {
    const file = files.get(n.path);
    if (file) Object.assign(file, { added: n.added, removed: n.removed, binary: n.binary });
  }
  return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Several commits' diffs (diff-tree --stdin) added up per path: line counts
 * summed, the first status kept unless the file ends up deleted.
 */
export function sumDiffs(nameStatus: string, numstat: string): DiffFile[] {
  const files = new Map<string, DiffFile>();
  for (const e of nameStatuses(nameStatus)) {
    const seen = files.get(e.path);
    if (!seen) files.set(e.path, { ...e, added: 0, removed: 0, binary: false });
    else if (e.status === 'deleted') seen.status = 'deleted';
    else if (seen.status === 'deleted') seen.status = 'modified';
  }
  for (const n of numStats(numstat)) {
    const file = files.get(n.path);
    if (!file) continue;
    file.binary ||= n.binary;
    file.added = file.binary ? null : (file.added ?? 0) + (n.added ?? 0);
    file.removed = file.binary ? null : (file.removed ?? 0) + (n.removed ?? 0);
  }
  return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}

// ------------------------------------------------------------ the session

export interface Plan {
  state: 'ready' | 'unavailable';
  reason: DiffUnavailable | null;
  top: string | null;
  branch: string | null;
  source: 'branch' | 'commits' | null;
  base: string | null;
  baseSha: string | null;
  headSha: string | null;
  commits: number;
  /** Commits mode with commits that are not one line of history: each one's own diff. */
  shas: string[] | null;
  files: DiffFile[];
  /** The folder whose working tree holds uncommitted changes of the branch, when it does. */
  worktree: string | null;
  uncommitted: DiffFile[];
  /** New files past the first MAX_UNTRACKED, which are not listed. */
  unlisted: string[];
  /** The folder that holds the session's files as they stand now, changes or not; null: only commits do. */
  checkout: string | null;
}

const unavailable = (
  reason: DiffUnavailable,
  top: string | null = null,
  branch: string | null = null,
): Plan => ({
  state: 'unavailable',
  reason,
  top,
  branch,
  source: null,
  base: null,
  baseSha: null,
  headSha: null,
  commits: 0,
  shas: null,
  files: [],
  worktree: null,
  uncommitted: [],
  unlisted: [],
  checkout: null,
});

/** Committed changes between fixed commits never change: kept for the next request. */
const cache = new Map<string, Plan>();
const CACHE_SIZE = 64;

function remember(key: string, plan: Plan): void {
  cache.set(key, plan);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value ?? '');
}

const ready = (top: string, branch: string | null): Plan => ({
  ...unavailable('git-failed', top, branch),
  state: 'ready',
  reason: null,
});

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const BRANCH = /^(?!-)(?!.*\.\.)[\w./+@-]{1,250}$/;

async function toplevel(dir: string | null): Promise<string | null> {
  if (!dir || !isDir(dir)) return null;
  return ok(dir, ['rev-parse', '--show-toplevel']);
}

/** The ref a base name resolves to, preferring the remote's (local copies go stale). */
async function baseCandidates(top: string, branch: string, preferred: string[]): Promise<string[]> {
  const listed = await ok(top, [
    'for-each-ref',
    '--format=%(refname)',
    'refs/heads',
    'refs/remotes/origin',
  ]);
  const refs = new Set((listed ?? '').split('\n').filter(Boolean));
  const head = await ok(top, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
  const names = [
    ...preferred,
    ...(head ? [head.replace(/^refs\/remotes\/origin\//, '')] : []),
    ...BASE_NAMES,
  ];
  const out: string[] = [];
  for (const name of names) {
    if (name === branch) continue;
    for (const ref of [`refs/remotes/origin/${name}`, `refs/heads/${name}`]) {
      if (refs.has(ref) && !out.includes(ref)) out.push(ref);
    }
  }
  return out;
}

const shortRef = (ref: string) => ref.replace(/^refs\/(?:heads|remotes)\//, '');

/** The files changed between two commits (or a commit and the working tree). */
export async function diffFiles(
  top: string,
  range: string[],
  env?: Record<string, string>,
): Promise<DiffFile[] | null> {
  const opts = ['-z', '-M', '--no-ext-diff', '--no-textconv', SUBMODULES_SHUT, ...range];
  const [names, nums] = await Promise.all([
    git(top, ['diff', '--name-status', ...opts], { env }),
    git(top, ['diff', '--numstat', ...opts], { env }),
  ]);
  if (names.code !== 0 || nums.code !== 0) return null;
  return parseDiff(names.out.toString('utf8'), nums.out.toString('utf8'));
}

interface KnownCommit {
  sha: string;
  /** The folder it was made in, when the transcript shows it. */
  dir: string | null;
}

function dirOf(detail: string | null): string | null {
  if (!detail) return null;
  try {
    const value: unknown = JSON.parse(detail);
    const dir =
      value && typeof value === 'object' ? (value as Record<string, unknown>).dir : undefined;
    return typeof dir === 'string' && isAbsolute(dir) ? dir : null;
  } catch {
    return null;
  }
}

/** Commits the session made, as the activity index saw them, oldest first. */
function knownCommits(db: Db, sessionId: string): KnownCommit[] {
  const seen = new Map<string, KnownCommit>();
  for (const row of db
    .select({ ref: t.activityEvents.ref, detail: t.activityEvents.detail })
    .from(t.activityEvents)
    .where(
      and(
        eq(t.activityEvents.sessionId, sessionId),
        eq(t.activityEvents.kind, 'commit'),
        isNotNull(t.activityEvents.ref),
      ),
    )
    .orderBy(asc(t.activityEvents.at), asc(t.activityEvents.id))
    .all()) {
    const sha = row.ref ?? '';
    if (/^[0-9a-f]{7,40}$/.test(sha) && !seen.has(sha)) {
      seen.set(sha, { sha, dir: dirOf(row.detail) });
    }
  }
  return [...seen.values()];
}

/** Those of `shas` that are commits the repository has, in full. */
export async function existing(top: string, shas: string[]): Promise<string[]> {
  if (shas.length === 0) return [];
  const r = await git(top, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], {
    input: `${shas.map((s) => `${s}^{commit}`).join('\n')}\n`,
  });
  if (r.code !== 0) return [];
  const found: string[] = [];
  for (const line of text(r).split('\n')) {
    const [sha, type] = line.split(' ');
    if (type === 'commit' && sha && !found.includes(sha)) found.push(sha);
  }
  return found;
}

async function commitsPlan(
  top: string,
  branch: string | null,
  candidates: string[],
): Promise<Plan> {
  const shas = await existing(top, candidates);
  if (shas.length === 0) return unavailable('no-branch', top, branch);
  const key = `${top}\0commits\0${shas.join(',')}`;
  const cached = cache.get(key);
  if (cached) return { ...cached, branch };
  const plan = await commitsDiff(top, branch, shas);
  if (plan.state === 'ready') remember(key, plan);
  return plan;
}

/** The diff of a session's own commits: one range when they are one line of history. */
/** The session's own commits, each against its parent, added up: nobody else's work in between. */
async function commitsDiff(top: string, branch: string | null, shas: string[]): Promise<Plan> {
  const opts = ['diff-tree', '--stdin', '-r', '-z', '-M', '--root', '--no-commit-id'];
  const input = `${shas.join('\n')}\n`;
  const [names, nums] = await Promise.all([
    git(top, [...opts, '--name-status', '--no-ext-diff', '--no-textconv'], { input }),
    git(top, [...opts, '--numstat', '--no-ext-diff', '--no-textconv'], { input }),
  ]);
  if (names.code !== 0 || nums.code !== 0) return unavailable('git-failed', top, branch);
  return {
    ...ready(top, branch),
    source: 'commits',
    headSha: shas.at(-1) ?? null,
    commits: shas.length,
    shas,
    files: sumDiffs(names.out.toString('utf8'), nums.out.toString('utf8')),
  };
}

async function uncommittedOf(
  folder: string,
  branch: string,
): Promise<{ top: string; files: DiffFile[]; unlisted: string[] } | null> {
  const top = await toplevel(folder);
  if (!top) return null;
  const head = await ok(top, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (head !== branch) return null;
  const files = (await diffFiles(top, ['HEAD'])) ?? [];
  const others = await git(top, ['ls-files', '--others', '--exclude-standard', '-z']);
  let unlisted: string[] = [];
  if (others.code === 0) {
    const paths = others.out.toString('utf8').split('\0').filter(Boolean);
    unlisted = paths.slice(MAX_UNTRACKED);
    for (const path of paths.slice(0, MAX_UNTRACKED)) {
      files.push({
        path,
        oldPath: null,
        status: 'untracked',
        added: null,
        removed: null,
        binary: false,
      });
    }
  }
  return { top, files, unlisted };
}

/** Uncommitted changes to the files the session edited in a repository other than its folder's. */
async function editedChanges(top: string, paths: string[]): Promise<DiffFile[]> {
  if (paths.length === 0) return [];
  const spec = ['--', ...paths.slice(0, MAX_EDITED).map((p) => `:(literal)${p}`)];
  const files = (await diffFiles(top, ['HEAD', ...spec])) ?? [];
  const others = await git(top, ['ls-files', '--others', '--exclude-standard', '-z', ...spec]);
  if (others.code === 0) {
    for (const path of others.out.toString('utf8').split('\0').filter(Boolean)) {
      files.push({
        path,
        oldPath: null,
        status: 'untracked',
        added: null,
        removed: null,
        binary: false,
      });
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** An edited file as an absolute path: stored paths are absolute, ~/..., or relative to the folder. */
function absolutePath(path: string, folder: string | null): string | null {
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  if (isAbsolute(path)) return path;
  return folder ? join(folder, path) : null;
}

const realDir = (path: string): string | null => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};

interface Elsewhere {
  top: string;
  /** Commits made here (as candidates; git says which it has). */
  shas: string[];
  /** Edited files, relative to `top`. */
  edited: string[];
}

/**
 * The other repositories the session committed to or edited in, besides
 * `primary` (its folder's): from the folders its commits were made in and
 * the folders of the files it edited. Each commit goes to one repository.
 */
async function elsewhere(
  db: Db,
  sessionId: string,
  folder: string | null,
  primary: string | null,
  commits: KnownCommit[],
): Promise<{ repos: Elsewhere[]; primaryShas: string[] }> {
  // Folders are looked up once, and not at all inside a repository already found.
  const tops = new Map<string, string | null>();
  const found: string[] = primary ? [primary] : [];
  const topOf = async (path: string): Promise<string | null> => {
    const dir = realDir(path);
    if (!dir) return null;
    const inside = found.find((top) => dir === top || dir.startsWith(`${top}/`));
    if (inside) return inside;
    if (!tops.has(dir) && tops.size < MAX_FOLDERS) {
      const top = await toplevel(dir);
      tops.set(dir, top);
      if (top) found.push(top);
    }
    return tops.get(dir) ?? null;
  };
  const repos = new Map<string, Elsewhere>();
  const repo = (top: string): Elsewhere | null => {
    const known = repos.get(top);
    if (known) return known;
    if (repos.size >= MAX_REPOSITORIES) return null;
    const fresh: Elsewhere = { top, shas: [], edited: [] };
    repos.set(top, fresh);
    return fresh;
  };
  const primaryShas: string[] = [];
  const floating: string[] = [];
  for (const c of commits) {
    const top = c.dir ? await topOf(c.dir) : null;
    if (top && top !== primary) repo(top)?.shas.push(c.sha);
    else if (top) primaryShas.push(c.sha);
    else floating.push(c.sha);
  }
  // A commit whose folder is not known: the folder's repository when it has it.
  const inPrimary = primary && floating.length > 0 ? await existing(primary, floating) : [];
  const has = (shas: string[], sha: string) => shas.some((f) => f.startsWith(sha));
  primaryShas.push(...floating.filter((sha) => has(inPrimary, sha)));
  const unplaced = floating.filter((sha) => !has(inPrimary, sha));
  const files = db
    .select({ path: t.activityFiles.path })
    .from(t.activityFiles)
    .where(eq(t.activityFiles.sessionId, sessionId))
    .all();
  for (const f of files) {
    const path = absolutePath(f.path, folder);
    const dir = path ? realDir(dirname(path)) : null;
    const top = dir ? await topOf(dir) : null;
    if (!path || !dir || !top || top === primary) continue;
    const rel = relative(top, join(dir, basename(path)));
    if (safePath(rel)) repo(top)?.edited.push(rel);
  }
  // Else the first other repository that has it.
  let left = unplaced;
  for (const r of repos.values()) {
    if (left.length === 0) break;
    const there = await existing(r.top, left);
    r.shas.push(...left.filter((sha) => has(there, sha)));
    left = left.filter((sha) => !has(there, sha));
  }
  return { repos: [...repos.values()], primaryShas: primary ? [...primaryShas, ...left] : [] };
}

/** The plan of a repository the session worked in besides its folder's. */
async function elsewherePlan(r: Elsewhere): Promise<Plan> {
  const committed = r.shas.length > 0 ? await commitsPlan(r.top, null, r.shas) : null;
  const base = committed?.state === 'ready' ? committed : ready(r.top, null);
  const uncommitted = await editedChanges(r.top, [...new Set(r.edited)]);
  return {
    ...base,
    worktree: uncommitted.length > 0 ? r.top : null,
    uncommitted,
    checkout: r.top,
  };
}

/**
 * Works out what to compare for a session, per repository: its folder's first
 * (when it is one), then each other repository it committed to or edited in.
 * Never empty: a session without any repository gets its folder's reason.
 */
export async function planDiffs(db: Db, sessionId: string): Promise<Plan[]> {
  const session = db.select().from(t.sessions).where(eq(t.sessions.id, sessionId)).get();
  if (!session) return [unavailable('no-folder')];
  if (session.host !== null && session.host !== HOST) return [unavailable('other-host')];
  const activity = db
    .select({ cwd: t.activity.cwd, branch: t.activity.branch })
    .from(t.activity)
    .where(eq(t.activity.sessionId, sessionId))
    .get();
  const folder = session.cwd ?? activity?.cwd ?? null;
  const commits = knownCommits(db, sessionId);
  const primaryTop = await folderTop(db, session.projectId, folder);
  const found = await elsewhere(db, sessionId, folder, primaryTop, commits);
  const primary = await planFolder(
    db,
    sessionId,
    session,
    activity,
    folder,
    primaryTop,
    found.primaryShas,
  );
  const others: Plan[] = [];
  for (const r of found.repos) {
    const plan = await elsewherePlan(r);
    if (plan.files.length > 0 || plan.uncommitted.length > 0) others.push(plan);
  }
  return primary.top !== null || others.length === 0 ? [primary, ...others] : others;
}

/** The plan shown on its own: the first repository with changes, else the first. */
export function lead(plans: Plan[]): Plan {
  return (
    plans.find((p) => p.state === 'ready' && (p.files.length > 0 || p.uncommitted.length > 0)) ??
    plans.find((p) => p.state === 'ready') ??
    plans[0] ??
    unavailable('no-folder')
  );
}

/** Works out what to compare for a session: repository, branch, base (the lead repository's). */
export async function planDiff(db: Db, sessionId: string): Promise<Plan> {
  return lead(await planDiffs(db, sessionId));
}

/** The repository of the session's folder, or else of its project's checkout. */
async function folderTop(
  db: Db,
  projectId: string | null,
  folder: string | null,
): Promise<string | null> {
  const roots = projectId
    ? db
        .select({ path: t.projectRoots.path, worktree: t.projectRoots.worktree })
        .from(t.projectRoots)
        .where(and(eq(t.projectRoots.projectId, projectId), eq(t.projectRoots.host, HOST)))
        .all()
        .sort((a, b) => Number(a.worktree) - Number(b.worktree))
    : [];
  let top = await toplevel(folder);
  for (const root of roots) {
    if (top) break;
    top = await toplevel(root.path);
  }
  return top;
}

/** What to compare in the session's own folder's repository: its branch against a base, or its commits. */
async function planFolder(
  db: Db,
  sessionId: string,
  session: typeof t.sessions.$inferSelect,
  activity: { cwd: string | null; branch: string | null } | undefined,
  folder: string | null,
  top: string | null,
  shas: string[],
): Promise<Plan> {
  if (!top) {
    const roots = session.projectId
      ? db
          .select({ path: t.projectRoots.path })
          .from(t.projectRoots)
          .where(
            and(eq(t.projectRoots.projectId, session.projectId), eq(t.projectRoots.host, HOST)),
          )
          .all()
      : [];
    return unavailable(!folder && roots.length === 0 ? 'no-folder' : 'no-repository');
  }
  const raw = activity?.branch ?? session.branch;
  const branch = raw && BRANCH.test(raw) ? raw : null;
  const tip = branch
    ? ((await ok(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`])) ??
      (await ok(top, [
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/remotes/origin/${branch}^{commit}`,
      ])))
    : null;
  const local = folder && branch && existsSync(folder) ? await uncommittedOf(folder, branch) : null;
  const withLocal = (plan: Plan): Plan =>
    local
      ? {
          ...plan,
          worktree: local.top,
          uncommitted: local.files,
          unlisted: local.unlisted,
          checkout: local.top,
        }
      : plan;
  if (!branch || !tip || BASE_NAMES.includes(branch)) {
    return withLocal(await commitsPlan(top, branch, shas));
  }
  const targets = db
    .select({ target: t.pullRequests.targetBranch })
    .from(t.sessionPullRequests)
    .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.sessionPullRequests.pullRequestId))
    .where(
      and(eq(t.sessionPullRequests.sessionId, sessionId), isNotNull(t.pullRequests.targetBranch)),
    )
    .all()
    .flatMap((r) => (r.target && BRANCH.test(r.target) ? [r.target] : []));
  let best: { ref: string; sha: string; ahead: number } | null = null;
  for (const ref of await baseCandidates(top, branch, targets)) {
    const sha = await ok(top, ['merge-base', ref, tip]);
    if (!sha) continue;
    const ahead = Number(await ok(top, ['rev-list', '--count', `${sha}..${tip}`]));
    if (Number.isFinite(ahead) && (!best || ahead < best.ahead)) best = { ref, sha, ahead };
  }
  if (!best) return withLocal(await commitsPlan(top, branch, shas));
  if (best.ahead === 0) {
    // Nothing on the branch past its base (merged, or nothing committed yet):
    // the session's own commits say more, when git still has them.
    const own = await commitsPlan(top, branch, shas);
    if (own.state === 'ready' && own.files.length > 0) return withLocal(own);
  }
  const key = `${top}\0${best.sha}\0${tip}`;
  let plan = cache.get(key);
  if (!plan) {
    const files = await diffFiles(top, [best.sha, tip]);
    if (!files) return unavailable('git-failed', top, branch);
    plan = {
      ...ready(top, branch),
      source: 'branch',
      base: shortRef(best.ref),
      baseSha: best.sha,
      headSha: tip,
      commits: best.ahead,
      files,
    };
    remember(key, plan);
  }
  return withLocal(plan);
}

/** A folder as the page shows it. */
export const shown = (path: string | null) => {
  const home = homedir();
  return path && home && path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
};

/** One repository's entry of the response. */
export function repositoryOf(plan: Plan): DiffRepository {
  let added = 0;
  let removed = 0;
  for (const f of plan.files) {
    added += f.added ?? 0;
    removed += f.removed ?? 0;
  }
  return {
    state: plan.state,
    reason: plan.reason,
    source: plan.source,
    repository: shown(plan.top),
    branch: plan.branch,
    base: plan.base,
    baseSha: plan.baseSha,
    headSha: plan.headSha,
    commits: plan.commits,
    files: plan.files.slice(0, MAX_FILES),
    filesTotal: plan.files.length,
    added,
    removed,
    uncommitted: plan.uncommitted.slice(0, MAX_FILES),
  };
}

export async function sessionDiff(db: Db, sessionId: string): Promise<DiffResponse> {
  const plans = await planDiffs(db, sessionId);
  const repositories = plans.filter((p) => p.top !== null).map(repositoryOf);
  return { sessionId, ...repositoryOf(lead(plans)), repositories, now: Date.now() };
}

/** A path as a diff names it: relative, inside, no tricks. */
export function safePath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 4096 &&
    !path.includes('\0') &&
    !path.startsWith('/') &&
    !path.startsWith('-') &&
    !path.split('/').some((part) => part === '..' || part === '.' || part === '')
  );
}

/** Cuts a diff at `max` bytes, on a line boundary. */
export function capped(
  out: Buffer,
  max: number,
  truncated: boolean,
): { diff: string; truncated: boolean } {
  if (out.length <= max && !truncated) return { diff: out.toString('utf8'), truncated: false };
  const head = out.subarray(0, max);
  const nl = head.lastIndexOf(10);
  return {
    diff: head.subarray(0, nl > 0 ? nl + 1 : head.length).toString('utf8'),
    truncated: true,
  };
}

export async function sessionFileDiff(
  db: Db,
  sessionId: string,
  path: string,
  uncommitted: boolean,
  /** One of the diff's repositories as it names them; null: the one shown on its own. */
  repository: string | null = null,
): Promise<FileDiffResponse> {
  const answer = (fields: Partial<FileDiffResponse>): FileDiffResponse => ({
    sessionId,
    path,
    state: 'unavailable',
    reason: null,
    binary: false,
    diff: null,
    truncated: false,
    now: Date.now(),
    ...fields,
  });
  if (!safePath(path)) return answer({ reason: 'not-in-diff' });
  const plans = await planDiffs(db, sessionId);
  const plan =
    repository === null
      ? lead(plans)
      : plans.find((p) => p.top !== null && shown(p.top) === repository);
  if (!plan) return answer({ reason: 'not-in-diff' });
  if (plan.state !== 'ready' && !uncommitted) return answer({ reason: plan.reason });
  const list = uncommitted ? plan.uncommitted : plan.files;
  const file = list.find((f) => f.path === path);
  const top = uncommitted ? plan.worktree : plan.top;
  if (!file || !top) return answer({ reason: 'not-in-diff' });
  if (file.binary) return answer({ state: 'ready', binary: true });
  const literal = (p: string) => `:(literal)${p}`;
  const paths = file.oldPath ? [literal(file.oldPath), literal(path)] : [literal(path)];
  const opts = ['diff', '-M', '--no-ext-diff', '--no-textconv', '--no-color', SUBMODULES_SHUT];
  let result: GitResult;
  if (uncommitted && file.status === 'untracked') {
    // Not in git yet: compared with nothing. git exits 1 when there is a difference.
    result = await git(
      top,
      [
        'diff',
        '--no-index',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        '--',
        '/dev/null',
        path,
      ],
      {
        maxBytes: MAX_FILE_DIFF + 1,
      },
    );
    if (result.code === 1) result = { ...result, code: 0 };
  } else if (uncommitted) {
    result = await git(top, [...opts, 'HEAD', '--', ...paths], { maxBytes: MAX_FILE_DIFF + 1 });
  } else if (plan.shas) {
    result = await git(
      top,
      [
        'log',
        '--no-walk=unsorted',
        '--format=commit %H%n%s%n',
        '-p',
        '-M',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        ...plan.shas,
        '--',
        ...paths,
      ],
      { maxBytes: MAX_FILE_DIFF + 1 },
    );
  } else {
    result = await git(
      top,
      [...opts, plan.baseSha ?? EMPTY_TREE, plan.headSha ?? 'HEAD', '--', ...paths],
      {
        maxBytes: MAX_FILE_DIFF + 1,
      },
    );
  }
  if (result.code !== 0) return answer({ reason: 'git-failed' });
  if (/^Binary files .* differ$/m.test(result.out.subarray(0, 4096).toString('utf8'))) {
    return answer({ state: 'ready', binary: true });
  }
  return answer({ state: 'ready', ...capped(result.out, MAX_FILE_DIFF, result.truncated) });
}
