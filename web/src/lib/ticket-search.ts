// The New session dialog's Ticket field, as plain data: the list it shows for what is typed, made
// from the project's own tickets (those its sessions named) and what each ticket source found
// (GitHub, GitLab, Jira: src/core/ticket-search.ts), each issue once; what each source is doing (searching,
// found, failed and why); the pause before a search is sent, which a key typed by hand skips and
// closing the list cancels; and where the session starts once a ticket is chosen or cleared, so
// clearing one leaves the dialog as if none had been chosen.
import type { WhereChoice } from '@shared/start-where';
import type {
  HostedTicket,
  StateCategory,
  TicketHit,
  TicketSourceName,
  TicketSourceState,
} from '@shared/types';
import { TICKET_SOURCES } from './glossary-tickets';
import { findTicket, typedTicketKey } from './new-session';

/** How long typing rests before the sources are searched. */
export const SEARCH_MS = 250;

/** One source's answer for the text typed, as the page holds it. */
export interface SourceResult {
  source: TicketSourceName;
  /** The answer, once there is one for this text (or the one before, kept while it loads). */
  hits: readonly TicketHit[];
  /** Asked and not answered yet. */
  loading: boolean;
  /** Why it could not be searched: the server's words, or the request's failure. */
  problem: string | null;
}

/** An entry of the list: a ticket of the project, a source's issue, or both at once. */
export interface TicketRow {
  /** The list's value for it: the work item's, else the source's and key's. */
  value: string;
  key: string;
  title: string | null;
  state: string | null;
  stateCategory: StateCategory | null;
  /** Issue, Pull request, Bug, Story. */
  kind: string | null;
  url: string | null;
  /** The project's work item, when its sessions named it. */
  known: string | null;
  /** Where it was found: the project's own tickets first, then each source. */
  from: ('project' | TicketSourceName)[];
}

/** Whether every word typed is in one of the texts. */
export const matchesWords = (query: string, ...texts: (string | null | undefined)[]) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = texts.filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => text.includes(w));
};

/** A key typed by hand: PRJ-12 as a Jira key, #12 as an issue number; null for words. */
export function keyTyped(text: string): string | null {
  const typed = text.trim();
  const number = /^#(\d{1,9})$/.exec(typed);
  return number ? `#${Number(number[1])}` : typedTicketKey(typed);
}

const sameKey = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

/**
 * The list for what is typed: the project's tickets that match (most recently active first), then
 * the sources' issues not among them (the most recently updated first), each issue once. A source's
 * issue that is one of the project's tickets fills in what the ticket lacks (title, state, link)
 * and is not listed twice. `typedKey` is the key typed by hand when no entry has it: the dialog
 * offers to take it as it is.
 */
export function mergeTickets({
  known,
  typed,
  results,
}: {
  known: readonly HostedTicket[];
  typed: string;
  results: readonly SourceResult[];
}): { rows: TicketRow[]; typedKey: string | null } {
  const text = typed.trim();
  const key = keyTyped(text);
  const rows: TicketRow[] = known
    .filter((t) =>
      key
        ? sameKey(t.key, key) || (t.aliases ?? []).some((a) => sameKey(a, key))
        : matchesWords(text, t.key, t.title, ...(t.aliases ?? [])),
    )
    .map((t) => ({
      value: `ticket:${t.id}`,
      key: t.key,
      title: t.title,
      state: t.state,
      stateCategory: t.stateCategory,
      kind: null,
      url: null,
      known: t.id,
      from: ['project'],
    }));
  const found = results
    .flatMap((r) => r.hits.map((hit) => ({ hit, source: r.source })))
    .sort((a, b) => (b.hit.updatedAt ?? 0) - (a.hit.updatedAt ?? 0));
  for (const { hit, source } of found) {
    const own =
      rows.find((r) => sameKey(r.key, hit.key)) ??
      (() => {
        const ticket = findTicket(known, hit.key);
        return ticket ? rows.find((r) => r.known === ticket.id) : undefined;
      })();
    if (own) {
      own.title ??= hit.title;
      if (own.stateCategory === null && hit.stateCategory !== null) {
        own.state = hit.state;
        own.stateCategory = hit.stateCategory;
      }
      own.kind ??= hit.kind;
      own.url ??= hit.url;
      if (!own.from.includes(source)) own.from.push(source);
      continue;
    }
    const ticket = findTicket(known, hit.key);
    rows.push({
      value: ticket ? `ticket:${ticket.id}` : `${source}:${hit.key}`,
      key: hit.key,
      title: hit.title ?? ticket?.title ?? null,
      state: hit.state,
      stateCategory: hit.stateCategory,
      kind: hit.kind,
      url: hit.url,
      known: ticket?.id ?? null,
      from: ticket ? ['project', source] : [source],
    });
  }
  const listed = key ? rows.some((r) => sameKey(r.key, key)) : false;
  return { rows, typedKey: key && !listed ? key : null };
}

