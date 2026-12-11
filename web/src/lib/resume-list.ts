// The New session dialog's Resume tab, as plain data: which of Claude Code's sessions it lists for
// the project chosen at the top of the dialog (one project's, every project's grouped by project,
// or one folder's), what a search finds (titles, summary, first prompt, ticket key, id or its
// start, folder and worktree names, project, branch), the matches in other projects when the
// chosen one has none, the sessions held back and why, the totals of the rows not listed yet,
// whether the one chosen stays chosen as the search changes, what Enter does on it and what the
// note under the list says of it. The sessions come from the server (src/core/resumable.ts), the
// latest worked in first.
import type {
  HostedResumable,
  HostedResumableHeld,
  HostedResumableMatch,
  HostedResumableSearchResponse,
  HostedState,
} from '@shared/types';
import { TERMINAL } from './glossary-terminal';
import { shortPath } from './hosted';
import { folderSlug, startOf, worktreeNameOf, worktreePath } from './new-session';
import { whereFull } from './where-running';

/** The most matches the server's search sends at once (GET .../resumable/search). */
export const SEARCH_MAX = 200;

/** Which sessions the tab lists: one project's, every project's, or one folder's. */
export type ResumeScope =
  | { kind: 'project'; id: string }
  | { kind: 'all' }
  | { kind: 'folder'; path: string | null };

