// The New session dialog's defaults, worked out from what the place it was opened from knows (a
// project heading, a row, a ticket, a board session) and from what the server says of the
// project: which project, where in it (its folder, one of its worktrees, a new worktree), the
// worktree a ticket already has, the title a ticket gives, the worktree name a ticket key gives,
// and whether to trust the folder; the worktrees and tickets in the order the dialog lists them.
// The Resume tab's list is in resume-list.ts.
import { insideFolder as inside, type WhereChoice } from '@shared/start-where';
import { oneLine } from '@shared/ticket-start';
import type {
  HostedSession,
  HostedTicket,
  HostedWorktree,
  ProjectSummary,
  WorkItemRef,
} from '@shared/types';

export {
  defaultWhere,
  ticketWhere,
  ticketWorktrees,
  type WhereChoice,
  type WhereKind,
  worktreeNameOf,
} from '@shared/start-where';

/** What an entry point knows when it opens the dialog; every part optional. */
export interface NewSessionSeed {
  /** A project, by id. */
  project?: string | null;
  /** A folder: a project's own, one of its worktrees, or any other. */
  folder?: string | null;
  /** A ticket key: PRJ-1501, or #1526 for an issue known by its number. */
  ticket?: string | null;
  /** The ticket's own title, for as long as the project's tickets are not loaded (or lack it). */
  ticketTitle?: string | null;
  /** The ticket's page at its tracker, when the page that opens the dialog knows it. */
  ticketUrl?: string | null;
  title?: string | null;
  /** The team it starts in, by id (docs/teams.md). */
  team?: string | null;
  /** A Claude session to resume, by id: the dialog opens on Resume. */
  resume?: string | null;
  /** github: the dialog opens on a repository to clone from GitHub. */
  from?: 'github' | null;
  /**
   * The first prompt, written for the new session (the helper's proposal). Passed in place, never
   * in the address.
   */
  prompt?: string | null;
}

/** Claude Code's place and branch for a worktree named `name` (see src/core/start.ts). */
export const worktreePath = (folder: string, name: string) =>
  `${folder.replace(/\/+$/, '')}/.claude/worktrees/${name}`;
export const worktreeBranch = (name: string) => `worktree-${name}`;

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
 * was given, else none for a ticket whose project is not known (never a guess), else the open
 * session's, else the one project the list is filtered to, else the most recently used. Null when
 * no project can start a session here.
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
  if (seed.ticket) return null;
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
 * The project a ticket's dialog opens on: the work item's own project, else the one project every
 * session working on it ran in, else (none working on it) the one every session mentioning it ran
 * in; null when that cannot be told (none, or several).
 */
