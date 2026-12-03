// What every provider answers, whatever its API: the facts Vitrine keeps about
// a pull request or a work item, or why it could not read them.
import type {
  CiState,
  ProviderName,
  PullRequestState,
  ReviewState,
  StateCategory,
} from '../../shared/types.ts';
import type { HttpClient } from './http.ts';

export interface PullRequestFacts {
  title: string | null;
  state: PullRequestState;
  ciState: CiState | null;
  reviewState: ReviewState | null;
  sourceBranch: string | null;
  targetBranch: string | null;
  /** Issues it closes once merged, as their URLs; null when the provider was not asked this time. */
  closes: string[] | null;
}

export interface WorkItemFacts {
  title: string | null;
  /** The tracker's own word: "In Progress", "opened". */
  state: string | null;
  stateCategory: StateCategory | null;
  /** Bug, Story, Issue... */
  type: string | null;
}

/**
 * ok: read (with the validator to send next time); unchanged: the provider
 * said nothing changed since that validator; missing: no such record, or the
 * token cannot see it (providers answer both with 404); failed: anything else,
 * tried again later; limited: not asked, the host's rate limit is spent.
 */
export type Outcome<T> =
  | { kind: 'ok'; facts: T; etag: string | null }
  | { kind: 'unchanged' }
  | { kind: 'missing'; error: string }
  | { kind: 'failed'; error: string }
  | { kind: 'limited'; until: number };

export interface PullRequestTarget {
  /** The record's id; results are keyed by it. */
  id: string;
  repoPath: string;
  number: number;
  /** What the provider sent last time to tell a change (an ETag, an update time). */
  etag: string | null;
  /** Its stored state, so finished ones skip the extra calls. */
  state: string | null;
}

export interface WorkItemTarget {
  id: string;
  /** owner/repo or group/sub/repo for forge issues; null for Jira. */
  scope: string | null;
  number: number | null;
  /** PRJ-1176 for Jira. */
  key: string;
  etag: string | null;
}

/** A provider for one host, with the credential it found. */
export interface Provider {
  name: ProviderName;
  host: string;
  pullRequests?(
    http: HttpClient,
    targets: PullRequestTarget[],
  ): Promise<Map<string, Outcome<PullRequestFacts>>>;
  workItems?(
    http: HttpClient,
    targets: WorkItemTarget[],
  ): Promise<Map<string, Outcome<WorkItemFacts>>>;
}

/** Splits a list into runs of at most `size`. */
export function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
