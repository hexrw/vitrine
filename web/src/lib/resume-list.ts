// The New session dialog's Resume tab, as plain data: which of Claude Code's sessions it lists for
// the project chosen at the top of the dialog (one project's, every project's grouped by project,
// or one folder's), what a search finds (titles, summary, first prompt, ticket key, id or its
// start, folder and worktree names, project, branch), the matches in other projects when the
// chosen one has none, the matches held back and why, and what Enter does on the one chosen.
// The sessions come from the server (src/core/resumable.ts), the latest worked in first.
import type {
  HostedResumable,
  HostedResumableHeld,
  HostedResumableMatch,
  HostedResumableSearchResponse,
} from '@shared/types';
import { folderSlug, startOf, worktreeNameOf, worktreePath } from './new-session';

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
}

export interface ResumeView {
  /** The sessions offered in the scope: one group, or one per project for every project's. */
  groups: ResumeGroup[];
  /** Where the server's search found each session listed, when it searched. */
  found: Map<string, HostedResumableMatch>;
  /** A search's matches in other projects, offered when the scope has none. */
  elsewhere: HostedResumable[];
  /** A search's matches held back, every project's, how many for each reason, the most first. */
  held: { reason: HostedResumableHeld; count: number }[];
  /** Those matches themselves, the latest first. */
  heldSessions: HostedResumable[];
  /** Offered rows left out past the limit (a search finds them). */
  more: number;
}

/**
 * The tab's list for a scope and a search: the sessions offered (none held back), at most `limit`
 * of them; with a search, its matches in other projects when the scope has none, and the matches
 * held back with why. The server's search (`searched`, for this very query) orders them best first
 * and says where each was found; until it has answered, the rows' own words are searched, the
 * latest worked in first.
 */
export function resumeView(
  sessions: readonly HostedResumable[],
  scope: ResumeScope,
  query: string,
  limit = 100,
  searched: HostedResumableSearchResponse | null = null,
): ResumeView {
  const words = searchWords(query);
  const found = new Map<string, HostedResumableMatch>();
  let hits: HostedResumable[];
  if (searched && words.length > 0) {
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
  const groups: ResumeGroup[] = [];
  if (scope.kind === 'all') {
    const byProject = new Map<string | null, ResumeGroup>();
    for (const s of shown) {
      const group = byProject.get(s.projectId) ?? {
        projectId: s.projectId,
        project: s.project,
        sessions: [],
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
    });
  }
  const elsewhere =
    words.length > 0 && here.length === 0 && scope.kind !== 'all'
      ? offered.filter((s) => !inScope(s, scope)).slice(0, limit)
      : [];
  const heldSessions = words.length > 0 ? hits.filter((s) => s.held !== null) : [];
  const counts = new Map<HostedResumableHeld, number>();
  for (const s of heldSessions) {
    if (s.held) counts.set(s.held, (counts.get(s.held) ?? 0) + 1);
  }
  const held = [...counts]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);
  // The server found more than it sent: asking for more shows them.
  const unsent = searched && words.length > 0 ? searched.total - searched.matches.length : 0;
  return {
    groups,
    found,
    elsewhere,
    held,
    heldSessions,
    more: Math.max(0, here.length - shown.length) + Math.max(0, unsent),
  };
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
