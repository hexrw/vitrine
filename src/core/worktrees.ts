// The worktrees of the projects Vitrine knows, each with what stands for and against removing it
// (docs/worktrees.md): read from `git worktree list` of a project's main checkout, then a few
// commands in each worktree, all of which only read, each with a time limit and none of them a
// fetch. A project whose checkout has no worktree costs one look at a folder. What could not be read
// is said and never counted as nothing: the word is worktree-verdict.ts's.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Worktree, WorktreeCheckout } from '../shared/types.ts';
import type { Db } from './db.ts';
import { readStatus } from './move/git.ts';
import { HOST } from './paths.ts';
import { throwawayFolder } from './projects.ts';
import * as t from './schema.ts';
import type { MergedAsker, MergedSaid } from './worktree-forge.ts';
import {
  type GitReader,
  gitFolderOf,
  hasWorktrees,
  inTurns,
  type ListedTree,
  type MainBranch,
  mainBranchOf,
  readWithGit,
  readWorktreeList,
} from './worktree-git.ts';
import { type SessionPlace, sessionPlaces, sessionsByTree } from './worktree-sessions.ts';
import { setupOf } from './worktree-setup.ts';
import { verdictOf } from './worktree-verdict.ts';

/** Most worktrees of one checkout that are read; the rest are counted. */
export const TREES_MAX = 40;
const AT_ONCE = 4;
/** Names and subjects kept of each worktree: what a person can read before they decide. */
export const NAMED_MAX = 50;
const SESSIONS_MAX = 5;
/**
 * A worktree no session is known in, where git did something this lately, is somebody's: a
 * subagent's worktree is new, clean and on main's own commit, which else reads as safe.
 */
export const FRESH_MS = 15 * 60_000;

/** Folders and files a tool makes again, which are no loss. */
export const BUILT: ReadonlySet<string> = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  'coverage',
  'vendor',
  'Pods',
  'DerivedData',
  '.next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.parcel-cache',
  '.vite',
  '.gradle',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.terraform',
  '.eslintcache',
  '.DS_Store',
  'test-results',
  'playwright-report',
]);
const BUILT_FILE = /\.(?:log|pyc|tsbuildinfo|swp)$/;

/** Ignored files above this are not compared: they count as only here. */
const COMPARED_BYTES = 1 << 20;

export interface WorktreeDeps {
  git: GitReader;
  now(): number;
  /** What the heavy slot's holders run now, and where. */
  heavy(): { cwd: string | null; phrase: string }[];
  /** Asks the forge which branches were merged; null: it is not asked. */
  merged: MergedAsker | null;
}

export const readerDeps = (): WorktreeDeps => ({
  git: readWithGit,
  now: Date.now,
  heavy: () => [],
  merged: null,
});

export interface ProjectCheckout {
  project: { id: string; name: string };
  forge: string | null;
  forgeHost: string | null;
  repoPath: string | null;
  path: string;
}

const isDir = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** The main checkouts on this computer of the projects Vitrine knows, or of one of them. */
export function projectCheckouts(db: Db, projectId?: string): ProjectCheckout[] {
  return db
    .select({
      id: t.projects.id,
      name: t.projects.name,
      forge: t.projects.forge,
      forgeHost: t.projects.forgeHost,
      repoPath: t.projects.repoPath,
      path: t.projectRoots.path,
    })
    .from(t.projectRoots)
    .innerJoin(t.projects, eq(t.projects.id, t.projectRoots.projectId))
    .where(
      and(
        eq(t.projectRoots.host, HOST),
        eq(t.projectRoots.worktree, false),
        ...(projectId ? [eq(t.projects.id, projectId)] : []),
      ),
    )
    .all()
    .filter((r) => !throwawayFolder(r.path) && isDir(join(r.path, '.git')))
    .map(({ id, name, path, ...forge }) => ({ project: { id, name }, path, ...forge }))
    .sort((a, b) => a.project.name.localeCompare(b.project.name) || a.path.localeCompare(b.path));
}

const lines = (text: string, by = '\n'): string[] => text.split(by).filter(Boolean);
const numberOf = (text: string): number | null =>
  /^\d+$/.test(text.trim()) ? Number(text.trim()) : null;

/** The same file in both, byte for byte. */
function sameFile(a: string, b: string): boolean {
  try {
    const [x, y] = [statSync(a), statSync(b)];
    if (!x.isFile() || !y.isFile() || x.size !== y.size || x.size > COMPARED_BYTES) return false;
    return readFileSync(a).equals(readFileSync(b));
  } catch {
    return false;
  }
}

