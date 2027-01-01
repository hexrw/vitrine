// Linked computers' logic for the pages (docs/computers.md): what a linked computer's state says,
// its sessions as rows of a list, a filter by computer, and what a code shown here has come to.
// Plain data in, plain data out. What another computer said (names, titles) is text, never markup;
// a link is made only of the address typed when the two were linked and a session's own path.
import type {
  ComputerAction,
  ComputerLevel,
  ComputerLinkResponse,
  ComputersResponse,
  LinkedComputer,
  LinkedSession,
  RemoteCodeState,
  SessionStatus,
} from '@shared/types';
import type { ComputerRow as ListRow } from './computer-rows';
import { ASKING } from './glossary';
import { COMPUTERS } from './glossary-computers';
import { TERMINAL } from './glossary-terminal';
import { countdown } from './remote';

/** A moment in words, as the caller's settings write it (whenLabel, lib/format-when.ts). */
type When = (ms: number) => string;

const hostOf = (url: string): string => url.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');

/** A computer's name; with its address when another one here, this one included, has the same. */
export function computerLabel(
  computer: Pick<LinkedComputer, 'id' | 'name' | 'url'>,
  list: Pick<ComputersResponse, 'self' | 'computers'>,
): string {
  const same = (name: string) => name.toLowerCase() === computer.name.toLowerCase();
  const shared =
    same(list.self.name) || list.computers.some((c) => c.id !== computer.id && same(c.name));
  return shared && computer.url ? `${computer.name} (${hostOf(computer.url)})` : computer.name;
}

// ------------------------------------------------------------------ a linked computer's state

/** The state in a word or two; a link that goes one way says so while it is live. */
export function stateWord(computer: Pick<LinkedComputer, 'state' | 'callsHere'>): string {
  return computer.state === 'live' && !computer.callsHere
    ? COMPUTERS.state.inward
    : COMPUTERS.state[computer.state];
}

/** What the state means and what to do about it, with when its sessions were right last. */
export function stateLine(
  computer: Pick<LinkedComputer, 'state' | 'callsHere' | 'seenAt' | 'why'>,
  when: When,
): string {
  const { state, callsHere, seenAt, why } = computer;
  if (state === 'inward') return COMPUTERS.line.inward;
  if (state === 'live') return callsHere ? COMPUTERS.line.live : COMPUTERS.line.liveOneWay;
  const seen = seenAt === null ? COMPUTERS.neverSeen : COMPUTERS.lastSeen(when(seenAt));
  // Being asked: that it was not seen yet is nothing to say.
  if (state === 'connecting') {
    return seenAt === null ? COMPUTERS.line.connecting : `${COMPUTERS.line.connecting} ${seen}`;
  }
  return [COMPUTERS.line[state], why, seen].filter(Boolean).join(' ');
}

/** What the other computer may do here, and until when it is let in. */
export function mayLine(
  computer: Pick<LinkedComputer, 'callsHere' | 'keyUntil' | 'level'>,
  when: When,
): string {
  if (!computer.callsHere) return COMPUTERS.mayNothing;
  const may = COMPUTERS.may[computer.level];
  return computer.keyUntil === null ? `${may}.` : COMPUTERS.mayUntil(may, when(computer.keyUntil));
}

/** What a linked computer may be let do here, the least first: each has what the one before has. */
export const LEVELS: readonly ComputerLevel[] = ['look', 'work', 'host'];

const does = (levels: readonly ComputerLevel[]): string =>
  levels.map((level) => `${COMPUTERS.levels[level].does}.`).join(' ');

/** What a level lets it do here; Host stands on Work, so it says both. */
export const levelLine = (level: ComputerLevel): string =>
  does(level === 'host' ? ['work', 'host'] : [level]);

/**
 * What it could do here beyond what it may now, for the question before a level is raised; null
 * for one that gives no more, which is set without a question.
 */
export function raiseLine(from: ComputerLevel, to: ComputerLevel): string | null {
  const more = LEVELS.slice(LEVELS.indexOf(from) + 1, LEVELS.indexOf(to) + 1);
  return more.length > 0 ? does(more) : null;
}

/** What ending the link stops, for the question before it. */
export function endBody(computer: Pick<LinkedComputer, 'callsHere' | 'url'>): string {
  const { both, out, in: inward } = COMPUTERS.endBody;
  const what = computer.url === null ? inward : computer.callsHere ? both : out;
  return `${what} ${COMPUTERS.endRest}`;
}