/** What one source is doing for the text typed. */
export interface SourceStatus {
  source: TicketSourceName;
  /** What it searches, in words. */
  label: string;
  state: 'searching' | 'found' | 'failed';
  /** Its issues listed. */
  count: number;
  problem: string | null;
}

/** Each source the project searches, in its order, with what it is doing now. */
export function sourceStatus(
  sources: readonly TicketSourceState[],
  results: readonly SourceResult[],
): SourceStatus[] {
  return sources
    .filter((s) => s.on)
    .map((s) => {
      const result = results.find((r) => r.source === s.source);
      const label = s.label ?? TICKET_SOURCES[s.source];
      if (!result || result.loading) {
        return { source: s.source, label, state: 'searching', count: 0, problem: null };
      }
      if (result.problem) {
        return { source: s.source, label, state: 'failed', count: 0, problem: result.problem };
      }
      return { source: s.source, label, state: 'found', count: result.hits.length, problem: null };
    });
}

/** The timers a pause runs on; tests hand their own. */
export interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

/**
 * The pause before a search goes out: each value pushed waits `ms` and gives way to the next, so
 * only the last of a burst of keys is searched; `now` sends one at once (a key typed by hand, the
 * list opening); `cancel` drops the one waiting (the list closed).
 */
export class Debounce<T> {
  #timer: unknown = null;
  readonly #ms: number;
  readonly #settle: (value: T) => void;
  readonly #timers: Timers;

  constructor(ms: number, settle: (value: T) => void, timers: Timers) {
    this.#ms = ms;
    this.#settle = settle;
    this.#timers = timers;
  }

  push(value: T, now = false): void {
    this.cancel();
    if (now) {
      this.#settle(value);
      return;
    }
    this.#timer = this.#timers.set(() => {
      this.#timer = null;
      this.#settle(value);
    }, this.#ms);
  }

  /** Whether a value waits. */
  get waiting(): boolean {
    return this.#timer !== null;
  }

  cancel(): void {
    if (this.#timer === null) return;
    this.#timers.clear(this.#timer);
    this.#timer = null;
  }
}

/**
 * Where the session starts after a ticket is chosen or cleared. A ticket with a worktree of its
 * own takes it when the person had chosen a place (with none chosen the default follows the
 * ticket anyway), and the place it replaced is kept; clearing that ticket, or choosing one without
 * a worktree, gives that place back, so the dialog is as it was before the ticket.
 */
export function whereAfterTicket({
  chosen,
  before,
  match,
  ticketsOwn,
}: {
  /** The place the person (or a ticket) chose; null for the default. */
  chosen: WhereChoice | null;
  /** The place a ticket's worktree replaced, kept to give back; undefined when none did. */
  before: WhereChoice | null | undefined;
  /** The worktree the ticket chosen now has; null when it has none or the ticket was cleared. */
  match: WhereChoice | null;
  /** The place chosen now is the worktree of the ticket chosen before. */
  ticketsOwn: boolean;
}): { chosen: WhereChoice | null; before: WhereChoice | null | undefined } {
  if (match && chosen) return { chosen: match, before: before === undefined ? chosen : before };
  if (!match && ticketsOwn) return { chosen: before ?? null, before: undefined };
  return { chosen, before: undefined };
}
