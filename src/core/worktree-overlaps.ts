// Who else is changing the same files (docs/worktrees.md): of a project's worktrees with a live
// session, the files each changed and those of its commits that are not on the main branch, names
// only. Where fewer than two worktrees have one, no git is started. The server reads it on a slow
// clock (src/server/worktree-watch.ts) and keeps the names in a small file, which the hook reads
// after an edit (src/hooks/overlap.ts).
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { WorktreeOverlap } from '../shared/types.ts';
import type { Db } from './db.ts';
import { readStatus } from './move/git.ts';
import { homeDir } from './paths.ts';
import { type GitReader, inTurns, mainBranchOf } from './worktree-git.ts';
import { sessionPlaces, sessionsByTree } from './worktree-sessions.ts';
import { holds } from './worktree-verdict.ts';
import { mergedPulls, projectCheckouts } from './worktrees.ts';

const TREES_MAX = 20;
/** A worktree with more is one where files were made or moved by a tool. */
const FILES_MAX = 300;
const COMMITS_MAX = 200;
const NAMED = 20;

export interface ChangingTree {
  path: string;
  name: string;
  sessions: { id: string; title: string | null }[];
  files: string[];
}
export interface Changing {
  at: number;
  /** Each project's worktrees that have a live session, where there are two or more. */
  checkouts: { path: string; trees: ChangingTree[] }[];
}

/** A checkout's own folder and its worktrees', as git's files name them. */
function treesOf(checkout: string): { path: string; git: string }[] {
  const at = join(checkout, '.git', 'worktrees');
  let names: string[];
  try {
    names = readdirSync(at).sort();
  } catch {
    return [];
  }
  const out = [{ path: checkout, git: join(checkout, '.git') }];
  for (const name of names) {
    try {
      const said = readFileSync(join(at, name, 'gitdir'), 'utf8').trim();
      if (said.startsWith('/')) out.push({ path: dirname(said), git: join(at, name) });
    } catch {
      // being made or removed now
    }
  }
  return out;
}

const branchOf = (git: string): string | null => {
  try {
    return /^ref: refs\/heads\/(.+)$/m.exec(readFileSync(join(git, 'HEAD'), 'utf8'))?.[1] ?? null;
  } catch {
    return null;
  }
};

export async function readChanging(db: Db, git: GitReader, now = Date.now()): Promise<Changing> {
  const out: Changing = { at: now, checkouts: [] };
  const checkouts = projectCheckouts(db)
    .map((c) => ({ ...c, trees: treesOf(c.path) }))
    .filter((c) => c.trees.length > 1);
  if (checkouts.length === 0) return out;
  const living = sessionPlaces(db).filter((s) => holds(s.state));
  if (living.length < 2) return out;
  for (const checkout of checkouts) {
    const byTree = sessionsByTree(
      living,
      checkout.trees.map((x) => x.path),
    );
    const lived = checkout.trees
      .filter((x) => (byTree.get(x.path) ?? []).length > 0)
      .slice(0, TREES_MAX);
    if (lived.length < 2) continue;
    const base = await mainBranchOf(git, checkout.path, branchOf(join(checkout.path, '.git')));
    const branches = lived.map((x) => branchOf(x.git));
    const merged = mergedPulls(
      db,
      checkout.project.id,
      branches.filter((x): x is string => x !== null),
    );
    const trees = await inTurns(
      lived.map((x, i) => ({ ...x, branch: branches[i] ?? null })),
      3,
      async ({ path, branch }): Promise<ChangingTree> => {
        const [status, commits] = await Promise.all([
          git(
            path,
            [
              'status',
              '--porcelain=v2',
              '-z',
              '--no-renames',
              '--untracked-files=all',
              '--ignore-submodules=dirty',
            ],
            { tree: true },
          ),
          // Commits of a branch the board knows as merged are on main by another name.
          base && !(branch && merged.has(branch))
            ? git(path, [
                'log',
                '--format=',
                '--name-only',
                '-z',
                '--no-renames',
                `--max-count=${COMMITS_MAX}`,
                'HEAD',
                '--not',
                ...base.refs,
              ])
            : null,
        ]);
        const files = new Set([
          ...(status.code === 0 ? readStatus(status.out).map((x) => x.path) : []),
          ...(commits?.code === 0
            ? commits.out
                .split('\0')
                .map((x) => x.replace(/^\n+/, ''))
                .filter(Boolean)
            : []),
        ]);
        return {
          path,
          name: basename(path),
          sessions: (byTree.get(path) ?? []).map(({ id, title }) => ({ id, title })),
          files: [...files].sort().slice(0, FILES_MAX),
        };
      },
    );
    out.checkouts.push({ path: checkout.path, trees });
  }
  return out;
}

/** By session: the other sessions whose worktree changes some of the same files. */
export function overlapsOf(
  changing: Pick<Changing, 'checkouts'>,
): Record<string, WorktreeOverlap[]> {
  const out: Record<string, WorktreeOverlap[]> = {};
  for (const { trees } of changing.checkouts) {
    for (const tree of trees) {
      const mine = new Set(tree.files);
      const found = trees.flatMap((other) => {
        if (other === tree) return [];
        const files = other.files.filter((f) => mine.has(f));
        return files.length === 0
          ? []
          : other.sessions.map((session) => ({
              session,
              files: files.slice(0, NAMED),
              count: files.length,
            }));
      });
      if (found.length === 0) continue;
      found.sort((a, b) => b.count - a.count);
      for (const { id } of tree.sessions) {
        const others = found.filter((x) => x.session.id !== id);
        if (others.length > 0) out[id] = [...(out[id] ?? []), ...others];
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------------ the file for the hook

export const changingFile = () => join(homeDir(), 'worktrees', 'changing.json');

export function writeChanging(changing: Changing): void {
  const path = changingFile();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(`${path}.new`, JSON.stringify(changing), { mode: 0o600 });
  renameSync(`${path}.new`, path);
}

export function readKeptChanging(): Changing | null {
  try {
    const said = JSON.parse(readFileSync(changingFile(), 'utf8')) as Changing;
    return typeof said?.at === 'number' && Array.isArray(said.checkouts) ? said : null;
  } catch {
    return null;
  }
}
