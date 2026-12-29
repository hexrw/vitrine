// What the Worktrees group and its dialog work out (docs/worktrees.md): the order, the mark and the
// words of a line, what must be ticked before a worktree goes, and how much those that can go take.
import type {
  Worktree,
  WorktreeCheckout,
  WorktreeLoss,
  WorktreesResponse,
  WorktreeVerdict,
} from '@shared/types';
import { WORKTREES } from './glossary-worktrees';
import type { Shape } from './state-shape';

const ORDER: Record<WorktreeVerdict, number> = { safe: 0, unknown: 1, work: 2, 'in-use': 3 };

/** One line of the list: a worktree with the checkout it belongs to. */
export interface TreeLine {
  checkout: WorktreeCheckout;
  tree: Worktree;
}

/** The worktrees that are listed: every one but the main checkouts, those that can go first. */
export function treeLines(checkouts: readonly WorktreeCheckout[]): TreeLine[] {
  return checkouts
    .flatMap((checkout) =>
      checkout.trees.filter((tree) => !tree.main).map((tree) => ({ checkout, tree })),
    )
    .sort(
      (a, b) =>
        ORDER[a.tree.verdict ?? 'unknown'] - ORDER[b.tree.verdict ?? 'unknown'] ||
        (a.tree.usedAt ?? 0) - (b.tree.usedAt ?? 0) ||
        a.tree.name.localeCompare(b.tree.name, undefined, { numeric: true }),
    );
}

/** The mark: a check for one that can go, the session's own for one in use, a ring for the rest. */
export function treeShape(tree: Pick<Worktree, 'verdict' | 'sessions'>): Shape {
  if (tree.verdict === 'safe') return 'done';
  if (tree.verdict === 'in-use') {
    return tree.sessions.some((s) => s.state === 'running') ? 'working' : 'asleep';
  }
  return tree.verdict === 'work' ? 'idle' : 'elsewhere';
}

/** Under its name: the word, and the reason. */
export const treeWords = (tree: Pick<Worktree, 'verdict' | 'why'>): string =>
  tree.verdict ? `${WORKTREES.verdict[tree.verdict]}: ${tree.why}` : tree.why;

/** Whether some branch's merge is still not known, so that the forge is worth asking. */
export const worthAsking = (data: WorktreesResponse | undefined): boolean =>
  !!data?.checkouts.some((c) => c.trees.some((tree) => !tree.main && tree.merged === 'unknown'));

/** Whether Remove may be pressed: nothing holds it, and all that goes with it is ticked. */
export const mayRemove = (
  tree: Pick<Worktree, 'held' | 'losses'>,
  ticked: ReadonlySet<WorktreeLoss>,
): boolean => tree.held === null && tree.losses.every((loss) => ticked.has(loss));

/** A branch is offered for deletion only when it is known to be merged. */
export const branchMayGo = (tree: Pick<Worktree, 'branch' | 'merged'>): boolean =>
  tree.branch !== null && tree.merged === 'yes';

/** What is given up, each by name: at most what the server sent, and how many there are. */
export function lossList(
  tree: Pick<Worktree, 'commits' | 'ahead' | 'files' | 'changed' | 'ignored'>,
  loss: WorktreeLoss,
): { key: string; text: string }[] {
  if (loss === 'commits') return tree.commits.map((c) => ({ key: c.sha, text: c.subject }));
  if (loss === 'files') return tree.files.map((f) => ({ key: f.path, text: f.path }));
  return tree.ignored.map((path) => ({ key: path, text: path }));
}
export function lossCount(
  tree: Pick<Worktree, 'ahead' | 'changed' | 'ignored'>,
  loss: WorktreeLoss,
): number {
  if (loss === 'commits') return tree.ahead ?? 0;
  return loss === 'files' ? (tree.changed ?? 0) : tree.ignored.length;
}

/** What those that can go take together, as far as they were counted; null while none was. */
export function freeable(
  lines: readonly TreeLine[],
  sizeOf: (path: string) => number | null | undefined,
): { count: number; bytes: number | null } {
  const safe = lines.filter(({ tree }) => tree.verdict === 'safe');
  const counted = safe
    .map(({ tree }) => sizeOf(tree.path))
    .filter((size): size is number => typeof size === 'number');
  return {
    count: safe.length,
    bytes: counted.length > 0 ? counted.reduce((sum, size) => sum + size, 0) : null,
  };
}
