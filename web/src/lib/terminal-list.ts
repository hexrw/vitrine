// The Sessions page's list: which sessions show (the filters), in what order, under which group
// heading, which are new since the owner last looked, where the keys go next, and how the view is
// remembered. Plain data in, plain data out; loaded with the Sessions page only.
import { blockedLine } from '@shared/blocked-words';
import { projectKeyOf } from '@shared/map-regions';
import type { HostedSession, TeamBrief, WorkItemRef } from '@shared/types';
import { cacheAlive, compareCache } from './cache';
import { formatDate } from './format';
import { NEEDS_YOU } from './glossary';
import { TEAM } from './glossary-team';
import { TERMINAL } from './glossary-terminal';
import { blockerNow, folderName, hostedLook, hostedTitle, waitingWords } from './hosted';
import {
  archivedWords,
  DEFAULT_LIMITS,
  isArchived,
  type LifecycleLimits,
  restartWords,
  sleepWhy,
  wakeWords,
} from './lifecycle';
import type { SessionFolder } from './session-groups';
import { throughSdk } from './session-kind';
import { spanWords } from './slot';
import { inOrder, isLead, leadFirst, type TeamHead, teamHead, teamKey } from './team';
import { whereShort } from './where-running';

/**
 * What a row's state is, as the filters and the state groups name it, most urgent first.
 * elsewhere: it does not run here while its Claude session runs in another process (where-running.ts).
 * sleeping: it does not run, however it came to stop (a rule, the owner, a restart, Claude
 * exiting); opening it resumes it. Archived sessions are a filter of their own (QuickFilter).
 */
export type StateKey = 'needs' | 'working' | 'idle' | 'elsewhere' | 'sleeping';
export const STATE_KEYS: readonly StateKey[] = [
  'needs',
  'working',
  'idle',
  'elsewhere',
  'sleeping',
];

export function stateOf(s: HostedSession): StateKey {
  // Blocked outranks working, resting and sleeping: it waits on the owner.
  if (blockerNow(s)) return 'needs';
  if (s.state !== 'running' && s.liveElsewhere) return 'elsewhere';
  if (s.state !== 'running') return 'sleeping';
  if (hostedLook(s).needsYou) return 'needs';
  return s.status === 'idle' ? 'idle' : 'working';
}

/** ticket: sessions of one ticket key under one heading, those without one under No ticket, last. */
export type Grouping = 'project' | 'state' | 'ticket' | 'none';
export const GROUPINGS: readonly Grouping[] = ['project', 'state', 'ticket', 'none'];

/**
 * attention: what needs you first, then what runs here, then the latest activity. cache: the
 * caches closest to expiring first (see compareCache). manual: the owner's own order.
 */
export type Ordering = 'attention' | 'active' | 'cache' | 'name' | 'created' | 'manual';
export const ORDERINGS: readonly Ordering[] = [
  'attention',
  'active',
  'cache',
  'name',
  'created',
  'manual',
];

/**
 * The quick filter over the list's top, on top of the others: every session, those that run
 * here (whatever Claude is doing in them), those that need the owner, or the archived ones, which
 * no other value lists.
 */
export type QuickFilter = 'all' | 'running' | 'needs' | 'archived';
export const QUICK_FILTERS: readonly QuickFilter[] = ['all', 'running', 'needs', 'archived'];

export interface TerminalFilters {
  /** Group keys of projects (projectKey); none: every project. */
  projects: string[];
  /** None: every state. */
  states: StateKey[];
  query: string;
  quick: QuickFilter;
  /** Only the sessions whose cache is alive. Optional: views stored before it have none. */
  cache?: boolean;
  /** Only those that run through the Agent SDK. Optional likewise. */
  noTerminal?: boolean;
  /** Only the long-living ones (docs/long-living.md). Optional likewise. */
  long?: boolean;
  /**
   * One computer's sessions: `here`, or a linked one's id (lib/computers.ts ComputerFilter); absent:
   * every computer's. The page applies it, over the sessions of all of them.
   */
  computer?: string;
  /** One team's sessions, by its id, or NO_TEAM: those in none; absent: every session. */
  team?: string;
}

/** The team filter's word for the sessions in no team (a team's id is never it). */
export const NO_TEAM = 'none';

