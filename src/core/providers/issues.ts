// What a reading of a project's tickets brings, whoever it is asked of (docs/tickets-board.md): the
// shape github-issues.ts and jira-issues.ts answer and src/core/tickets/keep.ts stores.
import type { StateCategory } from '../../shared/types.ts';

/** At most this many open tickets are read of one source, and as many finished ones. */
export const TICKET_LIMIT = 300;
/** A page of them: the most GitHub gives. */
export const TICKET_PAGE = 100;
/** A finished ticket is on the board this long. */
export const DONE_DAYS = 14;
export const DONE_MS = DONE_DAYS * 24 * 3_600_000;

/** A ticket as its tracker has it. */
export interface IssueFacts {
  /** As work_items.ref: PRJ-12, github.com/example/shop#12. */
  ref: string;
  /** As people write it: PRJ-12, #12. */
  key: string;
  title: string | null;
  url: string | null;
  kind: string | null;
  /** The tracker's own word, and where that stands. */
  state: string | null;
  stateCategory: StateCategory | null;
  /** Null when the source gives none. */
  labels: string[] | null;
  updatedAt: number | null;
  closedAt: number | null;
}

/** One whole answer of a source. A source that could not answer in full throws instead. */
export interface IssueReading {
  /** The open ones first, then those finished lately; each group the last changed first. */
  tickets: IssueFacts[];
  /** How many open ones there are; null when the source does not say. */
  total: number | null;
  /** There are more open ones than were read. */
  cut: boolean;
  /** Nothing that should be here was left out, so a ticket that is missing is gone. */
  full: boolean;
}

/** The two lists as one: a ticket finished between the two requests is in both, and done. */
export function bothLists(open: readonly IssueFacts[], done: readonly IssueFacts[]): IssueFacts[] {
  const finished = new Set(done.map((i) => i.ref));
  const seen = new Set<string>();
  return [...open.filter((i) => !finished.has(i.ref)), ...done].filter(
    (i) => !seen.has(i.ref) && seen.add(i.ref) !== undefined,
  );
}
