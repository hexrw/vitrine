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
// checkout of a known project's repository on this machine.
import { type Dirent, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import type {
  HostedFolderChoice,
  HostedFoldersResponse,
  HostedStartFolder,
  HostedStartResponse,
  HostedStartWhere,
  HostedWorktree,
  HostedWorktreeResponse,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import { HostedError } from './hosted.ts';
import { HOST } from './paths.ts';
import { locate } from './projects.ts';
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

async function git(cwd: string, args: string[], timeoutMs = GIT_TIMEOUT_MS): Promise<Ran> {
  const proc = Bun.spawn(['git', '-c', 'core.fsmonitor=false', '--no-pager', ...args], {
    cwd,
    env: gitEnv(),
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

const ok = async (cwd: string, args: string[]) => {
  const r = await git(cwd, args);
  return r.code === 0 ? r.out : null;
};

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

/** A project's root on this machine that is a main checkout, or the reason it is not. */
function projectCheckout(db: Db, projectId: string, folder: string): string {
  const project = db.select().from(t.projects).where(eq(t.projects.id, projectId)).get();
  if (!project) throw new HostedError('No such project.', 404);
  const path = resolve(folder);
  const root = db
    .select()
    .from(t.projectRoots)
    .where(
      and(
        eq(t.projectRoots.projectId, projectId),
        eq(t.projectRoots.host, HOST),
        eq(t.projectRoots.path, path),
      ),
    )
    .get();
  if (!root || root.worktree) {
    throw new HostedError(`${path} is not a folder of the project ${project.name}.`);
  }
  if (!isDir(path)) throw new HostedError(`No such folder: ${path}`);
  if (!mainCheckout(path))
    throw new HostedError(`${path} is not a git repository's main checkout.`);
  return path;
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

/** Makes a worktree as `claude --worktree <name>` would; never touches an existing one. */
export async function createWorktree(
  db: Db,
  input: { project: string; folder: string; name: string; base?: string | null },
): Promise<HostedWorktreeResponse> {
  const checkout = projectCheckout(db, input.project, input.folder);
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
  const head = await ok(checkout, [
    'rev-parse',
    '--verify',
    '--quiet',
    '--end-of-options',
    `${base}^{commit}`,
  ]);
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
    roots.map(async ({ path }) => {
      const repo = mainCheckout(path);
      return {
        path,
        git: repo,
        base: repo ? await defaultBase(path) : null,
        worktrees: repo ? await listWorktrees(path) : [],
      };
    }),
  );
  return {
    project: toProjectRef(project),
    folders,
    where: folders.some((f) => f.git) ? usualWhere(db, projectId) : 'folder',
    recentPrompts: recentPrompts(db, projectId),
  };
}

// --------------------------------------------------------------- folders

/** ~ and ~/x in the home folder, as a shell reads them. */
export function homeRelative(path: string): string {
  const home = process.env.HOME || homedir();
  if (path === '~') return home;
  return path.startsWith('~/') ? join(home, path.slice(2)) : path;
}

/**
 * The folders a typed path may go on to: the folders in it when it ends in /, else those beside
 * it whose names start with its last part. Directories only; hidden ones only when the part typed
 * starts with a dot. Never reads a file.
 */
export function listFolders(typed: string): HostedFoldersResponse {
  const path = homeRelative(typed.trim());
  if (!isAbsolute(path)) throw new HostedError('Type an absolute path, or one starting with ~/.');
  const inside = path.endsWith('/');
  const folder = inside ? resolve(path) : dirname(resolve(path));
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