export interface TerminalView {
  group: Grouping;
  order: Ordering;
  filters: TerminalFilters;
  /** Group keys (groupKey) the owner folded, whatever the grouping. */
  collapsed: string[];
  /**
   * Off: the sessions of teams stand under their projects. Absent: each team has a heading of its
   * own, before them.
   */
  teamsFirst?: false;
}

/** Every filter off. The team's is named, so laid over others (Clear filters) it goes too. */
export const NO_FILTERS: TerminalFilters = {
  projects: [],
  states: [],
  query: '',
  quick: 'all',
  cache: false,
  noTerminal: false,
  long: false,
  team: undefined,
};
export const DEFAULT_VIEW: TerminalView = {
  group: 'project',
  order: 'attention',
  filters: NO_FILTERS,
  collapsed: [],
};

// ------------------------------------------------------------------ projects

/** Its project's key: the project's id, else its folder's name (no known project holds it). */
export const projectKey = (s: Pick<HostedSession, 'project' | 'cwd'>): string =>
  projectKeyOf(s.project?.id, s.cwd);

export const projectLabel = (s: Pick<HostedSession, 'project' | 'cwd'>): string =>
  s.project?.name ?? folderName(s.cwd);

export interface Choice<K extends string = string> {
  key: K;
  label: string;
  /** Sessions it holds, filters aside. */
  count: number;
  /** Of them, those that need the owner. */
  needs: number;
}

/** Every project the sessions run in, with counts: most sessions first, then by name. Archived ones are not counted. */
export function projectChoices(sessions: readonly HostedSession[]): Choice[] {
  const byKey = new Map<string, Choice>();
  for (const s of sessions) {
    if (isArchived(s)) continue;
    const key = projectKey(s);
    const choice = byKey.get(key) ?? { key, label: projectLabel(s), count: 0, needs: 0 };
    choice.count++;
    if (stateOf(s) === 'needs') choice.needs++;
    byKey.set(key, choice);
  }
  return [...byKey.values()].sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label, undefined, { numeric: true }),
  );
}

/**
 * What the filter by team offers: in no team, then each team in the owner's order, with how many
 * sessions each has. Archived ones are not counted.
 */
export function teamChoicesOf(
  sessions: readonly HostedSession[],
  teams: readonly TeamBrief[],
): { key: string; label: string; count: number }[] {
  const live = sessions.filter((s) => !isArchived(s));
  const count = (key: string) => live.filter((s) => (s.team?.id ?? NO_TEAM) === key).length;
  return [
    { key: NO_TEAM, label: TEAM.inNone, count: count(NO_TEAM) },
    ...inOrder(teams).map((t) => ({ key: t.id, label: t.name, count: count(t.id) })),
  ];
}

/** Each state with its count, in STATE_KEYS order (empty ones too); archived ones are not counted. */
export function stateChoices(
  sessions: readonly HostedSession[],
  label: Record<StateKey, string>,
): Choice<StateKey>[] {
  const counts = new Map<StateKey, number>();
  for (const s of sessions) {
    if (!isArchived(s)) counts.set(stateOf(s), (counts.get(stateOf(s)) ?? 0) + 1);
  }
  return STATE_KEYS.map((key) => {
    const count = counts.get(key) ?? 0;
    return { key, label: label[key], count, needs: key === 'needs' ? count : 0 };
  });
}

// ------------------------------------------------------------------- filters

export const hasFilters = (f: TerminalFilters): boolean =>
  f.projects.length > 0 ||
  f.states.length > 0 ||
  f.query.trim() !== '' ||
  f.quick !== 'all' ||
  f.cache === true ||
  f.noTerminal === true ||
  f.long === true ||
  f.computer !== undefined ||
  f.team !== undefined;

/** How many sessions are long-living. */
export const longCount = (sessions: readonly HostedSession[]): number =>
  sessions.filter((s) => s.long).length;

/** How many sessions' caches are alive at `now`. */
export const aliveCount = (sessions: readonly HostedSession[], now = Date.now()): number =>
  sessions.filter((s) => cacheAlive(s.cache, now)).length;

/**
 * The Filters menu's entry for sessions without a terminal: how many there are, or null for no
 * entry. It is there while one exists, a new one could be made (`on`, the setting sdkSessions), or
 * it is ticked, so that it can always be taken off.
 */
export function noTerminalChoice(
  sessions: readonly HostedSession[],
  filters: TerminalFilters,
  on: boolean,
): number | null {
  const count = sessions.filter(throughSdk).length;
  return count > 0 || on || filters.noTerminal === true ? count : null;
}

