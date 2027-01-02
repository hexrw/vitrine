// Removing a worktree and making it again (docs/worktrees.md): the owner's own act, from the page.
// It is read once more just before, and refused when it is not what was shown; what is only there is
// given up piece by piece; the main checkout and one in use are never removed. git removes it, by
// force only when the owner gave up its changed files, and its branch stays unless they said so too.
import { existsSync } from 'node:fs';
import type {
  WorktreeLoss,
  WorktreeRemoveRequest,
  WorktreeRemoveResponse,
  WorktreeUndoResponse,
} from '../shared/types.ts';
import { type Db, newId } from './db.ts';
import { gitAct, gitEnv, gitRead, gitTreeEnv } from './git.ts';
import { HostedError } from './hosted.ts';
import { runCommand } from './run.ts';
import { type GitAnswer, treesOnDisk } from './worktree-git.ts';
import { sessionPlaces } from './worktree-sessions.ts';
import { forgetRemoved, noteRemoved, removedTrees, UNDO_MS } from './worktree-setup.ts';
import type { WorktreeSizes } from './worktree-size.ts';
import { projectCheckouts, readCheckout, type WorktreeDeps } from './worktrees.ts';

/** A folder of a million files goes slowly, and git stopped half way leaves half of it. */
const REMOVE_MS = 30 * 60_000;
const ADD_MS = 5 * 60_000;

export interface RemoveDeps extends WorktreeDeps {
  /**
   * Runs one git command that changes the repository. `without`: the folder whose hooks and filters
   * do not run with it, as in the reading before; absent, the repository's own do.
   */
  act(
    cwd: string,
    args: readonly string[],
    timeoutMs: number,
    without?: string,
  ): Promise<GitAnswer>;
  sizes: WorktreeSizes;
}

export const actWithGit: RemoveDeps['act'] = async (cwd, args, timeoutMs, without) => {
  const env = without === undefined ? gitEnv() : await gitTreeEnv(without);
  if (!env) return { code: null, out: '', err: 'its settings cannot be read' };
  const argv = without === undefined ? gitAct(args) : gitRead(args);
  const ran = await runCommand(argv, { cwd, env, timeoutMs });
  return { code: ran.code, out: ran.out, err: ran.failed ?? ran.err };
};

const LOSS: Record<WorktreeLoss, string> = {
  commits: 'its commits that are not merged',
  files: 'its changed files',
  ignored: 'its ignored files that are only there',
};

const lastLine = (text: string) => text.trim().split('\n').at(-1) || 'git gave no reason';

/** The worktrees being removed or made now, by path. */
const busy = new Set<string>();

async function alone<T>(path: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(path)) throw new HostedError('This worktree is being removed or made already.', 409);
  busy.add(path);
  try {
    return await fn();
  } finally {
    busy.delete(path);
  }
}

export const removeWorktree = (
  db: Db,
  request: WorktreeRemoveRequest,
  deps: RemoveDeps,
): Promise<WorktreeRemoveResponse> =>
  alone(request.path, async () => {
    const { path } = request;
    const holding = projectCheckouts(db, request.project).find((c) =>
      treesOnDisk(c.path).some((x) => x.path === path),
    );
    if (!holding) throw new HostedError('No such worktree in this project.', 404);
    const checkout = holding.path;
    // Counted first: it may take half a minute, and what is read after it must still hold.
    const size = path === checkout ? null : (deps.sizes.known(path) ?? (await deps.sizes.of(path)));
    const { base, trees } = await readCheckout(db, holding, deps, sessionPlaces(db));
    const tree = trees.find((x) => x.path === path);
    if (!tree) throw new HostedError('git does not list this worktree.', 404);
    if (tree.held !== null) throw new HostedError(tree.held, 409);
    if (tree.mark !== request.mark) {
      throw new HostedError('It changed since it was shown: look at it again first.', 409);
    }
    const given = new Set(request.giveUp ?? []);
    const missing = tree.losses.filter((loss) => !given.has(loss));
    if (missing.length > 0) {
      throw new HostedError(
        `Removing it takes ${missing.map((loss) => LOSS[loss]).join(' and ')}: tick that first.`,
        409,
      );
    }
    const { branch, head } = tree;
    if (request.deleteBranch && (!branch || tree.merged !== 'yes')) {
      throw new HostedError('Its branch is deleted only when it is known to be merged.', 409);
    }
    if (!head) throw new HostedError('It has no commit: remove it with git yourself.', 409);

    const force = tree.losses.includes('files') ? ['--force'] : [];
    const gone = await deps.act(
      checkout,
      ['worktree', 'remove', ...force, '--', tree.path],
      REMOVE_MS,
      tree.path,
    );
    if (gone.code !== 0) {
      throw new HostedError(`git did not remove it: ${lastLine(gone.err)}`, 409);
    }
    deps.sizes.forget(tree.path);

    let branchDeleted = false;
    if (request.deleteBranch && branch && base !== branch && base !== `origin/${branch}`) {
      // Only while it is on the commit that was found merged; git refuses one checked out elsewhere.
      const now = await deps.git(checkout, ['rev-parse', '--verify', `refs/heads/${branch}`]);
      if (now.code === 0 && now.out.trim() === head) {
        const deleted = await deps.act(checkout, ['branch', '-D', '--', branch], ADD_MS, checkout);
        branchDeleted = deleted.code === 0;
      }
    }
    if (branchDeleted) return { freed: size?.bytes ?? null, branchDeleted, undo: null };
    const at = deps.now();
    const undo = {
      id: newId(),
      projectId: request.project,
      path: tree.path,
      name: tree.name,
      branch,
      at,
      until: at + UNDO_MS,
    };
    noteRemoved(db, { ...undo, checkout, head }, at);
    return { freed: size?.bytes ?? null, branchDeleted, undo };
  });

/** Makes a removed worktree again, at its path and on its branch, as of its last commit. */
export async function undoRemoval(
  db: Db,
  id: string,
  deps: Pick<RemoveDeps, 'act' | 'git' | 'now'>,
): Promise<WorktreeUndoResponse> {
  const row = removedTrees(db, deps.now()).find((r) => r.id === id);
  if (!row) throw new HostedError('This removal can no longer be undone.', 404);
  return alone(row.path, async () => {
    if (!projectCheckouts(db, row.projectId).some((c) => c.path === row.checkout)) {
      throw new HostedError('Its project’s checkout is no longer there.', 409);
    }
    if (existsSync(row.path)) throw new HostedError(`Something is at ${row.path} already.`, 409);
    const there =
      row.branch !== null &&
      (
        await deps.git(row.checkout, [
          'show-ref',
          '--verify',
          '--quiet',
          `refs/heads/${row.branch}`,
        ])
      ).code === 0;
    const what =
      row.branch === null
        ? ['--detach', '--', row.path, row.head]
        : there
          ? ['--', row.path, row.branch]
          : ['-b', row.branch, '--', row.path, row.head];
    const made = await deps.act(row.checkout, ['worktree', 'add', ...what], ADD_MS);
    if (made.code !== 0) {
      throw new HostedError(`git could not make it again: ${lastLine(made.err)}`, 409);
    }
    forgetRemoved(db, id, deps.now());
    return { path: row.path };
  });
}
