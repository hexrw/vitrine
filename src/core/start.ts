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
// title from its latest session when the tracker gave none.
import { type Dirent, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import type {
  HostedBaseResponse,
  HostedFolderChoice,
  HostedFoldersResponse,
  HostedPlaceResponse,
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
const RECENT_PROMPTS = 4;
const FOLDERS_MAX = 50;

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
  const proc = Bun.spawn(['git', '-c', 'core.fsmonitor=false', '--no-pager', ...args], {
    cwd,
    env: { ...gitEnv(), ...extraEnv },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const timer = setTimeout(() => proc.kill(), timeoutMs);
  try {
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { code, out: out.trim(), err: err.trim() };
  } finally {
    clearTimeout(timer);
  }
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

/** The checkout's linked worktrees, from `git worktree list --porcelain`. */
export async function listWorktrees(checkout: string): Promise<HostedWorktree[]> {
  const out = await ok(checkout, ['worktree', 'list', '--porcelain']);
  if (out === null) return [];
  const claudeDir = real(join(checkout, WORKTREES_DIR));
  const main = real(checkout);
  const trees: HostedWorktree[] = [];
  for (const block of out.split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const path = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    if (!path || real(path) === main) continue;
    if (lines.some((l) => l === 'bare' || l.startsWith('prunable'))) continue;
    const ref = lines.find((l) => l.startsWith('branch '))?.slice('branch '.length) ?? null;
    trees.push({
      path,
      name: basename(path),
      branch: ref ? ref.replace(/^refs\/heads\//, '') : null,
      claude: dirname(real(path)) === claudeDir,
    });
  }
  return trees.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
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
  input: { project?: string | null; folder: string; name: string; base?: string | null },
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

/** When sessions last ran in each worktree (in it or a folder in it); null where none is known. */
function withUse(db: Db, trees: HostedWorktree[]): HostedWorktree[] {
  if (trees.length === 0) return trees;
  const rows = db.sqlite
    .query(
      `SELECT cwd, MAX(COALESCE(updated_at, started_at, 0)) AS at FROM sessions
         WHERE host = ? AND cwd IS NOT NULL GROUP BY cwd
       UNION ALL
       SELECT cwd, MAX(COALESCE(started_at, created_at)) AS at FROM hosted_sessions GROUP BY cwd`,
    )
    .all(HOST) as { cwd: string; at: number | null }[];
  return trees.map((tree) => {
    let usedAt: number | null = null;
    for (const { cwd, at } of rows) {
      if (!at || !(cwd === tree.path || cwd.startsWith(`${tree.path}/`))) continue;
      if (usedAt === null || at > usedAt) usedAt = at;
    }
    return { ...tree, usedAt };
  });
}

/** A repository's main checkout as the dialog offers it: its base and its worktrees. */
async function repositoryFolder(db: Db, checkout: string): Promise<HostedStartFolder> {
  return {
    path: checkout,
    git: true,
    base: await defaultBase(checkout),
    worktrees: withUse(db, await listWorktrees(checkout)),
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
 * it whose names start with its last part. Directories only; hidden ones only when the part typed
 * starts with a dot. Never reads a file.
 */
export function listFolders(typed: string): HostedFoldersResponse {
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
    if (!(entry.isDirectory() || (entry.isSymbolicLink() && isDir(full)))) continue;
    folders.push({ path: full, name, git: exists(join(full, '.git')) });
  }
  folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { folder, folders: folders.slice(0, FOLDERS_MAX) };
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

/**
 * A ticket's title from a session's: what follows the key (not another key it starts: PRJ-15010 is
 * not PRJ-1501), up to " > " (the owner titles sessions "PRJ-1215 [Sales] Invoice Settings > step").
 */
export function titleFromSession(key: string, name: string): string | null {
  const text = name.trim();
  if (!text.toUpperCase().startsWith(key.toUpperCase())) return null;
  const rest = text.slice(key.length);
  if (/^[A-Za-z0-9]/.test(rest)) return null;
  const title =
    rest
      .replace(/^[\s:–—-]+/, '')
      .split(' > ')[0]
      ?.trim() ?? '';
  return title || null;
}

/**
 * The project's tickets for the dialog, most recently active first: each issue once, in its key
 * form (PRJ-1614, not #1614 too), and a title from the latest session named after it when the
 * tracker gave none. Null when there is no such project.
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
    };
    const issue = issueOf(item);
    const same = issue ? byIssue.get(issue) : undefined;
    if (!same) {
      tickets.push(ticket);
      if (issue) byIssue.set(issue, ticket);
      continue;
    }
    // The same issue twice: one entry, in the key form, with what either knows.
    if (ticketKey(ticket.key) && !ticketKey(same.key)) {
      same.id = ticket.id;
      same.key = ticket.key;
    }
    same.title ??= ticket.title;
    same.titleFrom ??= ticket.titleFrom;
    if (same.stateCategory === null) {
      same.state = ticket.state;
      same.stateCategory = ticket.stateCategory;
    }
    if ((ticket.lastActiveAt ?? 0) > (same.lastActiveAt ?? 0))
      same.lastActiveAt = ticket.lastActiveAt;
  }

  // Untitled ones: the latest session (or Vitrine terminal) titled after the key.
  const untitled = new Map(tickets.filter((x) => !x.title).map((x) => [x.id, x]));
  const keyOf = new Map(items.map((i) => [i.id, i]));
  if (untitled.size > 0) {
    const rows = db.sqlite
      .query(
        `SELECT l.work_item_id AS item, s.name AS name, COALESCE(s.updated_at, s.started_at, 0) AS at
           FROM session_work_items l JOIN sessions s ON s.id = l.session_id
           WHERE s.name IS NOT NULL
         UNION ALL
         SELECT l.work_item_id AS item, h.title AS name, h.updated_at AS at
           FROM session_work_items l JOIN hosted_sessions h ON h.claude_session_id = l.session_id
           WHERE h.title IS NOT NULL
         ORDER BY at DESC`,
      )
      .all() as { item: string; name: string; at: number }[];
    // An item merged into another's entry names it by either key.
    const entryOf = new Map<string, HostedTicket>();
    for (const item of items) {
      const issue = issueOf(item);
      const entry = (issue && byIssue.get(issue)) || untitled.get(item.id);
      if (entry) entryOf.set(item.id, entry);
    }
    for (const { item, name } of rows) {
      const entry = entryOf.get(item);
      if (!entry || entry.title || !untitled.has(entry.id)) continue;
      const own = keyOf.get(item)?.key ?? entry.key;
      const title = titleFromSession(own, name) ?? titleFromSession(entry.key, name);
      if (title) {
        entry.title = title;
        entry.titleFrom = 'session';
      }
    }
  }
  return { tickets };
}