/** Whether a session passes the quick filter: archived ones pass only Archived, which passes nothing else. */
export function inQuick(s: HostedSession, quick: QuickFilter): boolean {
  if (quick === 'archived' || isArchived(s)) return quick === 'archived' && isArchived(s);
  if (quick === 'running') return s.state === 'running';
  if (quick === 'needs') return stateOf(s) === 'needs';
  return true;
}

/** How many sessions each quick filter lets through, the other filters aside. */
export function quickCounts(sessions: readonly HostedSession[]): Record<QuickFilter, number> {
  const counts: Record<QuickFilter, number> = { all: 0, running: 0, needs: 0, archived: 0 };
  for (const s of sessions) for (const q of QUICK_FILTERS) if (inQuick(s, q)) counts[q]++;
  return counts;
}

/** The words a row is found by: its titles, folder, tickets and project. */
function rowText(s: HostedSession): string {
  return [hostedTitle(s), s.title, s.claudeTitle, s.cwd, ...(s.tickets ?? []), projectLabel(s)]
    .filter((v): v is string => Boolean(v))
    .join('\n')
    .toLowerCase();
}

/**
 * The sessions the filters let through, in their order: every word typed must be found. Whether a
 * cache is alive is judged at `now`.
 */
export function filterSessions(
  sessions: readonly HostedSession[],
  filters: TerminalFilters,
  now = Date.now(),
): HostedSession[] {
  const words = filters.query.toLowerCase().split(/\s+/).filter(Boolean);
  const projects = new Set(filters.projects);
  const states = new Set(filters.states);
  return sessions.filter(
    (s) =>
      inQuick(s, filters.quick) &&
      (projects.size === 0 || projects.has(projectKey(s))) &&
      (states.size === 0 || states.has(stateOf(s))) &&
      (!filters.cache || cacheAlive(s.cache, now)) &&
      (!filters.noTerminal || throughSdk(s)) &&
      (!filters.long || Boolean(s.long)) &&
      (filters.team === undefined || (s.team?.id ?? NO_TEAM) === filters.team) &&
      (words.length === 0 || words.every((w) => rowText(s).includes(w))),
  );
}

// --------------------------------------------------------------------- order

/** When it last did something (the server's activeAt; an older server's record has its own times). */
export const activeAtOf = (s: HostedSession): number =>
  s.activeAt ?? (Math.max(s.startedAt ?? 0, s.exitedAt ?? 0, s.promptedAt ?? 0) || s.createdAt);

const byPosition = (a: HostedSession, b: HostedSession) =>
  a.position - b.position || a.createdAt - b.createdAt;
const byName = (a: HostedSession, b: HostedSession) =>
  hostedTitle(a).localeCompare(hostedTitle(b), undefined, { numeric: true, sensitivity: 'base' });
const byActivity = (a: HostedSession, b: HostedSession) => activeAtOf(b) - activeAtOf(a);
const needsFirst = (a: HostedSession, b: HostedSession) =>
  Number(stateOf(b) === 'needs') - Number(stateOf(a) === 'needs');
const runningFirst = (a: HostedSession, b: HostedSession) =>
  Number(b.state === 'running') - Number(a.state === 'running');

/** The sessions in `order`; the cache order judges what is alive at `now`. */
export function sortSessions(
  sessions: readonly HostedSession[],
  order: Ordering,
  now = Date.now(),
): HostedSession[] {
  const compare: Record<Ordering, (a: HostedSession, b: HostedSession) => number> = {
    attention: (a, b) =>
      needsFirst(a, b) || runningFirst(a, b) || byActivity(a, b) || byPosition(a, b),
    active: (a, b) => byActivity(a, b) || byPosition(a, b),
    cache: (a, b) => compareCache(a.cache, b.cache, now) || byActivity(a, b) || byPosition(a, b),
    name: (a, b) => byName(a, b) || byPosition(a, b),
    created: (a, b) => b.createdAt - a.createdAt || byPosition(a, b),
    manual: byPosition,
  };
  return [...sessions].sort(compare[order]);
}

// -------------------------------------------------------------------- groups

export interface TerminalGroup {
  /**
   * team:<id>, p:<project id>, f:<folder name>, s:<state>, t:<ticket key> (`t:` for none), "all",
   * or NEEDS_KEY.
   */
  key: string;
  label: string;
  /** In the list's order. */
  sessions: HostedSession[];
  needs: number;
  collapsed: boolean;
  /**
   * By project, once it has groups of the owner's (lib/session-groups.ts): its rows in none, shown
   * first, then its groups with theirs. Absent: every row right under the heading, as before.
   */
  loose?: HostedSession[];
  folders?: SessionFolder[];
  /** A team's heading: the team and what its heading counts. */
  team?: TeamHead;
}