/** Of the ignored paths git named, those that would be lost: not built, no link, not in main too. */
export function onlyHere(paths: readonly string[], tree: string, main: string): string[] {
  return paths.filter((path) => {
    const parts = path.replace(/\/$/, '').split('/');
    if (parts.some((part) => BUILT.has(part)) || BUILT_FILE.test(path)) return false;
    if (path.endsWith('/')) return true;
    try {
      if (lstatSync(join(tree, path)).isSymbolicLink()) return false;
    } catch {
      return true;
    }
    return !sameFile(join(tree, path), join(main, path));
  });
}

interface Read {
  changed: number | null;
  files: Worktree['files'];
  ignored: string[] | null;
  ahead: number | null;
  behind: number | null;
  commits: Worktree['commits'];
  /** Everything the mark stands for. */
  seen: string[];
}

async function readTree(
  git: GitReader,
  tree: ListedTree,
  main: ListedTree,
  base: MainBranch | null,
): Promise<Read> {
  const own = tree === main;
  const refs = base?.refs ?? [];
  const head = tree.head;
  const [status, ignored, ahead, behind] = await Promise.all([
    git(
      tree.path,
      [
        'status',
        '--porcelain=v2',
        '-z',
        '--no-renames',
        // The main checkout holds other worktrees and is never removed: a folder's name will do.
        `--untracked-files=${own ? 'normal' : 'all'}`,
        '--ignore-submodules=dirty',
      ],
      { tree: true },
    ),
    own
      ? null
      : git(tree.path, [
          'ls-files',
          '--others',
          '--ignored',
          '--exclude-standard',
          '--directory',
          '--no-empty-directory',
          '-z',
        ]),
    head && base ? git(tree.path, ['rev-list', '--count', head, '--not', ...refs]) : null,
    head && base ? git(tree.path, ['rev-list', '--count', refs[0] ?? '', '--not', head]) : null,
  ]);
  const changed = status.code === 0 ? readStatus(status.out) : null;
  const aheadBy = ahead?.code === 0 ? numberOf(ahead.out) : null;
  const log =
    head && aheadBy
      ? await git(tree.path, [
          'log',
          `--max-count=${NAMED_MAX}`,
          '--format=%H%x1f%s',
          head,
          '--not',
          ...refs,
        ])
      : null;
  const kept =
    ignored === null
      ? []
      : ignored.code === 0
        ? onlyHere(lines(ignored.out, '\0'), tree.path, main.path)
        : null;
  return {
    changed: changed?.length ?? null,
    files: (changed ?? []).slice(0, NAMED_MAX).map(({ xy, path }) => ({
      status: xy.replaceAll('.', ' '),
      path,
    })),
    ignored: kept,
    ahead: aheadBy,
    behind: behind?.code === 0 ? numberOf(behind.out) : null,
    commits: lines(log?.out ?? '').map((line) => {
      const [sha = '', subject = ''] = line.split('\x1f');
      return { sha, subject };
    }),
    seen: [head ?? '', tree.branch ?? '', status.out, (kept ?? []).join('\0'), String(aheadBy)],
  };
}

const markOf = (seen: readonly string[]): string =>
  createHash('sha256').update(seen.join('\x1e')).digest('hex').slice(0, 24);

/** The merged pull requests the board knows of these branches: a hint, since it keeps no commit. */
export function mergedPulls(db: Db, projectId: string, branches: string[]): Map<string, number> {
  if (branches.length === 0) return new Map();
  return new Map(
    db
      .select({ branch: t.pullRequests.sourceBranch, number: t.pullRequests.number })
      .from(t.pullRequests)
      .where(
        and(
          eq(t.pullRequests.projectId, projectId),
          eq(t.pullRequests.state, 'merged'),
          isNotNull(t.pullRequests.sourceBranch),
          inArray(t.pullRequests.sourceBranch, branches),
        ),
      )
      .all()
      .map((r) => [r.branch as string, r.number]),
  );
}

/** Whether a worktree's commits are merged, from git, else the forge, else nobody. */
function mergedOf(
  checkout: ProjectCheckout,
  read: Read,
  said: MergedSaid | undefined,
  hint: number | undefined,
): { merged: Worktree['merged']; pull: Worktree['pull']; note: string | null } {
  if (read.ahead === 0) return { merged: 'yes', pull: null, note: null };
  if (said?.merged === 'yes') return { merged: 'yes', pull: said.pull, note: null };
  if (said?.merged === 'no') return { merged: 'no', pull: null, note: null };
  // Without a remote there is no pull request that could have squashed them.
  if (!checkout.repoPath && read.ahead !== null) return { merged: 'no', pull: null, note: null };
  const note = hint
    ? `pull request #${hint} of its branch is merged, maybe with fewer commits`
    : (said?.note ?? null);
  return { merged: 'unknown', pull: null, note };
}