/** What a link made now gives: whose sessions are seen where. */
export function linkedLine(answer: Pick<ComputerLinkResponse, 'twoWay' | 'self'>): string {
  if (answer.twoWay) return COMPUTERS.bothWays;
  return answer.self.url === null ? COMPUTERS.oneWayOff : COMPUTERS.oneWay;
}

/** The answers that carry a sentence for the person; any other failure is Vitrine's own. */
const REFUSED: ReadonlySet<number> = new Set([400, 403, 409, 429, 502]);

/** Why the server refused to make a code or to link, in its own sentence; null for a failure. */
export function refusalWords(error: unknown): string | null {
  const { status, said } = (error ?? {}) as { status?: unknown; said?: unknown };
  return typeof said === 'string' && typeof status === 'number' && REFUSED.has(status)
    ? said
    : null;
}

/** One line of what crossed the link: "Thu 17 Dec 09:00 asked there: GET /api/link/board 200". */
export const recordLine = (action: ComputerAction, when: When): string =>
  [
    when(action.at),
    COMPUTERS.direction[action.direction],
    action.method,
    action.path,
    action.status ?? '',
  ]
    .join(' ')
    .trim();

/**
 * What a code shown on this page has come to: still good, with what is left of its 5 minutes; used,
 * by the computer linked since it was made; or over (it ran out, a newer one replaced it, or too
 * many wrong ones were typed). `now` is the server's clock.
 */
export function codeNow(
  shown: { expiresAt: number; now: number },
  list: { code: RemoteCodeState | null; computers: readonly LinkedComputer[] } | undefined,
  now: number,
): { is: 'live'; left: string } | { is: 'used'; by: string } | { is: 'over' } {
  const state = list?.code ?? null;
  // A list read before the code was made tells of an earlier one, and nothing of this.
  const over =
    state !== null &&
    (state.expiresAt > shown.expiresAt || (state.expiresAt === shown.expiresAt && !state.live));
  if (over) {
    const by = list?.computers.findLast((c) => c.callsHere && c.pairedAt >= shown.now);
    if (by) return { is: 'used', by: by.name };
  }
  const left = over ? null : countdown(shown.expiresAt, now);
  return left === null ? { is: 'over' } : { is: 'live', left };
}

// ------------------------------------------------------------------ its sessions as rows

/** needs: waits on the person now. sleeping: Vitrine there has it and it does not run. */
export type ComputerRowState = 'needs' | 'working' | 'idle' | 'sleeping' | 'ended';

/** One session of a linked computer, as a row of a list. */
export interface ComputerRow {
  /** Unique over every computer: a React key, and what a list remembers. */
  id: string;
  computerId: string;
  /** The computer's name as rows and filters show it (computerLabel). */
  computer: string;
  title: string;
  state: ComputerRowState;
  /** The state as the Sessions page says it. */
  stateWord: string;
  /** What the state's mark is drawn from (components/status-dot.tsx). */
  dot: SessionStatus;
  /** Something of it waits for the person, whether it runs or not. */
  needsYou: boolean;
  /** What it waits for, in Claude Code's own words. */
  waitingFor: string | null;
  /** Its page on its own computer, for a new tab; null when that has no address here. */
  href: string | null;
  /** Its computer cannot be reached: when the row was last right. Dim it, and say so. */
  lastSeenAt: number | null;
  /** Its last activity, by the other computer's clock. */
  updatedAt: number;
  /** All that is known of it. */
  session: LinkedSession;
}

/** A session's state there; a word this version does not know reads as ended. */
export function rowState(
  s: Pick<LinkedSession, 'state' | 'status' | 'needsYou'>,
): ComputerRowState {
  switch (s.state) {
    // Outside Vitrine there: what counts from here is that it runs.
    case 'elsewhere':
    case 'running':
      if (s.needsYou || s.status === 'waiting') return 'needs';
      return s.status === 'idle' ? 'idle' : 'working';
    case 'sleeping':
    case 'exited':
      return 'sleeping';
    default:
      return 'ended';
  }
}

const WORD: Readonly<Record<ComputerRowState, string>> = {
  needs: ASKING,
  working: TERMINAL.working,
  idle: TERMINAL.idle,
  sleeping: TERMINAL.sleeping,
  ended: COMPUTERS.sessionEnded,
};
const DOT: Readonly<Record<ComputerRowState, SessionStatus>> = {
  needs: 'waiting',
  working: 'busy',
  idle: 'idle',
  sleeping: 'ended',
  ended: 'ended',
};