/** The teams the list has headings for, and whether a filter or a search narrows it. */
export interface ListTeams {
  teams: readonly TeamBrief[];
  filtering: boolean;
}

/** A session's ticket, as the board knows it: its Claude session's own first; null for none. */
export const ticketOf = (s: Pick<HostedSession, 'tickets'>): string | null =>
  s.tickets?.find((t) => t.trim() !== '')?.trim() ?? null;

/** The group of the sessions with no ticket, under No ticket. */
export const NO_TICKET = 't:';

/** The key of the group a session comes under. */
export function groupKeyOf(s: HostedSession, grouping: Grouping): string {
  if (grouping === 'none') return 'all';
  if (grouping === 'state') return `s:${stateOf(s)}`;
  if (grouping === 'ticket') return `t:${ticketOf(s) ?? ''}`;
  return projectKey(s);
}

/** The tickets' titles the board's cards know, by key, for the Ticket grouping's headings. */
export function ticketTitles(
  cards: readonly { workItems?: readonly Pick<WorkItemRef, 'key' | 'title'>[] }[],
): Map<string, string> {
  const titles = new Map<string, string>();
  for (const card of cards) {
    for (const w of card.workItems ?? []) {
      const key = w.key.trim();
      if (key && w.title && !titles.has(key)) titles.set(key, w.title);
    }
  }
  return titles;
}

/** A Ticket heading: the key, and the ticket's title when the board knows it. */
function ticketLabel(key: string, titles: ReadonlyMap<string, string>): string {
  const ticket = key.slice(2);
  if (!ticket) return TERMINAL.noTicket;
  const title = titles.get(ticket);
  return title ? TERMINAL.ticketGroup(ticket, title) : ticket;
}

/** The group of the sessions that ask the owner something now: first, whatever the grouping. */
export const NEEDS_KEY = 'needs';

/**
 * Whether a row has no place of its own to drag to, in the owner's order too: what needs the owner
 * stands by its wait, and a lead on top of its team.
 */
export function staysPut(headings: readonly TerminalGroup[], id: string): boolean {
  const heading = headings.find((h) => h.sessions.some((s) => s.id === id));
  if (heading?.key === NEEDS_KEY) return true;
  return heading?.team !== undefined && heading.sessions.some((s) => s.id === id && isLead(s));
}

/** Since when a session has waited on the owner, as far as is known. */
const waitsSince = (s: HostedSession): number => s.statusAt ?? activeAtOf(s);

/**
 * A heading per team, in the owner's order, its lead's row first. What needs the owner stands above
 * them and not again here, though the heading counts it. A team none of whose sessions the list
 * lets through has no heading, but one just made does: it waits for sessions.
 */
function teamGroups(
  sorted: readonly HostedSession[],
  { teams, filtering }: ListTeams,
  folded: ReadonlySet<string>,
): TerminalGroup[] {
  return inOrder(teams).flatMap((team): TerminalGroup[] => {
    const mine = sorted.filter((s) => s.team?.id === team.id);
    if (mine.length === 0 && (team.members > 0 || filtering)) return [];
    const key = teamKey(team.id);
    return [
      {
        key,
        label: team.name,
        sessions: leadFirst(mine.filter((s) => stateOf(s) !== 'needs')),
        needs: 0,
        collapsed: folded.has(key),
        team: teamHead(team, mine),
      },
    ];
  });
}

/**
 * The sorted sessions under their headings: what needs the owner first, the longest wait on top, and
 * not again below; then each team's, when `teams` are given; then the rest. By project or ticket, a
 * group comes where its first session does (by name, groups go by name), and by ticket No ticket
 * comes last; by state, most urgent first. Not grouped: one group, "all", which never folds.
 * `titles`: the tickets' titles (ticketTitles), for the Ticket headings.
 */
