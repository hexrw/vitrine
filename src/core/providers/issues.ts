// What a reading of a project's tickets brings, whoever it is asked of (docs/tickets-board.md): the
// shape github-issues.ts, github-project.ts, gitlab-issues.ts and jira-issues.ts answer and
// src/core/tickets/keep.ts stores.
import type { GitHubProjectNeed, GitHubProjectRef, StateCategory } from '../../shared/types.ts';

/** At most this many open tickets are read of one source, and as many finished ones. */
export const TICKET_LIMIT = 300;
/** A page of them: the most GitHub gives. */
export const TICKET_PAGE = 100;
/** A finished ticket is on the board this long. */
export const DONE_DAYS = 14;
export const DONE_MS = DONE_DAYS * 24 * 3_600_000;
/** Of a GitHub Project this many items are read, the finished ones among them, in its own order. */
export const PROJECT_LIMIT = 1000;

/** What a ticket of a GitHub Project is, in `kind`. An issue is as GitHub's others are. */
export const ISSUE = 'Issue';
export const PULL_REQUEST = 'Pull request';
export const DRAFT_ISSUE = 'Draft issue';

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
  /** Its Status in the GitHub Project read, null there without one; absent for any other source. */
  status?: string | null;
  /** Null when the source gives none. */
  labels: string[] | null;
  updatedAt: number | null;
  closedAt: number | null;
}

/** What GitHub said of the Projects of a repository. */
export interface BoardFacts {
  /** The one whose Status the tickets have; null: they are the repository's issues. */
  project: GitHubProjectRef | null;
  /** How many of its items belong to other repositories, and how many open issues are not in it. */
  elsewhere: number;
  outside: number;
  /** The open ones linked to the repository. */
  linked: GitHubProjectRef[];
  need: GitHubProjectNeed | null;
}

/** Where an open ticket went that a full answer came without. */
export type Lost = 'archived' | 'done';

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
  /** GitHub's alone: what it said of the repository's Projects. */
  board?: BoardFacts;
  /** The options of the Project's Status, in their order: its columns. */
  statuses?: string[];
  /** By ref, where those that are missing went, as far as the source was asked and says. */
  lost?: Map<string, Lost>;
}

/** The two lists as one: a ticket finished between the two requests is in both, and done. */
export function bothLists(open: readonly IssueFacts[], done: readonly IssueFacts[]): IssueFacts[] {
  const finished = new Set(done.map((i) => i.ref));
  const seen = new Set<string>();
  return [...open.filter((i) => !finished.has(i.ref)), ...done].filter(
    (i) => !seen.has(i.ref) && seen.add(i.ref) !== undefined,
  );
}
