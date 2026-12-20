// What the New session dialog needs of a project, and the one thing it changes on disk: a new git
// worktree. Folders, worktrees and recent first prompts are read; a worktree is made the way
// Claude Code 2.1's `claude --worktree <name>` makes one, so it sits beside those:
//
//   git worktree add --no-track -b worktree-<name> <checkout>/.claude/worktrees/<name> <base>
//
// <base> is the default branch on the origin remote (origin/HEAD, fetched first when the last
// fetch is older than a day, for at most 5 s, falling back to what is there), else the checkout's
// HEAD. Unlike Claude Code, an existing name is refused rather than reopened (the dialog offers
// the existing worktree instead), and a name with a slash is refused rather than flattened.
//
// git runs with argument lists, never through a shell, and a worktree is made only in the main
// checkout of a git repository on this machine: the one holding the folder given (its checkout,
// one of its worktrees or a folder in either), whether a project of its own or none holds it.
// Bare repositories, submodules, repositories in temporary folders and the home folder's own are
// refused, and git never looks above the home folder for one.
//
// The dialog's tickets are a project's work items as the board knows them, each issue once, with a
// title from its sessions when the tracker gave none (the fullest one known among them). The
// folders it offers before a path is typed, and the sessions it offers to resume, are only those
// whose folders are still there.
import { type Dirent, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import type {
  HostedBaseResponse,
  HostedFolderChoice,
  HostedFoldersResponse,
  HostedPlaceResponse,
  HostedRecentFoldersResponse,
  HostedResumableResponse,
  HostedStartFolder,
  HostedStartResponse,
  HostedStartWhere,
  HostedTicket,
  HostedTicketsResponse,
  HostedWorktree,
  HostedWorktreeResponse,
} from '../shared/types.ts';
import { listWorkItems } from './browse.ts';
import type { Db } from './db.ts';
import { keyPrefix, ticketKey } from './forge.ts';
import { HostedError } from './hosted.ts';
import { HOST } from './paths.ts';
import { locate, throwawayFolder } from './projects.ts';
import { toProjectRef } from './refs.ts';
import { runCommand } from './run.ts';
import * as t from './schema.ts';

/** Where Claude Code keeps the worktrees it makes, under a repository's main checkout. */
export const WORKTREES_DIR = join('.claude', 'worktrees');
/** The branch Claude Code gives a worktree it makes. */
export const worktreeBranch = (name: string) => `worktree-${name}`;

const NAME_MAX = 64;
/** A fetch of the default branch older than this is renewed before a worktree starts from it. */
const FETCH_STALE_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
const GIT_TIMEOUT_MS = 15_000;
/** Sessions looked at to tell where a project's sessions run. */
const RECENT_SESSIONS = 20;
const RECENT_PROMPTS = 3;
const FOLDERS_MAX = 50;
/** Recent folders offered before a path is typed. */
const RECENT_FOLDERS = 6;

// ----------------------------------------------------------------- git

interface Ran {
  code: number;
  out: string;
  err: string;
}

/** git's environment: nothing that points it elsewhere, nothing that asks on a terminal. */
function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('GIT_')) env[key] = value;
  }
  return {
    ...env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_PAGER: 'cat',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    LC_ALL: 'C',
  };
}

async function git(
  cwd: string,
  args: string[],
  timeoutMs = GIT_TIMEOUT_MS,
  extraEnv: Record<string, string> = {},
): Promise<Ran> {
  const r = await runCommand(['git', '-c', 'core.fsmonitor=false', '--no-pager', ...args], {
    cwd,
    env: { ...gitEnv(), ...extraEnv },
    timeoutMs,
  });
  if (r.failed) throw new Error(r.failed);
  return { code: r.code ?? -1, out: r.out.trim(), err: r.err.trim() };
}

const ok = async (cwd: string, args: string[], env: Record<string, string> = {}) => {
  const r = await git(cwd, args, GIT_TIMEOUT_MS, env);
  return r.code === 0 ? r.out : null;
};

const homeFolder = () => resolve(process.env.HOME || homedir());

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** A path with its links resolved (git prints worktrees that way), or as given when it is gone. */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** A git repository's main checkout: a .git folder (a linked worktree has a .git file). */
const mainCheckout = (path: string) => isDir(join(path, '.git'));

// ------------------------------------------------------------ worktrees

/** A linked worktree and the commit checked out in it (null when git did not say). */
interface Tree {
  tree: HostedWorktree;
  head: string | null;
}

/**
 * The checkout's linked worktrees, from `git worktree list --porcelain`: those whose folder is
 * still there (git keeps a locked one whose folder was removed, and calls the rest prunable).
 */