export function groupSessions(
  sorted: readonly HostedSession[],
  grouping: Grouping,
  order: Ordering,
  collapsed: readonly string[],
  stateLabel: Record<StateKey, string>,
  titles: ReadonlyMap<string, string> = new Map(),
  teams?: ListTeams,
): TerminalGroup[] {
  const folded = new Set(collapsed);
  const make = (key: string, label: string, list: HostedSession[]): TerminalGroup => ({
    key,
    label,
    sessions: list,
    needs: list.filter((s) => stateOf(s) === 'needs').length,
    collapsed: grouping !== 'none' && folded.has(key),
  });
  const asking = sorted.filter((s) => stateOf(s) === 'needs');
  // The longest wait first, whatever the order: that is what this group is for.
  const needs: TerminalGroup[] =
    asking.length === 0
      ? []
      : [
          {
            ...make(
              NEEDS_KEY,
              NEEDS_YOU,
              asking.toSorted((a, b) => waitsSince(a) - waitsSince(b)),
            ),
            collapsed: folded.has(NEEDS_KEY),
          },
        ];
  const inTeams = teams ? teamGroups(sorted, teams, folded) : [];
  const theirs = new Set(inTeams.flatMap((g) => g.sessions));
  const rest = sorted.filter((s) => stateOf(s) !== 'needs' && !theirs.has(s));
  const first = [...needs, ...inTeams];
  // Under teams the rows in none have a heading's words, or they would read as the last team's.
  if (grouping === 'none') {
    return rest.length > 0
      ? [...first, make('all', inTeams.length > 0 ? TEAM.rest : '', rest)]
      : first;
  }
  const groups = new Map<string, { label: string; list: HostedSession[] }>();
  for (const s of rest) {
    const key = groupKeyOf(s, grouping);
    const label =
      grouping === 'state'
        ? stateLabel[stateOf(s)]
        : grouping === 'ticket'
          ? ticketLabel(key, titles)
          : projectLabel(s);
    const group = groups.get(key) ?? { label, list: [] };
    group.list.push(s);
    groups.set(key, group);
  }
  let keys = [...groups.keys()];
  if (grouping === 'state') {
    keys = STATE_KEYS.map((k) => `s:${k}`).filter((k) => groups.has(k));
  } else if (order === 'name') {
    keys.sort((a, b) =>
      (groups.get(a)?.label ?? '').localeCompare(groups.get(b)?.label ?? '', undefined, {
        numeric: true,
        sensitivity: 'base',
      }),
    );
  }
  if (grouping === 'ticket' && groups.has(NO_TICKET)) {
    keys = [...keys.filter((k) => k !== NO_TICKET), NO_TICKET];
  }
  return [
    ...first,
    ...keys.flatMap((key) => {
      const group = groups.get(key);
      return group ? [make(key, group.label, group.list)] : [];
    }),
  ];
}

/**
 * The ids the keys move through, top to bottom: every session under an open heading, its rows in
 * no group first, then those of its open groups. `within`: the ids of one place's rows as they
 * show there (threadIds, lib/threads.ts); by default all of them, in their order.
 */
export const visibleIds = (
  groups: readonly TerminalGroup[],
  within: (run: readonly HostedSession[]) => string[] = (run) => run.map((s) => s.id),
): string[] =>
  groups.flatMap((g) => {
    if (g.collapsed) return [];
    if (!g.folders) return within(g.sessions);
    return [
      ...within(g.loose ?? []),
      ...g.folders.flatMap((f) => (f.collapsed ? [] : within(f.sessions))),
    ];
  });

/** The id `by` places from `current` in `ids`, wrapping; from outside the list, the first or last. */
export function stepFrom(
  ids: readonly string[],
  current: string | null,
  by: 1 | -1,
): string | null {
  if (ids.length === 0) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at < 0) return (by === 1 ? ids[0] : ids[ids.length - 1]) ?? null;
  return ids[(at + by + ids.length) % ids.length] ?? null;
}

/** The next session after `current` (in `ordered`) that needs the owner, wrapping; null when none does. */
export function nextNeedingYou(
  ordered: readonly HostedSession[],
  current: string | null,
): HostedSession | null {
  const needing = ordered.filter((s) => stateOf(s) === 'needs');
  if (needing.length === 0) return null;
  const at = ordered.findIndex((s) => s.id === current);
  return needing.find((s) => ordered.indexOf(s) > at) ?? needing[0] ?? null;
}

/**
 * The full order after the sessions of one run (a group's visible rows) were dragged into
 * `moved`: they take the places the run held, in their new order, and every other session keeps
 * its place.
 */
