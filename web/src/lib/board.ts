// The board: which sessions show, how they group into tickets, which section or column each
// goes in, and the rows of the card grid.
import type {
  CheckBrief,
  Density,
  NeedsBrief,
  PlanProgress,
  ProjectRef,
  SessionCard,
  SessionStatus,
} from '@shared/types';
import { CARD_SIZE, cardHeight, type RowSize } from './app';
import { ASKING } from './glossary';
import { type Counts, totalCount } from './kinds';
import { lastActive, sessionName } from './names';

export interface BoardFilters {
  query: string;
  project: string | null;
  evidenceOnly: boolean;
  /** Archived sessions too (the palette's search). */
  showHidden: boolean;
  /** Only archived sessions: the board's Archived view. */
  archivedOnly?: boolean;
  unreadOnly: boolean;
  /** Only sessions reported done that wait for the owner's look. */
  checkOnly?: boolean;
  /** Projects (by id) the owner keeps off the board, unless the project filter names them. */
  hiddenProjects?: readonly string[];
}

export type Grouping = 'sessions' | 'tickets';

/** How the board orders its cards. */
export type BoardSort = 'active' | 'evidence' | 'started';

export const SORT_LABEL: Record<BoardSort, string> = {
  active: 'Last active',
  evidence: 'Most evidence',
  started: 'Started',
};

export const isBoardSort = (v: unknown): v is BoardSort =>
  v === 'active' || v === 'evidence' || v === 'started';

/** The board's columns: what waits on you first. */
export const STATUSES: readonly SessionStatus[] = ['waiting', 'busy', 'idle', 'ended'];

export const STATUS_LABEL: Record<SessionStatus, string> = {
  busy: 'Working',
  waiting: ASKING,
  idle: 'Idle',
  ended: 'Ended',
};

/** Most urgent first. */
const URGENCY: readonly SessionStatus[] = ['waiting', 'busy', 'idle', 'ended'];

const activity = (s: SessionCard) => lastActive(s);

function matches(s: SessionCard, words: string[]): boolean {
  if (words.length === 0) return true;
  const text = [s.givenTitle, s.name, s.ticket, s.project, s.cwd, s.id]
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
  const hiddenProjects = new Set(filters.hiddenProjects ?? []);
  return sessions
    .filter(
      (s) =>
        (filters.archivedOnly ? s.archived : filters.showHidden || !s.archived) &&
        (filters.project
          ? s.project === filters.project
          : !s.projectId || !hiddenProjects.has(s.projectId)) &&
        (!filters.evidenceOnly || totalCount(s.counts) > 0) &&
        (!filters.unreadOnly || s.unread === true) &&
        (!filters.checkOnly || s.checks?.waiting === true) &&
        matches(s, words),
    )
    .sort((a, b) => activity(b) - activity(a));
}

export interface ProjectCount {
  project: string;
  count: number;
  /** The project itself, for its mark, when the board's answer names it. */
  ref?: ProjectRef;
}