async function listTrees(checkout: string): Promise<Tree[]> {
  const out = await ok(checkout, ['worktree', 'list', '--porcelain']);
  if (out === null) return [];
  const claudeDir = real(join(checkout, WORKTREES_DIR));
  const main = real(checkout);
  const trees: Tree[] = [];
  for (const block of out.split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const path = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    if (!path || real(path) === main) continue;
    if (lines.some((l) => l === 'bare' || l.startsWith('prunable'))) continue;
    if (!isDir(path)) continue;
    const ref = lines.find((l) => l.startsWith('branch '))?.slice('branch '.length) ?? null;
    const head = lines.find((l) => l.startsWith('HEAD '))?.slice('HEAD '.length) ?? null;
    trees.push({
      tree: {
        path,
        name: basename(path),
        branch: ref ? ref.replace(/^refs\/heads\//, '') : null,
        claude: dirname(real(path)) === claudeDir,
      },
      head: head && /^[0-9a-f]{7,64}$/.test(head) ? head : null,
    });
  }
  return trees.sort((a, b) => a.tree.name.localeCompare(b.tree.name, undefined, { numeric: true }));
}

/** The checkout's linked worktrees whose folders are there, by name. */
export async function listWorktrees(checkout: string): Promise<HostedWorktree[]> {
  return (await listTrees(checkout)).map((x) => x.tree);
}

/** What a repository has of its branches, read without changing anything. */
export interface Refs {
  /** The branch its main checkout has checked out; null when detached or not known. */
  head: string | null;
  local: Set<string>;
  /** origin's branches, as fetched last. */
  remote: Set<string>;
  /** Branches checked out in a worktree (or the checkout): git would not check them out again. */
  checkedOut: Set<string>;
}

/** A repository's branches: its checkout's own, origin's as last fetched, those checked out. */
export async function repositoryRefs(checkout: string): Promise<Refs> {
  const refs = await ok(checkout, [
    'for-each-ref',
    '--format=%(refname)',
    'refs/heads',
    'refs/remotes/origin',
  ]);
  const local = new Set<string>();
  const remote = new Set<string>();
  for (const ref of (refs ?? '').split('\n')) {
    if (ref.startsWith('refs/heads/')) local.add(ref.slice('refs/heads/'.length));
    else if (ref.startsWith('refs/remotes/origin/')) {
      const name = ref.slice('refs/remotes/origin/'.length);
      if (name !== 'HEAD') remote.add(name);
    }
  }
  const list = (await ok(checkout, ['worktree', 'list', '--porcelain'])) ?? '';
  const checkedOut = new Set(
    list
      .split('\n')
      .filter((l) => l.startsWith('branch refs/heads/'))
      .map((l) => l.slice('branch refs/heads/'.length)),
  );
  const head = (await ok(checkout, ['symbolic-ref', '--short', '-q', 'HEAD'])) || null;
  return { head, local, remote, checkedOut };
}

/**
 * When each commit was made (committer time, in ms), read from git without changing anything:
 * `git log --no-walk` takes no lock and writes nothing.
 */
async function commitTimes(checkout: string, commits: string[]): Promise<Map<string, number>> {
  const times = new Map<string, number>();
  if (commits.length === 0) return times;
  const out = await ok(checkout, ['log', '--no-walk=unsorted', '--format=%H %ct', ...commits], {
    GIT_OPTIONAL_LOCKS: '0',
  });
  for (const line of out?.split('\n') ?? []) {
    const [sha, seconds] = line.split(' ');
    const at = Number(seconds);
    if (sha && Number.isFinite(at) && at > 0) times.set(sha, at * 1000);
  }
  return times;
}

/** The origin remote's default branch, as a ref name (origin/main); null when not known here. */
async function originDefault(checkout: string): Promise<string | null> {
  const head = await ok(checkout, [
    'symbolic-ref',
    '--quiet',
    '--short',
    'refs/remotes/origin/HEAD',
  ]);
  if (head) return head;
  for (const name of ['main', 'master']) {
    if (
      (await git(checkout, ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${name}`]))
        .code === 0
    ) {
      return `origin/${name}`;
    }
  }
  return null;
}

/** What a new worktree starts from by default: the origin's default branch, else HEAD. */
export async function defaultBase(checkout: string): Promise<string> {
  return (await originDefault(checkout)) ?? 'HEAD';
}

/** Why a worktree name cannot be used, or null. */
export function worktreeNameProblem(name: string): string | null {
  if (!name) return 'Give the worktree a name.';
  if (name.length > NAME_MAX) return `A worktree name has at most ${NAME_MAX} characters.`;
  if (name.includes('/') || name.includes('\\')) return 'A worktree name has no slashes.';
  if (name.startsWith('-')) return 'A worktree name does not start with a dash.';
  if (name.startsWith('.')) return 'A worktree name does not start with a dot.';
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    return 'A worktree name has only letters, digits, dots, underscores and dashes.';
  }
  if (name.endsWith('.lock') || name.includes('..')) return 'git cannot name a branch after this.';
  return null;
}

// --------------------------------------------------------- repositories

/** Why a session cannot start in a folder, or null: it is an absolute path to a folder that exists. */
export function folderProblem(path: string): string | null {
  if (!isAbsolute(path)) return 'Type an absolute path, or one starting with ~/.';
  try {
    if (!statSync(path).isDirectory()) return `${path} is a file, not a folder.`;
  } catch {
    return `No such folder: ${path}`;
  }
  return null;
}

/** A git repository holding a folder: its main checkout, and the linked worktree the folder is in. */
export interface Repository {
  checkout: string;
  worktree: string | null;
}

/**
 * The git repository holding an existing folder (links followed), or why no worktree is made for
 * it: a bare repository, a git folder, a submodule, a repository whose git folder is elsewhere, in a
 * temporary folder, or the home folder's own. Both null without git. git does not climb into the
 * home folder looking for one (a dotfiles repository there would hold every folder).
 */
export async function repositoryOf(
  folder: string,
): Promise<{ repository: Repository | null; problem: string | null }> {
  const path = real(folder);
  const home = homeFolder();
  const env = { GIT_CEILING_DIRECTORIES: home };
  const none = (problem: string | null = null) => ({ repository: null, problem });
  const kind = await git(
    path,
    ['rev-parse', '--is-bare-repository', '--is-inside-git-dir'],
    GIT_TIMEOUT_MS,
    env,
  );
  if (kind.code !== 0) return none();
  const [bare, inGitDir] = kind.out.split('\n');
  if (bare === 'true') {
    return none(`${path} is a bare repository: it has no checkout to make a worktree from.`);
  }
  if (inGitDir === 'true') return none(`${path} is inside a repository's git folder.`);
  const superproject = await ok(path, ['rev-parse', '--show-superproject-working-tree'], env);
  if (superproject) {
    return none(
      `${path} is in a submodule of ${superproject}: worktrees are made in a repository's own checkout.`,
    );
  }
  const top = await ok(path, ['rev-parse', '--show-toplevel'], env);
  const common = await ok(path, ['rev-parse', '--git-common-dir'], env);
  if (!top || !common) return none();
  const commonDir = real(resolve(path, common));
  const checkout = dirname(commonDir);
  if (basename(commonDir) !== '.git' || !mainCheckout(checkout)) {
    return none(`${path} keeps its git folder elsewhere: worktrees are made beside a .git folder.`);
  }
  if (throwawayFolder(checkout)) {
    return none(`${checkout} is in a temporary folder: worktrees are not made there.`);
  }
  if (checkout === home || home.startsWith(`${checkout}/`)) {
    return none('The home folder’s own repository gets no worktrees.');
  }
  const tree = real(top);
  return { repository: { checkout, worktree: tree === checkout ? null : tree }, problem: null };
}

/** The main checkout a worktree is made in for the folder given, or the reason there is none. */
async function worktreeCheckout(folder: string): Promise<string> {
  const typed = homeRelative(folder.trim());
  const problem = folderProblem(typed);
  if (problem) throw new HostedError(problem);
  const path = resolve(typed);
  const found = await repositoryOf(path);
  if (!found.repository) {
    throw new HostedError(found.problem ?? `${path} is not in a git repository.`);
  }
  return found.repository.checkout;
}

/** The commit a base names in a checkout, or null (a name that reads as an option names none). */
async function baseCommit(checkout: string, base: string): Promise<string | null> {
  if (!base || base.startsWith('-')) return null;
  return ok(checkout, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${base}^{commit}`]);
}

/** Whether a base names a commit in the repository holding a folder, as a new worktree would read it. */
export async function checkBase(folder: string, base: string): Promise<HostedBaseResponse> {
  const checkout = await worktreeCheckout(folder);
  const typed = base.trim();
  if (!typed)
    return { base: typed, commit: null, problem: 'Give a branch or commit to start from.' };
  const commit = await baseCommit(checkout, typed);
  return {
    base: typed,
    commit,
    problem: commit ? null : `Not a branch or commit here: ${typed}`,
  };
}

/** Fetches the origin's default branch when the last fetch is more than a day old (5 s at most). */
async function freshen(checkout: string, remoteRef: string): Promise<void> {
  const branch = remoteRef.replace(/^origin\//, '');
  let fetched = 0;
  try {
    fetched = statSync(join(checkout, '.git', 'FETCH_HEAD')).mtimeMs;
  } catch {
    fetched = 0;
  }
  if (Date.now() - fetched < FETCH_STALE_MS) return;
  // A failed or slow fetch leaves the remote branch as it was: the worktree starts from that.
  await git(checkout, ['fetch', '--quiet', '--no-tags', 'origin', '--', branch], FETCH_TIMEOUT_MS);
}

/**
 * Makes a worktree as `claude --worktree <name>` would, in the main checkout of the repository
 * holding the folder given; never touches an existing one. A project named must exist.
 */
export async function createWorktree(
  db: Db,
  input: {
    project?: string | null;
    folder: string;
    name: string;
    base?: string | null;
    branch?: string | null;
  },
): Promise<HostedWorktreeResponse> {
  if (input.branch?.trim()) return worktreeOnBranch(db, { ...input, branch: input.branch.trim() });
  if (
    input.project &&
    !db.select().from(t.projects).where(eq(t.projects.id, input.project)).get()
  ) {
    throw new HostedError('No such project.', 404);
  }
  const checkout = await worktreeCheckout(input.folder);
  const name = input.name.trim();
  const problem = worktreeNameProblem(name);
  if (problem) throw new HostedError(problem);
  const branch = worktreeBranch(name);
  if ((await git(checkout, ['check-ref-format', '--branch', branch])).code !== 0) {
    throw new HostedError('git cannot name a branch after this.');
  }
  // As Claude Code: a link at .claude or .claude/worktrees could lead the worktree elsewhere.
  for (const part of ['.claude', WORKTREES_DIR]) {
    const at = join(checkout, part);
    if (exists(at) && lstatSync(at).isSymbolicLink()) {
      throw new HostedError(`${at} is a symbolic link: worktrees are not made through it.`);
    }
  }
  const path = join(checkout, WORKTREES_DIR, name);
  if (exists(path)) {
    throw new HostedError(
      `A worktree named ${name} already exists (${path}): choose it under Worktree, or give another name.`,
      409,
    );
  }
  if (
    (await git(checkout, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])).code === 0
  ) {
    throw new HostedError(
      `The branch ${branch} already exists: give the worktree another name.`,
      409,
    );
  }

  const base = input.base?.trim() || (await defaultBase(checkout));
  if (base.startsWith('-')) throw new HostedError(`Not a branch or commit: ${base}`);
  const remoteDefault = await originDefault(checkout);
  if (remoteDefault && base === remoteDefault) await freshen(checkout, remoteDefault);
  const head = await baseCommit(checkout, base);
  if (!head) throw new HostedError(`Not a branch or commit here: ${base}`);

  const made = await git(checkout, [
    'worktree',
    'add',
    '--no-track',
    '-b',
    branch,
    '--',
    path,
    head,
  ]);
  if (made.code !== 0) {
    throw new HostedError(
      `git could not make the worktree: ${made.err.split('\n').at(-1) ?? ''}`,
      409,
    );
  }
  return { worktree: { path, name, branch, claude: true }, head };
}

/**
 * A new worktree on a branch the repository has already (the one a removed worktree had): its
 * own branch checked out, or origin's taken as a new local branch tracking it. Refused when the
 * branch is checked out elsewhere (git would refuse too) or the folder is there.
 */
async function worktreeOnBranch(
  db: Db,
  input: { project?: string | null; folder: string; name: string; branch: string },
): Promise<HostedWorktreeResponse> {
  if (
    input.project &&
    !db.select().from(t.projects).where(eq(t.projects.id, input.project)).get()
  ) {
    throw new HostedError('No such project.', 404);
  }
  const checkout = await worktreeCheckout(input.folder);
  const name = input.name.trim();
  const problem = worktreeNameProblem(name);
  if (problem) throw new HostedError(problem);
  const branch = input.branch;
  if (
    branch.startsWith('-') ||
    (await git(checkout, ['check-ref-format', '--branch', branch])).code !== 0
  ) {
    throw new HostedError(`Not a branch name: ${branch}`);
  }
  for (const part of ['.claude', WORKTREES_DIR]) {
    const at = join(checkout, part);
    if (exists(at) && lstatSync(at).isSymbolicLink()) {
      throw new HostedError(`${at} is a symbolic link: worktrees are not made through it.`);
    }
  }
  const path = join(checkout, WORKTREES_DIR, name);
  if (exists(path)) {
    throw new HostedError(`A folder is at ${path} already: give the worktree another name.`, 409);
  }
  const refs = await repositoryRefs(checkout);
  if (refs.checkedOut.has(branch)) {
    throw new HostedError(`The branch ${branch} is checked out in another worktree already.`, 409);
  }
  const args = refs.local.has(branch)
    ? ['worktree', 'add', '--', path, branch]
    : refs.remote.has(branch)
      ? ['worktree', 'add', '--track', '-b', branch, '--', path, `origin/${branch}`]
      : null;
  if (!args) throw new HostedError(`No branch ${branch} here or on origin.`, 404);
  const made = await git(checkout, args);
  if (made.code !== 0) {
    throw new HostedError(
      `git could not make the worktree: ${made.err.split('\n').at(-1) ?? ''}`,
      409,
    );
  }
  const head = (await ok(path, ['rev-parse', 'HEAD'])) ?? '';
  return { worktree: { path, name, branch, claude: true }, head };
}

// ----------------------------------------------------------- start info

/** Where the project's latest sessions ran: mostly in worktrees, or in its folder. */
function usualWhere(db: Db, projectId: string): HostedStartWhere {
  const rows = db
    .select({ cwd: t.sessions.cwd })
    .from(t.sessions)
    .where(
      and(
        eq(t.sessions.projectId, projectId),
        eq(t.sessions.host, HOST),
        isNotNull(t.sessions.cwd),
      ),
    )
    .orderBy(desc(t.sessions.updatedAt))
    .limit(RECENT_SESSIONS)
    .all();
  let inWorktree = 0;
  for (const { cwd } of rows) {
    if (cwd && locate(cwd).worktreeRoot) inWorktree++;
  }
  return inWorktree * 2 > rows.length ? 'new-worktree' : 'folder';
}

/** The first prompts of the project's latest sessions, newest first, each once. */
function recentPrompts(db: Db, projectId: string): string[] {
  const rows = db.sqlite
    .query(
      `SELECT a.first_prompt AS prompt FROM activity a JOIN sessions s ON s.id = a.session_id
       WHERE s.project_id = ? AND a.first_prompt IS NOT NULL
       ORDER BY a.first_prompt_at DESC LIMIT 40`,
    )
    .all(projectId) as { prompt: string }[];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const { prompt } of rows) {
    const text = prompt.trim();
    // Slash commands and what Claude Code itself puts first are not prompts to start on.
    if (!text || text.startsWith('/') || text.startsWith('<')) continue;
    const key = text.replace(/\s+/g, ' ').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length === RECENT_PROMPTS) break;
  }
  return out;
}

/**
 * When sessions last worked in each folder, as the Sessions list tells it (src/core/hosted-rows.ts):
 * a Claude session's transcript's last entry, or its board update while it runs or before its
 * transcript is read; a Vitrine terminal's own start, prompt, and end when it exited (not the
 * daemon putting it to sleep). Never when a record was made: a herdr import makes them all at once.
 */
function sessionUse(db: Db): { cwd: string; at: number }[] {
  return db.sqlite
    .query(
      `SELECT s.cwd AS cwd,
              MAX(MAX(COALESCE(a.ended_at, 0),
                      CASE WHEN a.ended_at IS NULL OR s.status <> 'ended'
                           THEN COALESCE(s.updated_at, s.started_at, 0) ELSE 0 END)) AS at
         FROM sessions s LEFT JOIN activity a ON a.session_id = s.id
        WHERE s.host = ? AND s.cwd IS NOT NULL
        GROUP BY s.cwd
       UNION ALL
       SELECT h.cwd AS cwd,
              MAX(MAX(COALESCE(a.ended_at, 0), COALESCE(h.started_at, 0),
                      COALESCE(h.prompted_at, 0),
                      CASE WHEN h.state = 'exited' THEN COALESCE(h.exited_at, 0) ELSE 0 END)) AS at
         FROM hosted_sessions h LEFT JOIN activity a ON a.session_id = h.claude_session_id
        GROUP BY h.cwd`,
    )
    .all(HOST) as { cwd: string; at: number }[];
}

/**
 * When each worktree was last used: the latest work of the sessions in it (or in a folder in it);
 * for one no session is known in, its HEAD commit's time; null when neither is known.
 */
async function withUse(db: Db, checkout: string, trees: Tree[]): Promise<HostedWorktree[]> {
  if (trees.length === 0) return [];
  const rows = sessionUse(db).filter((r) => r.at > 0);
  const used = trees.map(({ tree }) => {
    let usedAt: number | null = null;
    for (const { cwd, at } of rows) {
      if (!(cwd === tree.path || cwd.startsWith(`${tree.path}/`))) continue;
      if (usedAt === null || at > usedAt) usedAt = at;
    }
    return usedAt;
  });
  const unknown = trees.filter((x, i) => used[i] === null && x.head).map((x) => x.head as string);
  const committed = await commitTimes(checkout, [...new Set(unknown)]);
  return trees.map(({ tree, head }, i) => ({
    ...tree,
    usedAt: used[i] ?? (head ? (committed.get(head) ?? null) : null),
  }));
}

/** A repository's main checkout as the dialog offers it: its base and its worktrees. */
async function repositoryFolder(db: Db, checkout: string): Promise<HostedStartFolder> {
  return {
    path: checkout,
    git: true,
    base: await defaultBase(checkout),
    worktrees: await withUse(db, checkout, await listTrees(checkout)),
  };
}

/** What the dialog offers for a project; null when there is no such project. */
export async function startInfo(db: Db, projectId: string): Promise<HostedStartResponse | null> {
  const project = db.select().from(t.projects).where(eq(t.projects.id, projectId)).get();
  if (!project) return null;
  const roots = db
    .select()
    .from(t.projectRoots)
    .where(and(eq(t.projectRoots.projectId, projectId), eq(t.projectRoots.host, HOST)))
    .all()
    .filter((r) => !r.worktree && isDir(r.path))
    .sort((a, b) => a.path.localeCompare(b.path));
  const folders: HostedStartFolder[] = await Promise.all(
    roots.map(async ({ path }) =>
      mainCheckout(path)
        ? repositoryFolder(db, path)
        : { path, git: false, base: null, worktrees: [] },
    ),
  );
  return {
    project: toProjectRef(project),
    folders,
    where: folders.some((f) => f.git) ? usualWhere(db, projectId) : 'folder',
    recentPrompts: recentPrompts(db, projectId),
  };
}

// --------------------------------------------------------------- folders

/** ~ and ~/x in the home folder, as a shell reads them: what follows is kept as typed (~/ and ~/x/.). */
export function homeRelative(path: string): string {
  const home = homeFolder().replace(/\/+$/, '');
  if (path === '~') return home;
  return path.startsWith('~/') ? `${home}/${path.slice(2)}` : path;
}

/**
 * The folders a typed path may go on to: the folders in it when it ends in /, else those beside
 * it whose names start with its last part. Directories only (with `files`, files too, marked, for
 * the chat's @); hidden ones only when the part typed starts with a dot. Never reads a file.
 */
export function listFolders(typed: string, { files = false } = {}): HostedFoldersResponse {
  const path = homeRelative(typed.trim());
  if (!isAbsolute(path)) throw new HostedError('Type an absolute path, or one starting with ~/.');
  // The last part as typed: ~/Work/. goes on to Work's hidden folders, not to Work beside it.
  const inside = path.endsWith('/');
  const folder = resolve(inside ? path : dirname(path));
  const prefix = inside ? '' : basename(path).toLowerCase();
  if (!isDir(folder)) return { folder: null, folders: [] };
  let entries: Dirent[];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return { folder, folders: [] };
  }
  const folders: HostedFolderChoice[] = [];
  for (const entry of entries) {
    const name = entry.name;
    if (name.startsWith('.') && !prefix.startsWith('.')) continue;
    if (!name.toLowerCase().startsWith(prefix)) continue;
    const full = join(folder, name);
    if (!(entry.isDirectory() || (entry.isSymbolicLink() && isDir(full)))) {
      if (files && (entry.isFile() || entry.isSymbolicLink())) {
        folders.push({ path: full, name, git: false, file: true });
      }
      continue;
    }
    folders.push({ path: full, name, git: exists(join(full, '.git')) });
  }
  folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { folder, folders: folders.slice(0, FOLDERS_MAX) };
}

/** A folder in a worktree a subagent left behind (agent-a5007411aae5fb55b): its sessions are the subagents' own. */
export const AGENT_FOLDER = /\/\.claude\/worktrees\/agent-[0-9a-f]{6,}(?:\/|$)/i;

/** A folder a session may start or resume in: still there, not temporary, not a subagent's worktree. */
export const usableFolder = (path: string) =>
  isAbsolute(path) && !throwawayFolder(path) && !AGENT_FOLDER.test(path) && isDir(path);

/**
 * The folders sessions last ran in on this machine (Vitrine's terminals, the board's sessions) and
 * the projects' own folders, the most recent first, each once: only those still there (a removed
 * worktree's folder is not offered), none temporary or a subagent's worktree.
 */
export function recentFolders(db: Db, limit = RECENT_FOLDERS): HostedRecentFoldersResponse {
  const rows = db.sqlite
    .query(
      `SELECT cwd AS path, MAX(COALESCE(last_attached_at, updated_at)) AS at
         FROM hosted_sessions GROUP BY cwd
       UNION ALL
       SELECT cwd AS path, MAX(COALESCE(updated_at, started_at, 0)) AS at
         FROM sessions WHERE host = ? AND cwd IS NOT NULL GROUP BY cwd
       UNION ALL
       SELECT path, 0 AS at FROM project_roots WHERE host = ? AND worktree = 0`,
    )
    .all(HOST, HOST) as { path: string; at: number | null }[];
  const latest = new Map<string, number>();
  for (const { path, at } of rows) {
    const clean = path.replace(/(.)\/+$/, '$1');
    latest.set(clean, Math.max(latest.get(clean) ?? 0, at ?? 0));
  }
  const folders: HostedFolderChoice[] = [];
  for (const [path] of [...latest].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    if (!usableFolder(path)) continue;
    folders.push({ path, name: basename(path) || path, git: exists(join(path, '.git')) });
    if (folders.length === limit) break;
  }
  return { folders };
}

/**
 * The board's ended sessions that can be resumed on this machine: not archived, with a prompt a
 * person typed (a transcript not read counts as none), in a folder that is still there and is no
 * temporary one or subagent's worktree.
 */
export function resumableSessions(db: Db): HostedResumableResponse {
  const rows = db.sqlite
    .query(
      `SELECT s.id AS id, s.cwd AS cwd FROM sessions s JOIN activity a ON a.session_id = s.id
        WHERE s.status = 'ended' AND s.archived = 0 AND s.cwd IS NOT NULL
          AND (s.host IS NULL OR s.host = ?) AND a.prompts > 0`,
    )
    .all(HOST) as { id: string; cwd: string }[];
  const usable = new Map<string, boolean>();
  const ids: string[] = [];
  for (const { id, cwd } of rows) {
    let fine = usable.get(cwd);
    if (fine === undefined) {
      fine = usableFolder(cwd);
      usable.set(cwd, fine);
    }
    if (fine) ids.push(id);
  }
  return { ids };
}

// ---------------------------------------------------------------- places

/**
 * A folder typed for a new session, as the dialog shows it: why no session starts there, else the
 * git repository holding it (its checkout, worktrees and base) or why that gets no worktrees.
 */
export async function placeInfo(db: Db, typed: string): Promise<HostedPlaceResponse> {
  const expanded = homeRelative(typed.trim());
  const nothing = { repository: null, repositoryProblem: null, worktree: null };
  if (!expanded) return { path: null, problem: 'Type a folder.', ...nothing };
  const problem = folderProblem(expanded);
  if (problem)
    return { path: isAbsolute(expanded) ? resolve(expanded) : null, problem, ...nothing };
  const path = resolve(expanded);
  const found = await repositoryOf(path);
  if (!found.repository)
    return { path, problem: null, ...nothing, repositoryProblem: found.problem };
  return {
    path,
    problem: null,
    repository: await repositoryFolder(db, found.repository.checkout),
    repositoryProblem: null,
    worktree: found.repository.worktree,
  };
}

// --------------------------------------------------------------- tickets

/** Claude Code cuts the titles it makes up for sessions at this length (web/src/lib/names.ts). */
const CLAUDE_TITLE_CUT = 73;
/** herdr cuts its pane titles, which sessions brought over from it keep, at this length. */
const HERDR_TITLE_CUT = 50;
const ELLIPSIS = '…';

/** A title cut at a tool's fixed length in the middle of a word ends with an ellipsis (as the web's markCut). */
const markCut = (name: string, cut: number): string =>
  name.length === cut && /[\p{L}\p{N}]$/u.test(name) ? `${name}${ELLIPSIS}` : name;

/** Where a ticket key stands in a text as a word of its own (any case), or -1: PRJ-15010 is not PRJ-1501. */
function keyAt(text: string, key: string): number {
  const lower = text.toLowerCase();
  const wanted = key.toLowerCase();
  if (!wanted) return -1;
  for (let at = lower.indexOf(wanted); at >= 0; at = lower.indexOf(wanted, at + 1)) {
    const before = text[at - 1];
    const after = text[at + wanted.length];
    if (!(before && /[A-Za-z0-9]/.test(before)) && !(after && /[A-Za-z0-9]/.test(after))) return at;
  }
  return -1;
}

/** What follows a key that is no title of its own: "and PRJ-1289 ticket summaries", ", PRJ-9 too". */
const FRAGMENT = /^(?:(?:and|or|plus|with|vs\.?)(?:\s|$)|[,/&+]|[A-Z][A-Z0-9]{0,15}-\d|#\d)/i;

/**
 * A ticket's title from a session's: all that follows its key (sessions are often titled "PRJ-1215
 * [Sales] Invoice Settings > Send a Reminder", the subject after " > " included). The whole title
 * when it names the key further on, or when what follows the key is no title of its own ("PRJ-828
 * and PRJ-1289 ticket summaries"). Null when it does not name the key, or nothing else.
 */
export function titleFromSession(key: string, name: string): string | null {
  const text = name.trim().replace(/\s+/g, ' ');
  const own = key.trim();
  const at = keyAt(text, own);
  if (at < 0) return null;
  if (at > 0) return text;
  const rest = text
    .slice(own.length)
    .replace(/^[\s:–—-]+/, '')
    .trim();
  if (!rest || rest === ELLIPSIS) return null;
  return FRAGMENT.test(rest) ? text : rest;
}

/** A linked session's titles, the one the Sessions list shows first (web/src/lib/hosted.ts). */
function sessionTitles(r: {
  claude: string | null;
  own: string | null;
  origin: string | null;
  cwd: string | null;
}): string[] {
  const claude = r.claude?.trim() || null;
  const own = r.own?.trim() || null;
  const fromClaude = claude ? markCut(claude, CLAUDE_TITLE_CUT) : null;
  // A title Vitrine gave by default is its folder's name: no title.
  const given = own && own !== (r.cwd ? basename(r.cwd) : null) ? own : null;
  const fromOwn = given && r.origin === 'herdr' ? markCut(given, HERDR_TITLE_CUT) : given;
  // herdr's cut title gives way to Claude's when it is only the start of it.
  const herdrStart =
    !!given &&
    r.origin === 'herdr' &&
    !!claude &&
    claude.length > given.length &&
    claude.startsWith(given);
  const order = given && !herdrStart ? [fromOwn, fromClaude] : [fromClaude, fromOwn];
  return [...new Set(order.filter((x): x is string => !!x))];
}

/**
 * The title a ticket takes from its linked sessions' (latest first, each with its titles in the
 * order the Sessions list prefers them): the fullest one known, the latest of equals; one that is a
 * known cut (herdr's, Claude Code's) ends in an ellipsis. Null when none names the ticket.
 */
export function ticketTitleFrom(
  keys: readonly string[],
  sessions: readonly string[][],
): string | null {
  const bare = (title: string) =>
    title.endsWith(ELLIPSIS) ? title.slice(0, -ELLIPSIS.length) : title;
  let fullest: string | null = null;
  for (const name of sessions.flat()) {
    const title = keys.map((key) => titleFromSession(key, name)).find((x) => x !== null) ?? null;
    if (title && (!fullest || bare(title).length > bare(fullest).length)) fullest = title;
  }
  return fullest;
}

/**
 * The project's tickets for the dialog, most recently active first: each issue once, in its key
 * form (WEB-1614, not #1614 too, which it keeps as an alias), and a title from its linked sessions
 * when the tracker gave none (see ticketTitleFrom). Null when there is no such project.
 */
export function startTickets(db: Db, projectId: string): HostedTicketsResponse | null {
  const project = db.select().from(t.projects).where(eq(t.projects.id, projectId)).get();
  if (!project) return null;
  const items = listWorkItems(db, { projectId });

  // Which issue an item is: its repository and number, or a key of the project's prefix.
  const issueOf = (item: (typeof items)[number]): string | null => {
    if ((item.tracker === 'github' || item.tracker === 'gitlab') && item.scope && item.number) {
      return `${item.host ?? ''}|${item.scope}#${item.number}`;
    }
    const key = ticketKey(item.key);
    if (
      key &&
      project.issueKeyPrefix &&
      project.repoPath &&
      keyPrefix(key) === project.issueKeyPrefix
    ) {
      return `${project.forgeHost ?? ''}|${project.repoPath}#${Number(key.slice(key.lastIndexOf('-') + 1))}`;
    }
    return null;
  };
  const tickets: HostedTicket[] = [];
  const byIssue = new Map<string, HostedTicket>();
  for (const item of items) {
    const ticket: HostedTicket = {
      id: item.id,
      key: item.key,
      title: item.title?.trim() || null,
      titleFrom: item.title?.trim() ? 'tracker' : null,
      state: item.state,
      stateCategory: item.stateCategory,
      lastActiveAt: item.lastActiveAt,
      aliases: [],
      url: item.url ?? null,
    };
    const issue = issueOf(item);
    const same = issue ? byIssue.get(issue) : undefined;
    if (!same) {
      tickets.push(ticket);
      if (issue) byIssue.set(issue, ticket);
      continue;
    }
    // The same issue twice: one entry, in the key form, with what either knows; the other key
    // kept, as a work item's page may name it.
    if (ticketKey(ticket.key) && !ticketKey(same.key)) {
      same.aliases = [...(same.aliases ?? []), same.key];
      same.id = ticket.id;
      same.key = ticket.key;
    } else if (ticket.key.toUpperCase() !== same.key.toUpperCase()) {
      same.aliases = [...(same.aliases ?? []), ticket.key];
    }
    same.title ??= ticket.title;
    same.titleFrom ??= ticket.titleFrom;
    same.url ??= ticket.url;
    if (same.stateCategory === null) {
      same.state = ticket.state;
      same.stateCategory = ticket.stateCategory;
    }
    if ((ticket.lastActiveAt ?? 0) > (same.lastActiveAt ?? 0))
      same.lastActiveAt = ticket.lastActiveAt;
  }

  // Untitled ones: from the titles of the sessions (and Vitrine terminals) linked to them.
  const untitled = new Map(tickets.filter((x) => !x.title).map((x) => [x.id, x]));
  const keyOf = new Map(items.map((i) => [i.id, i]));
  if (untitled.size > 0) {
    const rows = db.sqlite
      .query(
        `SELECT l.work_item_id AS item, s.name AS claude, h.title AS own, h.origin AS origin,
                h.cwd AS cwd, COALESCE(s.updated_at, s.started_at, h.updated_at, 0) AS at
           FROM session_work_items l
           LEFT JOIN sessions s ON s.id = l.session_id
           LEFT JOIN hosted_sessions h ON h.claude_session_id = l.session_id
          WHERE s.name IS NOT NULL OR h.title IS NOT NULL
          ORDER BY at DESC`,
      )
      .all() as {
      item: string;
      claude: string | null;
      own: string | null;
      origin: string | null;
      cwd: string | null;
    }[];
    // An item merged into another's entry names it by either key.
    const entryOf = new Map<string, HostedTicket>();
    for (const item of items) {
      const issue = issueOf(item);
      const entry = (issue && byIssue.get(issue)) || untitled.get(item.id);
      if (entry) entryOf.set(item.id, entry);
    }
    const linked = new Map<HostedTicket, { keys: Set<string>; sessions: string[][] }>();
    for (const row of rows) {
      const entry = entryOf.get(row.item);
      if (!entry || !untitled.has(entry.id)) continue;
      const found = linked.get(entry) ?? { keys: new Set([entry.key]), sessions: [] };
      found.keys.add(keyOf.get(row.item)?.key ?? entry.key);
      found.sessions.push(sessionTitles(row));
      linked.set(entry, found);
    }
    for (const [entry, found] of linked) {
      const title = ticketTitleFrom([...found.keys], found.sessions);
      if (title) {
        entry.title = title;
        entry.titleFrom = 'session';
      }
    }
  }
  return { tickets };
}