export function reorderRun(all: readonly string[], moved: readonly string[]): string[] {
  const inRun = new Set(moved);
  const next = [...moved];
  return all.map((id) => (inRun.has(id) ? (next.shift() ?? id) : id));
}

// -------------------------------------------------------- new since you looked

/** A session whose status went idle this soon after its start only came up: no turn ended. */
const START_GRACE_MS = 5000;

/**
 * Whether a running session finished a turn or started waiting on the owner since the owner last
 * looked at it: `seenAt`, the owner's mark on any device (lib/read-marks.ts), its last attach, or
 * now (someone has it open). `since` is when the marks began: nothing older is news.
 */
export function unseen(s: HostedSession, seenAt: number | undefined, since: number): boolean {
  if (s.state !== 'running' || s.viewers > 0) return false;
  const look = hostedLook(s);
  let at: number | null = null;
  const blocker = blockerNow(s);
  if (blocker) at = blocker.since;
  else if (look.needsYou) at = s.status === 'waiting' ? (s.statusAt ?? null) : s.startedAt;
  else if (s.status === 'idle' && s.statusAt) {
    at = s.statusAt - (s.startedAt ?? 0) < START_GRACE_MS ? null : s.statusAt;
  }
  if (at === null) return false;
  return at > Math.max(seenAt ?? 0, s.lastAttachedAt ?? 0, since);
}

// ------------------------------------------------------------- titles, times

/**
 * Where a row says it runs: under a project's heading, its folder (a worktree's name), unless
 * that only repeats the project's name or the row's ticket; elsewhere, its project.
 */
export function rowPlace(s: HostedSession, byProject: boolean): string | null {
  if (!byProject) return projectLabel(s);
  const folder = folderName(s.cwd);
  const said = [projectLabel(s), ...(s.tickets ?? [])].map((w) => w.toUpperCase());
  return said.includes(folder.toUpperCase()) ? null : folder;
}

export interface RowDetail {
  text: string;
  /** needs: waits on the owner; elsewhere: says what to do first; plain: tells rows apart. */
  tone: 'needs' | 'elsewhere' | 'plain';
}

/**
 * A row's second line. The state mark says working, idle and sleeping, so the line does not:
 * it tells sessions apart (the folder or project, see rowPlace). It names the state only where
 * the mark cannot say it all: what a waiting session asks, that one runs elsewhere and what to do
 * about it, a wake waiting its turn, why one sleeps or was archived and since when, and that a
 * restart resumed one (or cut it off in the middle of its turn).
 */