/** Where a session opens: its page on its own computer; null for anything but such a page. */
export function sessionHref(url: string | null, path: string): string | null {
  if (url === null || !/^https?:\/\/[^/\s]+\/?$/i.test(url)) return null;
  if (!/^\/(?:sessions|s)\/[\w.-]+$/.test(path)) return null;
  return `${url.replace(/\/$/, '')}${path}`;
}

/**
 * When a computer's rows were right last, while it cannot be reached or refuses; null while they
 * are right, and while it was never seen.
 */
export const lastSeenOf = (computer: Pick<LinkedComputer, 'state' | 'seenAt'>): number | null =>
  computer.state === 'away' || computer.state === 'refused' ? computer.seenAt : null;

/** One linked computer's sessions as rows, in its own order: the latest first. */
export function rowsOf(
  computer: LinkedComputer,
  list: Pick<ComputersResponse, 'self' | 'computers'>,
): ComputerRow[] {
  const name = computerLabel(computer, list);
  return computer.sessions.map((session) => {
    const state = rowState(session);
    return {
      id: `${computer.id}/${session.key}`,
      computerId: computer.id,
      computer: name,
      title: session.title,
      state,
      stateWord: WORD[state],
      dot: DOT[state],
      needsYou: session.needsYou || state === 'needs',
      waitingFor: session.waitingFor,
      href: sessionHref(computer.url, session.path),
      lastSeenAt: lastSeenOf(computer),
      updatedAt: session.updatedAt,
      session,
    };
  });
}

/** Every linked computer's sessions as rows, each computer's together; none while none is linked. */
export const computerRows = (list: ComputersResponse | undefined): ComputerRow[] =>
  list ? list.computers.flatMap((computer) => rowsOf(computer, list)) : [];

/**
 * The same rows for the Sessions list (lib/computer-rows.ts). While their computer cannot be reached
 * none of them asks or works: they are the last ones known.
 */
export const listRows = (rows: readonly ComputerRow[]): ListRow[] =>
  rows.map((row) => {
    const away = row.lastSeenAt !== null;
    return {
      key: row.id,
      title: row.title,
      state: away || row.state === 'ended' ? 'sleeping' : row.state,
      needsYou: row.needsYou && !away,
      computer: row.computer,
      href: row.href,
      word: row.stateWord,
      waitingFor: row.waitingFor,
      ...(row.session.long ? { long: true } : {}),
      lastSeenAt: row.lastSeenAt,
    };
  });

/** How many of a computer's sessions stand before "Show all". */
const FIRST = 5;

/**
 * The first few rows of a short list: what waits for the person, then what runs, then the rest,
 * each in the order given. One row over the limit stands too, in place of the button for it.
 */
export function firstRows(rows: readonly ComputerRow[]): readonly ComputerRow[] {
  if (rows.length <= FIRST + 1) return rows;
  const rank = (row: ComputerRow) =>
    row.needsYou ? 0 : row.state === 'working' || row.state === 'idle' ? 1 : 2;
  return [...rows].sort((a, b) => rank(a) - rank(b)).slice(0, FIRST);
}

// ------------------------------------------------------------------ the filter by computer

/** `all`, `here` for this computer alone, or a linked one's id. */
export type ComputerFilter = string;

/** The filter's choices: all, this one, each linked one; none, and so no filter, with none linked. */
export function computerFilters(
  list: ComputersResponse | undefined,
): { value: ComputerFilter; label: string }[] {
  if (!list || list.computers.length === 0) return [];
  return [
    { value: 'all', label: COMPUTERS.filterAll },
    { value: 'here', label: list.self.name },
    ...list.computers.map((c) => ({ value: c.id, label: computerLabel(c, list) })),
  ];
}

/** The filter as it holds now: one that names a computer no longer linked shows all. */
export const filterNow = (
  filter: ComputerFilter,
  list: ComputersResponse | undefined,
): ComputerFilter => (computerFilters(list).some((f) => f.value === filter) ? filter : 'all');

/** Whether a row passes: `computerId` null for a session of this computer. */
export const passesComputer = (filter: ComputerFilter, computerId: string | null): boolean =>
  filter === 'all' || filter === (computerId ?? 'here');
