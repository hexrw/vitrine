// The New session dialog's defaults, worked out from what the place it was opened from knows (a
// project heading, a row, a ticket, a board session) and from what the server says of the
// project: which project, where in it (its folder, one of its worktrees, a new worktree), the
// title a ticket gives, the worktree name a ticket key gives, and whether to trust the folder.
import type {
  HostedSession,
  HostedStartResponse,
  ProjectSummary,
  WorkItemRef,
} from '@shared/types';

/** What an entry point knows when it opens the dialog; every part optional. */
export interface NewSessionSeed {
  /** A project, by id. */
  project?: string | null;
  /** A folder: a project's own, one of its worktrees, or any other. */
  folder?: string | null;
  /** A ticket key. */
  ticket?: string | null;
  title?: string | null;
  /** A Claude session to resume, by id: the dialog opens on Resume. */
  resume?: string | null;
}

/** Where the session runs: the project's folder, one of its worktrees, or a new worktree. */
export type WhereKind = 'folder' | 'worktree' | 'new';

export interface WhereChoice {
  kind: WhereKind;
  /** The project's folder (its main checkout) it is in or made in; null when it has none here. */
  folder: string | null;
  /** The existing worktree chosen (kind worktree). */
  worktree: string | null;
}

/** Claude Code's place and branch for a worktree named `name` (see src/core/start.ts). */
export const worktreePath = (folder: string, name: string) =>
  `${folder.replace(/\/+$/, '')}/.claude/worktrees/${name}`;
export const worktreeBranch = (name: string) => `worktree-${name}`;