/** Projects of the sessions that could show (the archived ones in the Archived view), most first. */
export function projectCounts(sessions: readonly SessionCard[], archived: boolean) {
  const counts = new Map<string, number>();
  for (const s of sessions) {
    if (!s.project || s.archived !== archived) continue;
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
  unread: number;
  /** Reported done and not looked at by the owner yet. */
  toCheck: number;
}

/** What the board's title line says: how many wait on you, work, have something to show or something new. */
export function boardTally(sessions: readonly SessionCard[]): BoardTally {
  const tally: BoardTally = { waiting: 0, working: 0, withEvidence: 0, unread: 0, toCheck: 0 };
  for (const s of sessions) {
    if (s.archived) continue;
    if (s.status === 'waiting') tally.waiting++;
    if (s.status === 'busy') tally.working++;
    if (totalCount(s.counts) > 0) tally.withEvidence++;
    if (s.unread) tally.unread++;
    if (s.checks?.waiting) tally.toCheck++;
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
  /** When it (its first session) started; 0 when unknown. */
  started: number;
  project: string | null;
  archived: boolean;
  pinned: boolean;
  /** Something new since the owner last looked, and how many new items. */
  unread: boolean;
  newItems: number;
  openQuestions: number;
  /** Action items left for the owner that are still open. */
  openActions: number;
  /** Answers the owner gave that wait for the session's next prompt. */
  answersWaiting: number;
  /** What the waiting session asks, in one line; null unless one waits with detail. */
  needs: NeedsBrief | null;
  /** Claude's own task list as done of all (the newest session's, for a ticket). */
  progress: PlanProgress | null;
  /** How its work was confirmed (the newest session's that says, for a ticket). */
  checks: CheckBrief | null;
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

/** A session's cover pictures: the one the owner chose first. */
const coversOf = (s: SessionCard) =>
  s.coverKey ? [s.coverKey, ...s.covers.filter((c) => c !== s.coverKey)] : s.covers;

function sessionEntry(s: SessionCard): SessionEntry {
  return {
    kind: 'session',
    key: `s:${s.id}`,
    session: s,
    status: s.status,
    waitingFor: s.waitingFor,
    counts: s.counts,
    total: totalCount(s.counts),
    covers: coversOf(s),
    lastActive: activity(s),
    started: s.startedAt ?? 0,
    project: s.project,
    archived: s.archived,
    pinned: s.pinned === true,
    unread: s.unread === true,
    newItems: s.newItems ?? 0,
    openQuestions: s.openQuestions ?? 0,
    openActions: s.openActions ?? 0,
    answersWaiting: s.answersWaiting ?? 0,
    needs: s.status === 'waiting' ? (s.needs ?? null) : null,
    progress: s.progress ?? null,
    checks: s.checks ?? null,
  };
}

/** What a session groups under on the board: its ticket, or else its main work item. */
export function groupKeyOf(s: SessionCard): string | null {
  const ticket = s.ticket?.trim();
  if (ticket) return ticket;
  return s.workItems?.find((w) => w.link.main)?.key.trim() || null;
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
  const covers = [...new Set(sorted.flatMap(coversOf))].slice(0, COVERS);
  const newest = sorted[0];
  const started = sorted.reduce(
    (min, s) => (s.startedAt && (min === 0 || s.startedAt < min) ? s.startedAt : min),
    0,
  );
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
    started,
    project: newest?.project ?? null,
    archived: sorted.every((s) => s.archived),
    pinned: sorted.some((s) => s.pinned === true),
    unread: sorted.some((s) => s.unread === true),
    newItems: sorted.reduce((sum, s) => sum + (s.newItems ?? 0), 0),
    openQuestions: sorted.reduce((sum, s) => sum + (s.openQuestions ?? 0), 0),
    openActions: sorted.reduce((sum, s) => sum + (s.openActions ?? 0), 0),
    answersWaiting: sorted.reduce((sum, s) => sum + (s.answersWaiting ?? 0), 0),
    needs: sorted.find((s) => s.status === 'waiting' && s.needs)?.needs ?? null,
    progress: sorted.find((s) => s.progress)?.progress ?? null,
    checks: sorted.find((s) => s.checks)?.checks ?? null,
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
    const ticket = groupKeyOf(s);
    if (!ticket) continue;
    const list = byTicket.get(ticket);
    if (list) list.push(s);
    else byTicket.set(ticket, [s]);
  }
  const entries: BoardEntry[] = [];
  const done = new Set<string>();
  for (const s of sessions) {
    const ticket = groupKeyOf(s);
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

/** Entries in the chosen order; ties go to the most recently active. */
export function sortEntries(entries: readonly BoardEntry[], sort: BoardSort): BoardEntry[] {
  const recent = (a: BoardEntry, b: BoardEntry) => b.lastActive - a.lastActive;
  const order: Record<BoardSort, (a: BoardEntry, b: BoardEntry) => number> = {
    active: recent,
    evidence: (a, b) => b.total - a.total || recent(a, b),
    started: (a, b) => b.started - a.started || recent(a, b),
  };
  return [...entries].sort(order[sort]);
}

/** Pinned entries float to a group of their own above the columns; order is kept in both. */
export function splitPinned(entries: readonly BoardEntry[]): {
  pinned: BoardEntry[];
  rest: BoardEntry[];
} {
  return {
    pinned: entries.filter((e) => e.pinned),
    rest: entries.filter((e) => !e.pinned),
  };
}

// ------------------------------------------------------------------ the board's sections

/** The board's sections, top to bottom: pinned, then by how much each needs the owner. */
export type SectionId = 'pinned' | SessionStatus;

export const SECTIONS: readonly SectionId[] = ['pinned', 'waiting', 'busy', 'idle', 'ended'];

export const SECTION_LABEL: Record<SectionId, string> = {
  pinned: 'Pinned',
  waiting: ASKING,
  busy: 'Working',
  idle: 'Idle',
  ended: 'Ended',
};

/** What the owner chose for a section; a section they never touched has no choice. */
export type SectionChoice = 'open' | 'closed';
export type SectionChoices = Partial<Record<SectionId, SectionChoice>>;

const isSection = (v: string): v is SectionId => (SECTIONS as readonly string[]).includes(v);

/** The owner's choices as stored ("idle:open,busy:closed"); anything else is dropped. */
export function parseChoices(raw: string | null): SectionChoices {
  const choices: SectionChoices = {};
  for (const word of (raw ?? '').split(',')) {
    const [id = '', choice] = word.split(':');
    if (isSection(id) && (choice === 'open' || choice === 'closed')) choices[id] = choice;
  }
  return choices;
}

export const choicesWord = (choices: SectionChoices): string =>
  Object.entries(choices)
    .map(([id, choice]) => `${id}:${choice}`)
    .join(',');

/**
 * How a section shows: open or closed as the owner chose, or, for Idle and Ended untouched,
 * `auto`: partly open when the first screen has room for them (see flowView).
 */
export type SectionState = 'open' | 'closed' | 'auto';

export interface BoardSection {
  id: SectionId;
  /** In the board's order. */
  entries: BoardEntry[];
  state: SectionState;
  /** Asking now always shows: what waits on the owner is never folded away. */
  collapsible: boolean;
}

const QUIET: readonly SectionId[] = ['idle', 'ended'];

/**
 * The board as sections: pinned entries first whatever their status, then one section per
 * status. A section with nothing in it is left out. Pinned, Asking now and Working are open and
 * Idle and Ended `auto` until the owner chooses; when they closed every one, the first status
 * section opens, so the board never shows headings alone.
 */
export function boardSections(
  entries: readonly BoardEntry[],
  choices: SectionChoices,
): BoardSection[] {
  const { pinned, rest } = splitPinned(entries);
  const columns = byStatus(rest);
  const sections = SECTIONS.map((id): BoardSection => {
    const list = id === 'pinned' ? pinned : columns[id];
    const collapsible = id !== 'waiting';
    const state: SectionState = !collapsible
      ? 'open'
      : (choices[id] ?? (QUIET.includes(id) ? 'auto' : 'open'));
    return { id, entries: list, state, collapsible };
  }).filter((s) => s.entries.length > 0);
  if (sections.every((s) => s.state === 'closed')) {
    const first = sections.find((s) => s.id !== 'pinned') ?? sections[0];
    if (first) first.state = 'open';
  }
  return sections;
}

/**
 * The board's vertical measures in px, as board-flow.tsx draws them: the space between
 * sections, an open section's heading, a closed section's line, and the "Show all" under a
 * partly open one.
 */
export const FLOW = { gap: 24, heading: 40, line: 44, more: 48 } as const;

/** Rows a partly open section shows at most. */
const PEEK = 3;

/**
 * How many full rows (of the given heights) an untouched quiet section shows in `left` px of
 * the first screen, its heading and "Show all" included: none when not even half its first
 * row would show, else as many as fit, one to three.
 */
export function peekCount(heights: readonly number[], left: number, rowGap: number): number {
  const first = heights[0];
  if (first === undefined || left - FLOW.heading < first / 2) return 0;
  let used: number = FLOW.heading;
  let n = 0;
  while (n < Math.min(PEEK, heights.length)) {
    const next = used + (n > 0 ? rowGap : 0) + (heights[n] ?? 0);
    const more = n + 1 < heights.length ? FLOW.more : 0;
    if (next + more > left) break;
    used = next;
    n++;
  }
  return Math.max(1, n);
}

/** A section as the board draws it: open, partly open (`peek`), or a closed line. */
export interface SectionView extends BoardSection {
  view: 'open' | 'peek' | 'closed';
  /** The cards drawn: all of them, or a partly open section's first rows. */
  shown: BoardEntry[];
}

/**
 * How each section shows on the first screen. `room` is the window's height below where the
 * sections start, `cols` the grid's columns. Sections the owner set stay as set; an untouched
 * quiet section opens partly, with as many rows of its newest cards as fit under what is above
 * it (see peekCount), whole when it fits whole, and stays a closed line when the sections
 * above already fill the screen. Ended takes what Idle leaves.
 */
export function flowView(
  sections: readonly BoardSection[],
  { room, cols, density }: { room: number; cols: number; density: Density },
): SectionView[] {
  const rowGap = CARD_SIZE[density].gap;
  const per = Math.max(1, cols);
  let left = room;
  return sections.map((section, i): SectionView => {
    const heights = cardRows(section.entries, per, density).map((r) => cardHeight(density, r.size));
    const block = (n: number) =>
      FLOW.heading +
      heights.slice(0, n).reduce((sum, h) => sum + h, 0) +
      Math.max(0, n - 1) * rowGap;
    if (i > 0) left -= FLOW.gap;
    const rows =
      section.state === 'open'
        ? heights.length
        : section.state === 'closed'
          ? 0
          : peekCount(heights, left, rowGap);
    if (rows === 0) {
      left -= FLOW.line;
      return { ...section, view: 'closed', shown: section.entries };
    }
    if (rows >= heights.length) {
      left -= block(heights.length);
      return { ...section, view: 'open', shown: section.entries };
    }
    left -= block(rows) + FLOW.more;
    return { ...section, view: 'peek', shown: section.entries.slice(0, rows * per) };
  });
}

/** The session a card speaks for: its own, or its ticket's newest. */
const leadOf = (entry: BoardEntry) => (entry.kind === 'ticket' ? entry.sessions[0] : entry.session);

/** A card's words where it has no pictures: its summary, else what it was first asked. */
export function entryWords(entry: BoardEntry): string | null {
  const s = leadOf(entry);
  return s?.summary?.trim() || s?.activity?.firstPrompt?.trim() || null;
}

/** Whether a card has anything to say in its frame: an ask, a ticket's sessions, words, or what it did. */
function hasWords(entry: BoardEntry): boolean {
  if (entry.status === 'waiting' || entry.kind === 'ticket' || entryWords(entry)) return true;
  const done = leadOf(entry)?.activity;
  return !!done && done.prompts + done.commits + done.files > 0;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What a card without pictures says in its frame. */
export interface CardFace {
  /** Its summary, else what it was first asked. */
  text: string | null;
  /** What it did ("2 prompts", "1 commit"), in a tall row or when it has no words. */
  done: string[];
  /** Its branch, when there is nothing else to say. */
  branch: string | null;
}

/** That frame's words, or null when there are none: the card then has no frame. */
export function cardFace(entry: BoardEntry, tall: boolean): CardFace | null {
  const s = leadOf(entry);
  const text = entryWords(entry);
  const activity = s?.activity ?? null;
  const done =
    activity && (tall || !text)
      ? [
          activity.prompts > 0 && count(activity.prompts, 'prompt', 'prompts'),
          activity.commits > 0 && count(activity.commits, 'commit', 'commits'),
          activity.files > 0 && count(activity.files, 'file', 'files'),
        ].filter((part): part is string => typeof part === 'string')
      : [];
  const branch = text || done.length > 0 ? null : (s?.branch ?? activity?.branch ?? null);
  return text || done.length > 0 || branch ? { text, done, branch } : null;
}

/** A row of the card grid, and how tall its cards are (see CARD_SIZE). */
export interface CardRow {
  entries: BoardEntry[];
  size: RowSize;
}

/** Entries cut into rows of `cols`, in order. */
export function cardRows(
  entries: readonly BoardEntry[],
  cols: number,
  density: Density,
): CardRow[] {
  const per = Math.max(1, cols);
  const rows: CardRow[] = [];
  for (let i = 0; i < entries.length; i += per) {
    const row = entries.slice(i, i + per);
    const size: RowSize =
      density === 'compact'
        ? 'bare'
        : row.some((e) => e.covers.length > 0)
          ? 'tall'
          : row.some(hasWords)
            ? 'short'
            : 'bare';
    rows.push({ entries: row, size });
  }
  return rows;
}

/** How many sessions the cards hold (a ticket's card holds several). */
export const sessionCount = (entries: readonly BoardEntry[]) =>
  entries.reduce((n, e) => n + (e.kind === 'ticket' ? e.sessions.length : 1), 0);

/** "80 sessions", or "80 sessions in 79 cards" when grouping by ticket joined some. */
export function countLabel(entries: readonly BoardEntry[]): string {
  const sessions = sessionCount(entries);
  const label = `${sessions} ${sessions === 1 ? 'session' : 'sessions'}`;
  return entries.length === sessions ? label : `${label} in ${entries.length} cards`;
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

/** The id of the work item a ticket key names, as the cards link it; null when none does. */
export function workItemIdOf(sessions: readonly SessionCard[], ticket: string): string | null {
  const wanted = ticket.trim().toUpperCase();
  for (const s of sessions) {
    const found = s.workItems?.find((w) => w.key.trim().toUpperCase() === wanted);
    if (found) return found.id;
  }
  return null;
}
