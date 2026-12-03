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
// Only commands that read are run, with optional locks off (no index
// refresh), no pager, no prompts, no external diff or textconv programs and
// no fsmonitor, with a time limit and an output cap. A file's diff is only
// ever produced for a path that is one of the diff's own files, so nothing
// outside the session's repository can be read through it.
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import type {
  DiffFile,
  DiffFileStatus,
  DiffResponse,
  DiffUnavailable,
  FileDiffResponse,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import { HOST } from './paths.ts';
import * as t from './schema.ts';

const GIT_TIMEOUT_MS = 8000;
const MAX_OUTPUT = 8 << 20;
export const MAX_FILE_DIFF = 256 << 10;
export const MAX_FILES = 1000;
const MAX_UNTRACKED = 200;
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
/** Branches a feature branch is usually cut from, in order of preference on a tie. */
const BASE_NAMES = ['main', 'master', 'staging', 'develop', 'dev', 'trunk'];

// ----------------------------------------------------------------- running

interface GitResult {
  code: number;
  out: Buffer;
  truncated: boolean;
}

/** The environment git runs in: nothing that points it elsewhere, nothing that writes or asks. */
function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('GIT_')) env[key] = value;
  }
  return {
    ...env,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_PAGER: 'cat',
    PAGER: 'cat',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    LC_ALL: 'C',
  };
}

export async function git(
  cwd: string,
  args: string[],
  { maxBytes = MAX_OUTPUT, input }: { maxBytes?: number; input?: string } = {},
): Promise<GitResult> {
  const proc = Bun.spawn(
    ['git', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '--no-pager', ...args],
    {
      cwd,
      env: gitEnv(),
      stdin: input === undefined ? 'ignore' : new TextEncoder().encode(input),
      stdout: 'pipe',
      stderr: 'ignore',
    },
  );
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
async function diffFiles(top: string, range: string[]): Promise<DiffFile[] | null> {
  const opts = ['-z', '-M', '--no-ext-diff', '--no-textconv', ...range];
  const [names, nums] = await Promise.all([
    git(top, ['diff', '--name-status', ...opts]),
    git(top, ['diff', '--numstat', ...opts]),
  ]);
  if (names.code !== 0 || nums.code !== 0) return null;
  return parseDiff(names.out.toString('utf8'), nums.out.toString('utf8'));
}

/** Commits the session made, as the activity index saw them, oldest first. */
function knownCommits(db: Db, sessionId: string): string[] {
  const shas = db
    .select({ ref: t.activityEvents.ref })
    .from(t.activityEvents)
    .where(
      and(
        eq(t.activityEvents.sessionId, sessionId),
        eq(t.activityEvents.kind, 'commit'),
        isNotNull(t.activityEvents.ref),
      ),
    )
    .orderBy(asc(t.activityEvents.at), asc(t.activityEvents.id))
    .all()
    .map((r) => r.ref ?? '')
    .filter((s) => /^[0-9a-f]{7,40}$/.test(s));
  return [...new Set(shas)];
}

async function existing(top: string, shas: string[]): Promise<string[]> {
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
  db: Db,
  sessionId: string,
  top: string,
  branch: string | null,
): Promise<Plan> {
  const shas = await existing(top, knownCommits(db, sessionId));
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
): Promise<{ top: string; files: DiffFile[] } | null> {
  const top = await toplevel(folder);
  if (!top) return null;
  const head = await ok(top, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (head !== branch) return null;
  const files = (await diffFiles(top, ['HEAD'])) ?? [];
  const others = await git(top, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (others.code === 0) {
    for (const path of others.out
      .toString('utf8')
      .split('\0')
      .filter(Boolean)
      .slice(0, MAX_UNTRACKED)) {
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
  return { top, files };
}

/** Works out what to compare for a session: repository, branch, base. */
export async function planDiff(db: Db, sessionId: string): Promise<Plan> {
  const session = db.select().from(t.sessions).where(eq(t.sessions.id, sessionId)).get();
  if (!session) return unavailable('no-folder');
  if (session.host !== null && session.host !== HOST) return unavailable('other-host');
  const activity = db
    .select({ cwd: t.activity.cwd, branch: t.activity.branch })
    .from(t.activity)
    .where(eq(t.activity.sessionId, sessionId))
    .get();
  const folder = session.cwd ?? activity?.cwd ?? null;
  const roots = session.projectId
    ? db
        .select({ path: t.projectRoots.path, worktree: t.projectRoots.worktree })
        .from(t.projectRoots)
        .where(and(eq(t.projectRoots.projectId, session.projectId), eq(t.projectRoots.host, HOST)))
        .all()
        .sort((a, b) => Number(a.worktree) - Number(b.worktree))
    : [];
  if (!folder && roots.length === 0) return unavailable('no-folder');
  let top = await toplevel(folder);
  for (const root of roots) {
    if (top) break;
    top = await toplevel(root.path);
  }
  if (!top) return unavailable('no-repository');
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
    local ? { ...plan, worktree: local.top, uncommitted: local.files } : plan;
  if (!branch || !tip || BASE_NAMES.includes(branch)) {
    return withLocal(await commitsPlan(db, sessionId, top, branch));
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
  if (!best) return withLocal(await commitsPlan(db, sessionId, top, branch));
  if (best.ahead === 0) {
    // Nothing on the branch past its base (merged, or nothing committed yet):
    // the session's own commits say more, when git still has them.
    const own = await commitsPlan(db, sessionId, top, branch);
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

const shown = (path: string | null) => {
  const home = homedir();
  return path && home && path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
};

export async function sessionDiff(db: Db, sessionId: string): Promise<DiffResponse> {
  const plan = await planDiff(db, sessionId);
  let added = 0;
  let removed = 0;
  for (const f of plan.files) {
    added += f.added ?? 0;
    removed += f.removed ?? 0;
  }
  return {
    sessionId,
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
    now: Date.now(),
  };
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
function capped(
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
  const plan = await planDiff(db, sessionId);
  if (plan.state !== 'ready' && !uncommitted) return answer({ reason: plan.reason });
  const list = uncommitted ? plan.uncommitted : plan.files;
  const file = list.find((f) => f.path === path);
  const top = uncommitted ? plan.worktree : plan.top;
  if (!file || !top) return answer({ reason: 'not-in-diff' });
  if (file.binary) return answer({ state: 'ready', binary: true });
  const literal = (p: string) => `:(literal)${p}`;
  const paths = file.oldPath ? [literal(file.oldPath), literal(path)] : [literal(path)];
  const opts = ['diff', '-M', '--no-ext-diff', '--no-textconv', '--no-color'];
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