export function rowDetail(
  s: HostedSession,
  byProject: boolean,
  now = Date.now(),
  limits: LifecycleLimits = DEFAULT_LIMITS,
): RowDetail {
  const look = hostedLook(s);
  const join = (parts: readonly (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');
  const blocker = blockerNow(s);
  if (blocker) return { text: blockedLine(blocker), tone: 'needs' };
  if (look.needsYou) return { text: join([look.label, waitingWords(s)]), tone: 'needs' };
  const waking = wakeWords(s);
  if (waking) return { text: waking, tone: 'plain' };
  if (stateOf(s) === 'elsewhere') return { text: whereShort(s.liveWhere), tone: 'elsewhere' };
  const place = rowPlace(s, byProject);
  const restart = restartWords(s);
  if (restart)
    return { text: join([restart.words, place]), tone: restart.interrupted ? 'needs' : 'plain' };
  const asleep = sleepWords(s, now, limits);
  if (asleep) return { text: join([asleep, place]), tone: 'plain' };
  return { text: place ?? '', tone: 'plain' };
}

/**
 * Why a session that does not run here sleeps, or was archived, and since when, in words: "Slept
 * after 6 h idle", "3h ago". Null for a running one, and for one brought over that never ran here.
 */
export function sleepFacts(
  s: HostedSession,
  now = Date.now(),
  limits: LifecycleLimits = DEFAULT_LIMITS,
): { words: string; when: string | null } | null {
  const since = (at: number | null | undefined) => {
    if (!at) return null;
    const ago = shortAgo(at, now);
    return ago === 'now' ? TERMINAL.justNow : TERMINAL.ago(ago);
  };
  const archived = archivedWords(s, limits);
  if (archived) return { words: archived, when: since(s.archivedAt) };
  const why = sleepWhy(s, limits);
  return why ? { words: why.words, when: since(why.at) } : null;
}

/** The same on one line, as the row and the open session's bar say it: "Slept after 6 h idle · 3h ago". */
export function sleepWords(
  s: HostedSession,
  now = Date.now(),
  limits: LifecycleLimits = DEFAULT_LIMITS,
): string | null {
  const facts = sleepFacts(s, now, limits);
  return facts ? [facts.words, facts.when].filter(Boolean).join(' · ') : null;
}

/**
 * The state the open session's bar names: the row's words, reason and time included, for one that
 * sleeps or is archived ("Sleeping, stopped by you · 3h ago"); for how long it works ("Working,
 * 2 min"); its look's label for one that is idle or asks, runs elsewhere or waits its turn to wake.
 */
export function barState(
  s: HostedSession,
  now = Date.now(),
  limits: LifecycleLimits = DEFAULT_LIMITS,
): string {
  const { label } = hostedLook(s);
  if (blockerNow(s)) return label;
  if (s.state === 'running' && s.status === 'busy') {
    // Since its status began (Claude Code's own time), once there is a whole minute to say.
    const span = s.statusAt ? now - s.statusAt : 0;
    return span >= 60_000 ? TERMINAL.workingFor(spanWords(span)) : label;
  }
  if (s.state === 'running' || stateOf(s) === 'elsewhere' || wakeWords(s)) return label;
  return sleepWords(s, now, limits) ?? label;
}

/** Whether a row is one line: its second line would say nothing (see rowDetail). */
export const oneLine = (detail: RowDetail): boolean => detail.text === '';

/** How long ago, as short as a row's corner allows: now, 4m, 3h, 2d, 5w, then the date. */
export function shortAgo(ms: number, now: number, locale?: string): string {
  const s = Math.max(0, now - ms) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  if (s < 14 * 86_400) return `${Math.floor(s / 86_400)}d`;
  if (s < 8 * 7 * 86_400) return `${Math.floor(s / (7 * 86_400))}w`;
  return formatDate(ms, { year: 'never', locale });
}

// ------------------------------------------------------------ remembering it

const pick = <T extends string>(allowed: readonly T[], v: unknown): T | undefined =>
  allowed.find((a) => a === v);
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** The grouping and order a browser that has not chosen its own uses (the owner's settings). */
export type ListDefaults = Pick<TerminalView, 'group' | 'order'>;

/** The view as stored ("vitrine.terminals.view"); anything unknown falls back to the default. */
export function parseView(raw: string | null, defaults: ListDefaults = DEFAULT_VIEW): TerminalView {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    data = {};
  }
  const filters =
    data.filters && typeof data.filters === 'object'
      ? (data.filters as Record<string, unknown>)
      : {};
  return {
    group: pick(GROUPINGS, data.group) ?? defaults.group,
    order: pick(ORDERINGS, data.order) ?? defaults.order,
    filters: {
      projects: strings(filters.projects),
      states: strings(filters.states).flatMap((s) => pick(STATE_KEYS, s) ?? []),
      query: typeof filters.query === 'string' ? filters.query : '',
      quick: pick(QUICK_FILTERS, filters.quick) ?? 'all',
      cache: filters.cache === true,
      noTerminal: filters.noTerminal === true,
      long: filters.long === true,
      ...(typeof filters.computer === 'string' ? { computer: filters.computer } : {}),
      ...(typeof filters.team === 'string' ? { team: filters.team } : {}),
    },
    collapsed: strings(data.collapsed),
    ...(data.teamsFirst === false ? { teamsFirst: false as const } : {}),
  };
}

/**
 * The view to store. A grouping or order the same as the defaults is left out, so this browser
 * keeps following the owner's defaults until it picks something else.
 */
export function viewWord(view: TerminalView, defaults?: ListDefaults): string {
  if (!defaults) return JSON.stringify(view);
  const { group, order, ...rest } = view;
  return JSON.stringify({
    ...(group === defaults.group ? {} : { group }),
    ...(order === defaults.order ? {} : { order }),
    ...rest,
  });
}

/**
 * What the list says when the filters let nothing through: one notice, and one way back (the quick
 * filter alone: Show all; else Clear filters). The Archived view, empty, says what Done does.
 */
export function noneShown(filters: TerminalFilters): {
  text: string;
  quickOnly: QuickFilter | null;
} {
  const quickOnly =
    filters.quick !== 'all' && !hasFilters({ ...filters, quick: 'all' }) ? filters.quick : null;
  return { text: quickOnly ? TERMINAL.quickEmpty[quickOnly] : TERMINAL.noMatch, quickOnly };
}