export function projectOfTicket(
  itemProject: string | null | undefined,
  sessionProjects: readonly (string | null | undefined)[],
  mentionProjects: readonly (string | null | undefined)[] = [],
): string | null {
  if (itemProject) return itemProject;
  const known = (list: readonly (string | null | undefined)[]) =>
    new Set(list.filter((p): p is string => !!p));
  const working = known(sessionProjects);
  const found = working.size > 0 ? working : known(mentionProjects);
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

/** The worktrees Claude Code's subagents leave behind (agent-a5007411aae5fb55b). */
export const isAgentWorktree = (name: string) => /^agent-[0-9a-f]{6,}$/i.test(name);

/**
 * The existing worktrees as the dialog lists them: the most recently used first (those never used
 * by name), the ones subagents left behind apart, last.
 */
export function orderWorktrees<T extends Pick<HostedWorktree, 'name' | 'usedAt'>>(
  worktrees: readonly T[],
): { mine: T[]; agents: T[] } {
  const sorted = [...worktrees].sort(
    (a, b) =>
      (b.usedAt ?? 0) - (a.usedAt ?? 0) ||
      a.name.localeCompare(b.name, undefined, { numeric: true }),
  );
  return {
    mine: sorted.filter((w) => !isAgentWorktree(w.name)),
    agents: sorted.filter((w) => isAgentWorktree(w.name)),
  };
}

/** A session Vitrine runs, or keeps asleep, in a folder or a folder in it; the latest active first. */
export function sessionIn(
  hosted: readonly HostedSession[],
  folder: string | null,
): HostedSession | null {
  if (!folder) return null;
  return (
    hosted
      .filter((s) => (s.state === 'running' || s.state === 'sleeping') && inside(s.cwd, folder))
      .sort((a, b) => (b.activeAt ?? b.updatedAt) - (a.activeAt ?? a.updatedAt))[0] ?? null
  );
}

/**
 * The session to open rather than start another: the one Vitrine runs, or keeps asleep, in the
 * worktree chosen (the owner works one session per ticket). Null when starting is what to do.
 */
export function sessionToOpen(
  hosted: readonly HostedSession[],
  where: WhereChoice | null,
): HostedSession | null {
  return where?.kind === 'worktree' ? sessionIn(hosted, where.worktree) : null;
}

/**
 * What Enter (the primary action) does on the New tab: open the session the worktree chosen has;
 * start another there (asked for, or once anything is typed for one, which is never dropped);
 * else start one, in a new worktree or where chosen.
 */
export type NewAction = 'open' | 'another' | 'start' | 'new-worktree';

export function newAction({
  here,
  where,
  another,
  typed,
}: {
  /** The session the worktree chosen has (sessionToOpen). */
  here: HostedSession | null;
  where: WhereChoice | null;
  /** Start another here was chosen. */
  another: boolean;
  /** Something is typed for a new session (typedForNew). */
  typed: boolean;
}): NewAction {
  if (here) return another || typed ? 'another' : 'open';
  return where?.kind === 'new' ? 'new-worktree' : 'start';
}

/**
 * Whether the person typed anything only a new session takes: a first prompt, or a title of their
 * own (not the one the dialog was opened with).
 */
export const typedForNew = (
  prompt: string,
  titleTyped: string | null,
  seedTitle: string | null | undefined,
): boolean =>
  prompt.trim() !== '' ||
  (titleTyped !== null && titleTyped.trim() !== '' && titleTyped !== (seedTitle ?? null));

/** A ticket key in a text as a word of its own, any case (PRJ-1501, not PRJ-15010 or XPRJ-1501). */
const keyWord = (text: string, key: string) => {
  const lower = text.toLowerCase();
  const wanted = key.trim().toLowerCase();
  if (!wanted) return false;
  for (let at = lower.indexOf(wanted); at >= 0; at = lower.indexOf(wanted, at + 1)) {
    const before = text[at - 1];
    const after = text[at + wanted.length];
    if (!(before && /[A-Za-z0-9]/.test(before)) && !(after && /[A-Za-z0-9]/.test(after))) {
      return true;
    }
  }
  return false;
};

/**
 * A session's title from its ticket: "KEY Title", or the key alone; a title that names the key
 * already (one taken whole from a session naming two tickets) as it is.
 */
export const ticketTitle = (key: string, title: string | null | undefined): string => {
  const text = oneLine(title ?? '', 200);
  if (!text) return key;
  return keyWord(text, key) ? text : `${key} ${text}`;
};

/** The ticket a key names among the project's: by its key or by another key of the same issue. */
export function findTicket<T extends Pick<HostedTicket, 'key' | 'aliases'>>(
  tickets: readonly T[],
  key: string | null | undefined,
): T | undefined {
  const wanted = key?.trim().toUpperCase();
  if (!wanted) return undefined;
  return (
    tickets.find((t) => t.key.toUpperCase() === wanted) ??
    tickets.find((t) => (t.aliases ?? []).some((a) => a.toUpperCase() === wanted))
  );
}

/** The key prefix most of the project's tickets have (PRJ for PRJ-1501); null when none does. */
export function keyPrefixOf(tickets: readonly Pick<HostedTicket, 'key'>[]): string | null {
  const counts = new Map<string, number>();
  for (const t of tickets) {
    const key = typedTicketKey(t.key);
    if (!key) continue;
    const prefix = key.slice(0, key.lastIndexOf('-'));
    counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [prefix, n] of counts) if (!best || n > (counts.get(best) ?? 0)) best = prefix;
  return best;
}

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

/** A part of the ticket list: open, state not known, done; null for the one plain list. */
export type TicketGroup = 'open' | 'unknown' | 'done' | null;

/**
 * The tickets in the parts the dialog shows, each in the order given (most recently active):
 * open ones first, those whose state is not known, then done ones, where any state is known;
 * else one plain list, labelled nothing.
 */
export function ticketGroups<T extends Pick<HostedTicket, 'stateCategory'>>(
  tickets: readonly T[],
): { group: TicketGroup; tickets: T[] }[] {
  if (tickets.every((t) => t.stateCategory === null)) {
    return tickets.length ? [{ group: null, tickets: [...tickets] }] : [];
  }
  const parts: { group: Exclude<TicketGroup, null>; tickets: T[] }[] = [
    {
      group: 'open',
      tickets: tickets.filter(
        (t) => t.stateCategory === 'todo' || t.stateCategory === 'in_progress',
      ),
    },
    { group: 'unknown', tickets: tickets.filter((t) => t.stateCategory === null) },
    { group: 'done', tickets: tickets.filter((t) => t.stateCategory === 'done') },
  ];
  return parts.filter((p) => p.tickets.length > 0);
}

/** The start of a text on one line, cut after a word with an ellipsis when longer than `max`. */
export function startOf(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.–—-]+$/, '')}…`;
}

/**
 * A name made up from a folder's: the folder's own, or it with a short generated suffix
 * (recipebox-cc, work-6d, notes-01), in any case. It says nothing of the session.
 */
export function folderSlug(name: string, folder: string | null): boolean {
  if (!folder) return false;
  const own = name.trim().toLowerCase();
  const base = folder.toLowerCase();
  if (own === base) return true;
  return own.startsWith(base) && /^[-_.][0-9a-f]{1,4}$/.test(own.slice(base.length));
}

/** Whether the folder trust answer is ticked at first: when a known project holds the folder. */
export const trustByDefault = (
  folder: string | null,
  projects: readonly ProjectSummary[],
  host: string | null,
): boolean => folder !== null && projectOfFolder(projects, folder, host) !== null;

/**
 * Whether the New tab still lacks its one required field, the folder to start in: no project
 * chosen, or no path typed for another folder. The dialog opens on that field then, and says so
 * beside Start session.
 */
export const needsPlace = (
  mode: 'project' | 'other' | 'github' | 'all',
  project: boolean,
  path: string,
): boolean => (mode === 'project' ? !project : mode === 'other' && !path.trim());

/** What a ticket's (or work item's) page opens the dialog with: its project when known, the ticket. */
export function ticketSeed(
  key: string,
  title: string | null,
  projectId: string | null,
  url: string | null = null,
): NewSessionSeed {
  return {
    ...(projectId ? { project: projectId } : {}),
    ticket: key.trim(),
    ...(title?.trim() ? { ticketTitle: title.trim() } : {}),
    ...(url?.trim() ? { ticketUrl: url.trim() } : {}),
  };
}

/**
 * Whether the folder field says why no session starts in the path typed: not while the folders
 * offered go on from it (~/Work/vit, on its way to ~/Work/vitrine), nor while typing goes on; once
 * typing has paused with nothing offered, or once the field is left.
 */
export function folderProblemShown({
  problem,
  typed,
  offered,
  paused,
  left,
}: {
  /** The server's answer for the path typed; null when a session can start there. */
  problem: string | null;
  typed: string;
  /** The folders offered for what is typed; null while they are being asked for. */
  offered: number | null;
  /** Typing has paused. */
  paused: boolean;
  /** The field has lost the focus since the path was typed. */
  left: boolean;
}): boolean {
  if (!problem || !typed.trim()) return false;
  if (left) return true;
  return paused && offered === 0;
}
