// Where a new session starts in a project, as the New session dialog chooses it first: the folder
// it was opened with, else the worktree its ticket already has, else where the project's sessions
// usually run (a new worktree, or its folder). The dialog (web/src/lib/new-session.ts) and the
// helper's proposal (src/server/helper/tools.ts) both use it, so a card and the dialog agree.
import type { HostedStartFolder, HostedStartWhere, HostedWorktree, StartWhere } from './types.ts';

/** Where the session runs: the project's folder, one of its worktrees, or a new worktree. */
export type WhereKind = StartWhere['kind'];

export type WhereChoice = StartWhere;

/** Whether a path is a folder or inside it. */
export const insideFolder = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder.replace(/\/+$/, '')}/`);

/** A ticket key in a text as a word of its own, any case: PRJ-1501 in feature/prj-1501-x, not in prj-15010. */
const namesKey = (text: string, key: string) => {
  const at = text.toLowerCase().indexOf(key.toLowerCase());
  if (at < 0) return false;
  const before = text[at - 1];
  const after = text[at + key.length];
  return !(before && /[A-Za-z0-9]/.test(before)) && !(after && /[0-9]/.test(after));
};

/** A worktree's name from a ticket key, as the owner's are named: prj-1501. */
export const worktreeNameOf = (key: string): string =>
  key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 64);

/**
 * The worktrees a ticket already has, the best first: named after its key (prj-1501), then named
 * from it (prj-1501-fix), then on a branch naming it; each part the most recently used first.
 */
export function ticketWorktrees<T extends Pick<HostedWorktree, 'name' | 'branch' | 'usedAt'>>(
  key: string,
  worktrees: readonly T[],
): T[] {
  const name = worktreeNameOf(key);
  if (!name) return [];
  const rank = (w: T) => {
    const own = w.name.toLowerCase();
    if (own === name) return 0;
    if (own.startsWith(`${name}-`)) return 1;
    if (w.branch && namesKey(w.branch, key.trim())) return 2;
    return null;
  };
  return worktrees
    .map((w) => ({ w, rank: rank(w) }))
    .filter((x): x is { w: T; rank: number } => x.rank !== null)
    .sort((a, b) => a.rank - b.rank || (b.w.usedAt ?? 0) - (a.w.usedAt ?? 0))
    .map((x) => x.w);
}

/** A ticket's worktree among the folders' worktrees, as a place to run in; null when it has none. */
export function ticketWhere(
  folders: readonly HostedStartFolder[],
  key: string | null,
): WhereChoice | null {
  if (!key) return null;
  const all = folders.flatMap((f) => f.worktrees.map((tree) => ({ ...tree, folder: f.path })));
  const best = ticketWorktrees(key, all)[0];
  return best ? { kind: 'worktree', folder: best.folder, worktree: best.path } : null;
}

/**
 * Where the session runs at first. A folder it was opened with: that folder, or that worktree.
 * Else the worktree its ticket already has. Otherwise where the project's sessions usually run: a
 * new worktree, or its folder.
 */
export function defaultWhere(
  info: { folders: HostedStartFolder[]; where: HostedStartWhere },
  seedFolder: string | null,
  ticket: string | null = null,
): WhereChoice {
  const folders = info.folders;
  if (seedFolder) {
    for (const f of folders) {
      const tree = f.worktrees.find((w) => insideFolder(seedFolder, w.path));
      if (tree) return { kind: 'worktree', folder: f.path, worktree: tree.path };
    }
    const own = folders.find((f) => insideFolder(seedFolder, f.path));
    if (own) return { kind: 'folder', folder: own.path, worktree: null };
  }
  const forTicket = ticketWhere(folders, ticket);
  if (forTicket) return forTicket;
  const repo = folders.find((f) => f.git);
  if (info.where === 'new-worktree' && repo)
    return { kind: 'new', folder: repo.path, worktree: null };
  return { kind: 'folder', folder: folders[0]?.path ?? null, worktree: null };
}