const inside = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder.replace(/\/+$/, '')}/`);

const baseName = (path: string | null | undefined) =>
  path?.replace(/\/+$/, '').split('/').pop() || null;

/** Whether a session belongs to the scope: its project, or a folder holding where it worked. */
export function inScope(s: HostedResumable, scope: ResumeScope): boolean {
  if (scope.kind === 'all') return true;
  if (scope.kind === 'project') return s.projectId === scope.id;
  const folder = scope.path;
  return !!folder && [s.cwd, s.gone].some((path) => !!path && inside(path, folder));
}

/** Text that reads as a Claude session id or its start: eight hex digits or more. */
export const idLike = (text: string): boolean => /^[0-9a-f]{8}[0-9a-f-]{0,28}$/i.test(text.trim());

/** The words of a search, in lower case. */
export const searchWords = (query: string): string[] =>
  query.toLowerCase().split(/\s+/).filter(Boolean);

/** Everything a session is found by, in lower case. */
function haystack(s: HostedResumable): string {
  return [
    ...s.names,
    s.summary,
    s.firstPrompt,
    s.ticket,
    s.project,
    baseName(s.cwd),
    s.worktree,
    baseName(s.gone),
    s.branch,
    s.id,
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
}

/** Whether every word of a search is in what the session is found by. */
export function matches(s: HostedResumable, words: readonly string[]): boolean {
  if (words.length === 0) return true;
  const text = haystack(s);
  return words.every((w) => text.includes(w));
}

/** The sessions an id or its start names, any project, held back or not. */
export function byId(sessions: readonly HostedResumable[], query: string): HostedResumable[] {
  const wanted = query.trim().toLowerCase();
  if (!idLike(wanted)) return [];
  return sessions.filter((s) => s.id.toLowerCase().startsWith(wanted));
}

/**
 * The title a session is listed by: its fullest name (the longest; none made from its folder's
 * name, which says nothing of it), else its summary, else the start of its first prompt, else its
 * worktree's or folder's name (none when that is only its ticket's worktree). Without its ticket's
 * key in front, which is shown on its own.
 */
export function resumableTitle(s: HostedResumable): string {
  const folders = [baseName(s.cwd), s.worktree, baseName(s.gone), baseName(s.resumeIn)];
  const ticket = s.ticket?.trim() || null;
  const own = s.names
    .map((name) => name.trim())
    .filter((name) => name && !folders.some((f) => folderSlug(name, f)))
    .map((name) => {
      if (!ticket || !name.toUpperCase().startsWith(ticket.toUpperCase())) return name;
      const rest = name.slice(ticket.length);
      return /^[A-Za-z0-9]/.test(rest) ? name : rest.replace(/^[\s:–—-]+/, '');
    })
    .filter(Boolean)
    .reduce<string | null>(
      (best, name) => (!best || name.length > best.length ? name : best),
      null,
    );
  if (own) return own;
  const summary = s.summary?.trim();
  if (summary) return summary.replace(/\s+/g, ' ');
  const prompt = s.firstPrompt?.trim();
  if (prompt) return startOf(prompt, 80);
  const place = s.worktree ?? baseName(s.cwd);
  if (ticket) return place && place.toLowerCase() !== worktreeNameOf(ticket) ? place : '';
  return place || s.id.slice(0, 8);
}

export interface ResumeGroup {
  /** The project's id; null for the sessions of no project known. */
  projectId: string | null;
  project: string | null;
  sessions: HostedResumable[];
  /** All its sessions offered for the search typed, listed or not. */
  total: number;
}

export interface ResumeView {
  /** The sessions offered in the scope: one group, or one per project for every project's. */
  groups: ResumeGroup[];
  /** Where the server's search found each session listed, when it searched. */
  found: Map<string, HostedResumableMatch>;
  /** A search's matches in other projects, offered when the scope has none. */
  elsewhere: HostedResumable[];
  /**
   * The sessions held back, how many for each reason, the most first: a search's matches, every
   * project's; without a search, the scope's.
   */
  held: { reason: HostedResumableHeld; count: number }[];
  /** Those the list has, the latest first. */
  heldSessions: HostedResumable[];
  /** The scope's offered sessions not listed yet, past the limit. */
  more: number;
  /** How many of those the next "Show more" lists. */
  next: number;
  /** Every session the list has for the search: listed, past the limit, elsewhere, held back. */
  matched: Set<string>;
}

type Counts = NonNullable<HostedResumableSearchResponse['counts']>;

/** The server's count of a search's offered sessions in the scope; null where it cannot say. */
function offeredIn(counts: Counts, scope: ResumeScope): number | null {
  if (scope.kind === 'all') return counts.reduce((n, c) => n + c.offered, 0);
  if (scope.kind === 'project') return counts.find((c) => c.projectId === scope.id)?.offered ?? 0;
  return null;
}

/**
 * How many matches to ask the server for: the rows to list and, once it has said how many of the
 * ones it found are outside the scope or held back, that many more, so every row to list is sent
 * whatever ranks above it. At most SEARCH_MAX.
 */
export function searchSize(
  limit: number,
  scope: ResumeScope,
  searched: HostedResumableSearchResponse | null,
): number {
  const inScope = searched?.counts ? offeredIn(searched.counts, scope) : null;
  if (!searched || inScope === null || searched.total <= limit) {
    return Math.min(limit, SEARCH_MAX);
  }
  return Math.min(SEARCH_MAX, limit + searched.total - inScope);
}

/**
 * The tab's list for a scope and a search: the sessions offered (none held back), at most `limit`
 * of them, with each group's total and how many "Show more" (`step` at a time) lists next; with a
 * search, its matches in other projects when the scope has none; the sessions held back with why
 * (a search's, or without one the scope's). The server's search (`searched`, for this very query)
 * orders them best first, says where each was found and counts all it found; until it has
 * answered, the rows' own words are searched, the latest worked in first.
 */
export function resumeView(
  sessions: readonly HostedResumable[],
  scope: ResumeScope,
  query: string,
  limit = 100,
  searched: HostedResumableSearchResponse | null = null,
  step = 100,
): ResumeView {
  const words = searchWords(query);
  const found = new Map<string, HostedResumableMatch>();
  const answered = searched !== null && words.length > 0;
  let hits: HostedResumable[];
  if (searched && answered) {
    const byId = new Map(sessions.map((s) => [s.id, s]));
    hits = [];
    for (const m of searched.matches) {
      const s = byId.get(m.id);
      if (!s) continue;
      hits.push(s);
      found.set(m.id, m);
    }
  } else {
    hits = sessions.filter((s) => matches(s, words));
  }
  const offered = hits.filter((s) => s.held === null);
  const here = offered.filter((s) => inScope(s, scope));
  const shown = here.slice(0, limit);
  // The server counts all it found; without its count (no search, its answer not in yet, an older
  // server), the rows here are all there is, and for a folder, which it cannot count, what it did
  // not send may be.
  const counts = answered ? (searched?.counts ?? null) : null;
  const counted = counts ? offeredIn(counts, scope) : null;
  const unsent = answered && searched ? Math.max(0, searched.total - searched.matches.length) : 0;
  const total = Math.max(here.length, counted ?? here.length + unsent);
  const groups: ResumeGroup[] = [];
  if (scope.kind === 'all') {
    const byProject = new Map<string | null, ResumeGroup>();
    const inProject = new Map<string | null, number>();
    for (const s of here) inProject.set(s.projectId, (inProject.get(s.projectId) ?? 0) + 1);
    for (const s of shown) {
      const group = byProject.get(s.projectId) ?? {
        projectId: s.projectId,
        project: s.project,
        sessions: [],
        total: Math.max(
          inProject.get(s.projectId) ?? 0,
          counts?.find((c) => c.projectId === s.projectId)?.offered ?? 0,
        ),
      };
      group.sessions.push(s);
      byProject.set(s.projectId, group);
    }
    // Projects in the order of their first session; sessions of no project last.
    groups.push(
      ...[...byProject.values()].sort((a, b) => (a.projectId ? 0 : 1) - (b.projectId ? 0 : 1)),
    );
  } else if (shown.length > 0) {
    groups.push({
      projectId: scope.kind === 'project' ? scope.id : null,
      project: scope.kind === 'project' ? (shown[0]?.project ?? null) : null,
      sessions: shown,
      total,
    });
  }
  const elsewhere =
    words.length > 0 && here.length === 0 && (counted ?? 0) === 0 && scope.kind !== 'all'
      ? offered.filter((s) => !inScope(s, scope)).slice(0, limit)
      : [];
  const heldSessions =
    words.length > 0
      ? hits.filter((s) => s.held !== null)
      : sessions.filter((s) => s.held !== null && inScope(s, scope));
  const byReason = new Map<HostedResumableHeld, number>();
  const add = (reason: HostedResumableHeld, n: number) =>
    byReason.set(reason, (byReason.get(reason) ?? 0) + n);
  if (counts) for (const c of counts) for (const h of c.held) add(h.reason, h.count);
  else for (const s of heldSessions) if (s.held) add(s.held, 1);
  const held = [...byReason]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);
  const more = Math.max(0, total - shown.length);
  // What asking for more can list: the server sends SEARCH_MAX at most, those outside the scope
  // or held back among them.
  const room =
    answered && searched && counted !== null
      ? Math.max(0, SEARCH_MAX - (searched.total - counted) - shown.length)
      : more;
  return {
    groups,
    found,
    elsewhere,
    held,
    heldSessions,
    more,
    next: Math.min(step, more, room),
    matched: new Set([...here, ...elsewhere, ...heldSessions].map((s) => s.id)),
  };
}

/** Who is chosen, and the search typed when it was chosen. */
export interface ResumeChoice {
  id: string;
  query: string;
}

/**
 * Whether the session chosen stays chosen as the search changes: while the search it was chosen
 * with is still the one typed, or while the list has it.
 */
export function stillChosen(chosen: ResumeChoice, query: string, view: ResumeView): boolean {
  return chosen.query === query || view.matched.has(chosen.id);
}

/**
 * Why the one chosen is held back, every reason that holds: an archived one with nowhere to resume
 * (its folder gone, no checkout here) is both. None when it is offered.
 */
export function heldFacts(s: HostedResumable): HostedResumableHeld[] {
  if (!s.held) return [];
  if (s.held === 'archived' && !s.resumeIn) return ['archived', 'gone'];
  return [s.held];
}

/**
 * What Enter does on the session chosen: resume it where it resumes (or, its worktree gone, in a
 * new worktree on the branch that worktree had, when that is chosen), open it in Vitrine, or
 * nothing.
 */
export type ResumeAction =
  | { kind: 'resume'; cwd: string }
  | {
      kind: 'reopen';
      cwd: string;
      folder: string;
      name: string;
      branch: string;
    }
  | { kind: 'open'; hostedId: string }
  | { kind: 'none'; why: HostedResumableHeld };

export function resumeAction(s: HostedResumable, inNewWorktree = false): ResumeAction {
  if (s.held === 'hosted' && s.hostedId) return { kind: 'open', hostedId: s.hostedId };
  // Archived on the board is no reason not to resume it once it is asked for.
  if (s.held === null || s.held === 'archived') {
    const reopen = s.reopen;
    if (inNewWorktree && reopen) {
      return {
        kind: 'reopen',
        cwd: worktreePath(reopen.folder, reopen.name),
        folder: reopen.folder,
        name: reopen.name,
        branch: reopen.branch,
      };
    }
    if (s.resumeIn) return { kind: 'resume', cwd: s.resumeIn };
  }
  return { kind: 'none', why: s.held ?? 'gone' };
}

/**
 * The note under the list about the one chosen: where it resumes (and why there when its own
 * folder is gone), or why it cannot be, with what to do instead. Archived is said with where it
 * resumes; one open in Vitrine, by its state there (`hosted`, when known); one running in another
 * terminal that Vitrine has asleep, with what its page in Vitrine shows.
 */
export function resumeNote(
  s: HostedResumable,
  action: ResumeAction,
  hosted: HostedState | null = null,
): string {
  if (action.kind === 'open') return TERMINAL.heldWhy('hosted', hosted);
  if (action.kind === 'none') {
    const facts = heldFacts(s);
    const why = (facts.length > 0 ? facts : [action.why])
      .map((r) =>
        r === 'running' ? TERMINAL.heldRunning(whereFull(s.liveWhere)) : TERMINAL.heldWhy(r),
      )
      .join(' ');
    return s.held === 'running' && s.hostedId ? `${why} ${TERMINAL.runningHostedNote}` : why;
  }
  const branch = s.resumeBranch ?? null;
  const goneWorktree =
    s.gone && s.worktree && s.gone.endsWith(`/${s.worktree}`) ? s.worktree : null;
  const where =
    action.kind === 'reopen'
      ? TERMINAL.resumeReopen(action.name, action.branch, shortPath(action.cwd))
      : goneWorktree
        ? TERMINAL.resumeGoneWorktree(goneWorktree, shortPath(action.cwd), branch)
        : s.gone
          ? TERMINAL.resumeGoneFolder(shortPath(s.gone), shortPath(action.cwd), branch)
          : TERMINAL.resumeIn(shortPath(action.cwd));
  return s.held === 'archived' ? `${TERMINAL.heldWhy('archived')} ${where}` : where;
}

/** The scope the tab starts on and keeps: the project chosen above, every project, a folder. */
export function resumeScope(
  mode: 'project' | 'other' | 'github' | 'all',
  projectId: string | null,
  folder: string | null,
): ResumeScope {
  if (mode === 'other') return { kind: 'folder', path: folder };
  if (mode === 'project' && projectId) return { kind: 'project', id: projectId };
  return { kind: 'all' };
}