const inside = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder.replace(/\/+$/, '')}/`);

/** A project's folders on this machine (its checkouts, not its worktrees). */
export const projectFolders = (project: ProjectSummary, host: string | null): string[] =>
  project.roots.filter((r) => !r.worktree && (host === null || r.host === host)).map((r) => r.path);

/**
 * The projects a session can start in on this machine, the most recently used first: the latest
 * of its board activity and of its sessions running in Vitrine.
 */
export function startableProjects(
  projects: readonly ProjectSummary[],
  hosted: readonly HostedSession[],
  host: string | null,
): ProjectSummary[] {
  const used = new Map<string, number>();
  for (const s of hosted) {
    const id = s.project?.id;
    if (id) used.set(id, Math.max(used.get(id) ?? 0, s.activeAt ?? s.createdAt));
  }
  return projects
    .filter((p) => projectFolders(p, host).length > 0)
    .map((p) => ({ p, at: Math.max(p.lastActiveAt ?? 0, used.get(p.id) ?? 0) }))
    .sort((a, b) => b.at - a.at || a.p.name.localeCompare(b.p.name))
    .map(({ p }) => p);
}

/** The project whose folder (or worktree) holds a path, the closest one. */
export function projectOfFolder(
  projects: readonly ProjectSummary[],
  path: string,
  host: string | null,
): ProjectSummary | null {
  let best: { project: ProjectSummary; length: number } | null = null;
  for (const project of projects) {
    for (const root of project.roots) {
      if (host !== null && root.host !== host) continue;
      if (inside(path, root.path) && (!best || root.path.length > best.length)) {
        best = { project, length: root.path.length };
      }
    }
  }
  return best?.project ?? null;
}

/**
 * The project the dialog opens on: the one it was opened for, else the one holding the folder it
 * was given, else the open session's, else the one project the list is filtered to, else the
 * most recently used. Null when no project can start a session here.
 */
export function defaultProject({
  seed,
  current,
  filterKeys,
  projects,
  host,
}: {
  seed: NewSessionSeed;
  current: HostedSession | null;
  /** The list's project filter (p:<id> keys). */
  filterKeys: readonly string[];
  /** Startable projects, most recently used first. */
  projects: readonly ProjectSummary[];
  host: string | null;
}): string | null {
  const known = (id: string | null | undefined) =>
    id && projects.some((p) => p.id === id) ? id : null;
  if (seed.project) return known(seed.project);
  if (seed.folder) return projectOfFolder(projects, seed.folder, host)?.id ?? null;
  const open = known(current?.project?.id);
  if (open) return open;
  const filtered = filterKeys.filter((k) => k.startsWith('p:')).map((k) => k.slice(2));
  if (filtered.length === 1) {
    const only = known(filtered[0]);
    if (only) return only;
  }
  return projects[0]?.id ?? null;
}

/**
 * Where the session runs at first. A folder it was opened with: that folder, or that worktree.
 * Otherwise where the project's sessions usually run: a new worktree, or its folder.
 */
export function defaultWhere(info: HostedStartResponse, seedFolder: string | null): WhereChoice {
  const folders = info.folders;
  if (seedFolder) {
    for (const f of folders) {
      const tree = f.worktrees.find((w) => inside(seedFolder, w.path));
      if (tree) return { kind: 'worktree', folder: f.path, worktree: tree.path };
    }
    const own = folders.find((f) => inside(seedFolder, f.path));
    if (own) return { kind: 'folder', folder: own.path, worktree: null };
  }
  const repo = folders.find((f) => f.git);
  if (info.where === 'new-worktree' && repo)
    return { kind: 'new', folder: repo.path, worktree: null };
  return { kind: 'folder', folder: folders[0]?.path ?? null, worktree: null };
}

/** A session's title from its ticket: "KEY Title", or the key alone. */
export const ticketTitle = (key: string, title: string | null | undefined): string =>
  title?.trim() ? `${key} ${title.trim()}` : key;

/** A worktree's name from a ticket key, as the owner's are named: prj-1501. */
export const worktreeNameOf = (key: string): string =>
  key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 64);

/** Why a worktree name cannot be used (as the server says), or null. */
export function worktreeNameProblem(name: string, taken: readonly string[] = []): string | null {
  if (!name) return 'Give the worktree a name.';
  if (name.length > 64) return 'A worktree name has at most 64 characters.';
  if (name.includes('/') || name.includes('\\')) return 'A worktree name has no slashes.';
  if (name.startsWith('-')) return 'A worktree name does not start with a dash.';
  if (name.startsWith('.')) return 'A worktree name does not start with a dot.';
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    return 'A worktree name has only letters, digits, dots, underscores and dashes.';
  }
  if (name.endsWith('.lock') || name.includes('..')) return 'git cannot name a branch after this.';
  if (taken.includes(name))
    return `A worktree named ${name} already exists: choose it under Worktree.`;
  return null;
}

/** Text typed in the ticket field that reads as a ticket key (PRJ-1501), in capitals; else null. */
export function typedTicketKey(text: string): string | null {
  const key = text.trim();
  return /^[A-Za-z][A-Za-z0-9]{0,15}-\d{1,9}$/.test(key) ? key.toUpperCase() : null;
}

/** Open tickets first, then the rest, each part in the order given (most recently active). */
export function orderTickets<T extends Pick<WorkItemRef, 'stateCategory'>>(
  items: readonly T[],
): T[] {
  const done = (t: T) => (t.stateCategory === 'done' ? 1 : 0);
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => done(a.item) - done(b.item) || a.i - b.i)
    .map(({ item }) => item);
}

/** Whether the folder trust answer is ticked at first: when a known project holds the folder. */
export const trustByDefault = (
  folder: string | null,
  projects: readonly ProjectSummary[],
  host: string | null,
): boolean => folder !== null && projectOfFolder(projects, folder, host) !== null;

/** The Sessions page's search that opens the dialog for a ticket, in its project when known. */
export function ticketSessionSearch(key: string, title: string | null, projectId: string | null) {
  const ticket = typedTicketKey(key) ? key.trim() : undefined;
  return {
    new: true as const,
    ...(projectId ? { project: projectId } : {}),
    // A key the dialog cannot take as a ticket (#123) still names the session.
    ...(ticket ? { ticket } : { title: title ? `${key} ${title}` : key }),
  };
}
