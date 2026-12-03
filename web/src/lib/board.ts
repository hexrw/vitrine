// The board: which sessions show, how they group into tickets, and which column each goes in.
import type { SessionCard, SessionStatus } from '@shared/types';
import { type Counts, totalCount } from './kinds';
import { lastActive, sessionName } from './names';

export interface BoardFilters {
  query: string;
  project: string | null;
  evidenceOnly: boolean;
  showHidden: boolean;
}

export type Grouping = 'sessions' | 'tickets';

/** The board's columns: what waits on you first. */
export const STATUSES: readonly SessionStatus[] = ['waiting', 'busy', 'idle', 'ended'];

export const STATUS_LABEL: Record<SessionStatus, string> = {
  busy: 'Working',
  waiting: 'Waiting on you',
  idle: 'Idle',
  ended: 'Ended',
};

/** Most urgent first. */
const URGENCY: readonly SessionStatus[] = ['waiting', 'busy', 'idle', 'ended'];

const activity = (s: SessionCard) => lastActive(s);

function matches(s: SessionCard, words: string[]): boolean {
  if (words.length === 0) return true;
  const text = [s.name, s.ticket, s.project, s.cwd, s.id]
    .filter((v): v is string => Boolean(v))
    .join('\n')
    .toLowerCase();
  return words.every((word) => text.includes(word));
}

/** The sessions the filters let through, most recently active first. */
export function filterSessions(
  sessions: readonly SessionCard[],
  filters: BoardFilters,
): SessionCard[] {
  const words = filters.query.toLowerCase().split(/\s+/).filter(Boolean);
  return sessions
    .filter(
      (s) =>
        (filters.showHidden || !s.archived) &&
        (!filters.project || s.project === filters.project) &&
        (!filters.evidenceOnly || totalCount(s.counts) > 0) &&
        matches(s, words),
    )
    .sort((a, b) => activity(b) - activity(a));
}

export interface ProjectCount {
  project: string;
  count: number;
}

/** Projects of the sessions that could show, most sessions first. */
export function projectCounts(sessions: readonly SessionCard[], showHidden: boolean) {
  const counts = new Map<string, number>();
  for (const s of sessions) {
    if (!s.project || (s.archived && !showHidden)) continue;
    counts.set(s.project, (counts.get(s.project) ?? 0) + 1);
  }
  return [...counts]
    .map(([project, count]): ProjectCount => ({ project, count }))
    .sort((a, b) => b.count - a.count || a.project.localeCompare(b.project));
}

export const hasHidden = (sessions: readonly SessionCard[]) => sessions.some((s) => s.archived);

export interface BoardTally {
  waiting: number;
  working: number;
  withEvidence: number;
}

/** What the board's title line says: how many wait on you, work, and have something to show. */
export function boardTally(sessions: readonly SessionCard[]): BoardTally {
  const tally: BoardTally = { waiting: 0, working: 0, withEvidence: 0 };
  for (const s of sessions) {
    if (s.archived) continue;
    if (s.status === 'waiting') tally.waiting++;
    if (s.status === 'busy') tally.working++;
    if (totalCount(s.counts) > 0) tally.withEvidence++;
  }
  return tally;
}

interface EntryBase {
  key: string;
  status: SessionStatus;
  waitingFor: string | null;
  counts: Counts;
  total: number;
  covers: string[];
  lastActive: number;
  project: string | null;
  archived: boolean;
}

export interface SessionEntry extends EntryBase {
  kind: 'session';
  session: SessionCard;
}

export interface TicketEntry extends EntryBase {
  kind: 'ticket';
  ticket: string;
  /** The newest session's name, without the ticket. */
  name: string;
  /** Most recently active first. */
  sessions: SessionCard[];
}

export type BoardEntry = SessionEntry | TicketEntry;

const COVERS = 4;

function sessionEntry(s: SessionCard): SessionEntry {
  return {
    kind: 'session',
    key: `s:${s.id}`,
    session: s,
    status: s.status,
    waitingFor: s.waitingFor,
    counts: s.counts,
    total: totalCount(s.counts),
    covers: s.covers,
    lastActive: activity(s),
    project: s.project,
    archived: s.archived,
  };
}

function ticketEntry(ticket: string, sessions: SessionCard[]): TicketEntry {
  const sorted = [...sessions].sort((a, b) => activity(b) - activity(a));
  const status = URGENCY.find((u) => sorted.some((s) => s.status === u)) ?? 'idle';
  const counts: Counts = {};
  for (const s of sorted) {
    for (const [kind, n] of Object.entries(s.counts) as [keyof Counts, number][]) {
      counts[kind] = (counts[kind] ?? 0) + n;
    }
  }
  const covers = [...new Set(sorted.flatMap((s) => s.covers))].slice(0, COVERS);
  const newest = sorted[0];
  return {
    kind: 'ticket',
    key: `t:${ticket}`,
    ticket,
    name: newest ? sessionName(newest) : ticket,
    sessions: sorted,
    status,
    waitingFor: sorted.find((s) => s.status === 'waiting' && s.waitingFor)?.waitingFor ?? null,
    counts,
    total: totalCount(counts),
    covers,
    lastActive: newest ? activity(newest) : 0,
    project: newest?.project ?? null,
    archived: sorted.every((s) => s.archived),
  };
}

/**
 * Board entries, most recently active first. Grouped by ticket, sessions that
 * share a ticket become one entry; a ticket with a single session stays that session.
 */
export function toEntries(sessions: readonly SessionCard[], grouping: Grouping): BoardEntry[] {
  if (grouping === 'sessions') return sessions.map(sessionEntry);
  const byTicket = new Map<string, SessionCard[]>();
  for (const s of sessions) {
    const ticket = s.ticket?.trim();
    if (!ticket) continue;
    const list = byTicket.get(ticket);
    if (list) list.push(s);
    else byTicket.set(ticket, [s]);
  }
  const entries: BoardEntry[] = [];
  const done = new Set<string>();
  for (const s of sessions) {
    const ticket = s.ticket?.trim();
    const shared = ticket ? byTicket.get(ticket) : undefined;
    if (!ticket || !shared || shared.length < 2) {
      entries.push(sessionEntry(s));
    } else if (!done.has(ticket)) {
      done.add(ticket);
      entries.push(ticketEntry(ticket, shared));
    }
  }
  return entries.sort((a, b) => b.lastActive - a.lastActive);
}

/** Entries split into the four status columns, keeping their order. */
export function byStatus(entries: readonly BoardEntry[]): Record<SessionStatus, BoardEntry[]> {
  const columns: Record<SessionStatus, BoardEntry[]> = {
    busy: [],
    waiting: [],
    idle: [],
    ended: [],
  };
  for (const entry of entries) columns[entry.status].push(entry);
  return columns;
}

/** Every session of one ticket, hidden ones too, most recently active first. */
export function sessionsOfTicket(sessions: readonly SessionCard[], ticket: string): SessionCard[] {
  const wanted = ticket.trim().toUpperCase();
  return sessions
    .filter((s) => s.ticket?.trim().toUpperCase() === wanted)
    .sort((a, b) => activity(b) - activity(a));
}