/** One checkout with its worktrees. */
export async function readCheckout(
  db: Db,
  checkout: ProjectCheckout,
  deps: WorktreeDeps,
  places: readonly SessionPlace[],
): Promise<WorktreeCheckout> {
  const { git } = deps;
  const answer = {
    project: checkout.project,
    path: checkout.path,
    base: null,
    trees: [],
    more: 0,
    setup: setupOf(db, checkout.project.id),
    problem: null,
  } satisfies WorktreeCheckout;
  const list = await git(checkout.path, ['worktree', 'list', '--porcelain']);
  if (list.code !== 0) {
    const why = list.err.trim().split('\n').at(-1);
    return { ...answer, problem: why || 'git did not list its worktrees in time' };
  }
  const listed = readWorktreeList(list.out).filter((x) => !x.bare && !x.prunable && isDir(x.path));
  const main = listed[0];
  if (!main) return { ...answer, problem: 'git lists no checkout there' };
  const others = listed
    .slice(1)
    .sort((a, b) => basename(a.path).localeCompare(basename(b.path), undefined, { numeric: true }));
  const shown = [main, ...others.slice(0, TREES_MAX)];
  const [base, stashes] = await Promise.all([
    mainBranchOf(git, main.path, main.branch),
    git(main.path, ['stash', 'list', '--format=%gs']),
  ]);
  const reads = await inTurns(shown, AT_ONCE, (tree) => readTree(git, tree, main, base));
  const asked = shown.flatMap((tree, i) =>
    tree !== main && tree.branch && tree.head && (reads[i]?.ahead ?? 0) > 0
      ? [{ branch: tree.branch, head: tree.head }]
      : [],
  );
  const said = (await deps.merged?.(checkout, asked, git)) ?? new Map<string, MergedSaid>();
  const hints = mergedPulls(
    db,
    checkout.project.id,
    asked.map((x) => x.branch),
  );
  const living = sessionsByTree(
    places,
    listed.map((x) => x.path),
  );
  const heavy = deps.heavy();
  const now = deps.now();

  const trees = shown.map((tree, i): Worktree => {
    const read = reads[i] as Read;
    const own = tree === main;
    const folder = own ? null : gitFolderOf(tree.path);
    const here = living.get(tree.path) ?? [];
    const usedAt = here.reduce<number | null>(
      (at, s) => (s.lastAt !== null && s.lastAt > (at ?? 0) ? s.lastAt : at),
      null,
    );
    const { merged, pull, note } = mergedOf(
      checkout,
      read,
      tree.branch ? said.get(tree.branch) : undefined,
      tree.branch ? hints.get(tree.branch) : undefined,
    );
    const runs = heavy.find((x) => x.cwd === tree.path || x.cwd?.startsWith(`${tree.path}/`));
    const fresh =
      here.length === 0 && folder?.touchedAt != null && now - folder.touchedAt < FRESH_MS;
    const facts = {
      main: own,
      branch: tree.branch,
      changed: read.changed,
      files: read.files,
      ignored: read.ignored ?? [],
      ahead: read.ahead,
      merged,
      pull,
      sessions: here.slice(0, SESSIONS_MAX).map(({ id, title, state, lastAt }) => ({
        id,
        title,
        state,
        lastAt,
      })),
      sessionCount: here.length,
    };
    const verdict = verdictOf({
      ...facts,
      base: base?.name ?? null,
      locked: tree.locked,
      heavy: runs ? runs.phrase.replace(/^./, (c) => c.toUpperCase()) : null,
      underWay: folder?.underWay ?? null,
      submodules: folder?.submodules ?? false,
      fresh,
      problem: own
        ? null
        : !folder
          ? 'its link to the repository is broken'
          : read.ignored === null
            ? 'git did not say which files it ignores'
            : null,
      mergedNote: note,
    });
    return {
      ...facts,
      path: tree.path,
      name: basename(tree.path),
      head: tree.head,
      ignored: facts.ignored.slice(0, NAMED_MAX),
      behind: read.behind,
      commits: read.commits,
      usedAt,
      stashes: tree.branch
        ? lines(stashes.out).filter((s) =>
            s.replace(/^WIP on |^On /, '').startsWith(`${tree.branch}:`),
          ).length
        : 0,
      ...verdict,
      mark: markOf(read.seen),
    };
  });
  return {
    ...answer,
    base: base?.name ?? null,
    trees,
    more: Math.max(0, others.length - TREES_MAX),
  };
}

/** Every checkout that has a worktree beside itself; with a project, its checkouts whatever they have. */
export async function listProjectWorktrees(
  db: Db,
  deps: WorktreeDeps,
  projectId?: string,
): Promise<WorktreeCheckout[]> {
  const checkouts = projectCheckouts(db, projectId).filter((c) => hasWorktrees(c.path));
  if (checkouts.length === 0) return [];
  const places = sessionPlaces(db);
  const out: WorktreeCheckout[] = [];
  // One project after another: a dozen worktrees each are enough commands at once.
  for (const checkout of checkouts) out.push(await readCheckout(db, checkout, deps, places));
  return out.filter((c) => c.problem !== null || c.trees.length > 1);
}
