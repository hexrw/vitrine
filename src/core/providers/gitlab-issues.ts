// A GitLab project's issues, for the tickets board and for the Ticket field's search, read through
// REST v4 with the login the provider sync uses (credentials.ts), which goes only to its own host.
//
//   GET /projects/:path/issues?state=opened&order_by=updated_at     the open ones, the last changed
//       first, three pages at most; X-Total says how many there are (not for a great many)
//   GET /projects/:path/issues?state=closed&updated_after=...       those changed in the last 14
//       days: closing is a change, and one closed earlier is left out by its closed_at
//   GET /projects/:path/issues?search=... and /issues/:iid          what is typed in the Ticket field
//
// GitLab's boards are its labels: each ticket comes with its first five, and the columns are worked
// out as for GitHub's issues (src/core/tickets/board.ts).
import type { TicketHit } from '../../shared/types.ts';
import { issueRef, parseWorkItemUrl } from '../forge.ts';
import type { GitLabCredential } from './credentials.ts';
import { githubNumber, HITS } from './github-search.ts';
import { gitlabIssueFacts, projectPath } from './gitlab.ts';
import { failure, type HttpClient, HttpError, type HttpResult } from './http.ts';
import {
  bothLists,
  DONE_MS,
  type IssueFacts,
  type IssueReading,
  TICKET_LIMIT,
  TICKET_PAGE,
} from './issues.ts';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const time = (v: unknown): number | null => {
  const at = Date.parse(str(v) ?? '');
  return Number.isFinite(at) ? at : null;
};

/** Why GitLab could not be read, in words. */
export class GitLabProblem extends Error {}

/** The repository and the login it is read with. */
export interface GitLabOf {
  http: HttpClient;
  host: string;
  credential: GitLabCredential;
  /** group/sub/name */
  repo: string;
}

/** One GET of the project's issues; 404 is answered, every other failure thrown in words. */
async function ask(of: GitLabOf, path: string, signal?: AbortSignal): Promise<HttpResult> {
  const { http, host, credential, repo } = of;
  const url = `${credential.api}/projects/${projectPath(repo)}/issues${path}`;
  let result: HttpResult;
  try {
    result = await http.get(url, { 'PRIVATE-TOKEN': credential.token }, null, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof HttpError && error.kind === 'rate-limited') {
      throw new GitLabProblem(`GitLab's rate limit is spent for now: ${error.message}.`);
    }
    if (error instanceof HttpError && error.timedOut) {
      throw new GitLabProblem(`${host} did not answer in time.`);
    }
    throw new GitLabProblem(`${host} could not be reached.`);
  }
  if (result.status === 401) {
    throw new GitLabProblem(
      'GitLab did not accept the login (HTTP 401): renew it in Settings, Connections.',
    );
  }
  if (result.status >= 300 && result.status < 400) {
    throw new GitLabProblem(`GitLab says that ${repo} moved: set its new address in git (origin).`);
  }
  if (result.status !== 200 && result.status !== 404) {
    throw new GitLabProblem(`GitLab answered ${failure(result)}.`);
  }
  return result;
}

/** The issues of an answer that lists them. */
function listed({ repo }: GitLabOf, { status, body }: HttpResult): Json[] {
  if (status === 404) {
    throw new GitLabProblem(
      `GitLab has no project ${repo} that this login may see, or its issues are turned off.`,
    );
  }
  if (!Array.isArray(body)) throw new GitLabProblem(`GitLab did not answer for ${repo}.`);
  return body.map(obj).filter((issue) => issue !== null);
}

/** A label is its name, or an object with one. */
const labelName = (label: unknown): string | null => str(label) ?? str(obj(label)?.name);

function issueOf({ host, repo }: GitLabOf, issue: Json): IssueFacts | null {
  const number = typeof issue.iid === 'number' ? issue.iid : null;
  if (number === null) return null;
  const url = str(issue.web_url);
  const { title, stateCategory, type } = gitlabIssueFacts(issue);
  const closed = stateCategory === 'done';
  return {
    ref: parseWorkItemUrl(url)?.ref ?? issueRef(host, repo, number),
    key: `#${number}`,
    title: title?.trim() || null,
    url,
    kind: type ?? 'Issue',
    // Its own word, as the provider sync brings it.
    state: str(issue.state),
    stateCategory: closed ? 'done' : 'todo',
    labels: (Array.isArray(issue.labels) ? issue.labels : [])
      .flatMap((label) => labelName(label) ?? [])
      .slice(0, 5),
    updatedAt: time(issue.updated_at),
    closedAt: time(issue.closed_at),
  };
}

interface Pages {
  issues: IssueFacts[];
  /** Null when GitLab does not count them. */
  total: number | null;
  /** There were more than the limit. */
  more: boolean;
}

async function pages(of: GitLabOf, filter: Record<string, string>): Promise<Pages> {
  const issues: IssueFacts[] = [];
  let total: number | null = null;
  let page = '1';
  for (let read = 0; read < TICKET_LIMIT; read += TICKET_PAGE) {
    const query = new URLSearchParams({
      ...filter,
      order_by: 'updated_at',
      sort: 'desc',
      per_page: String(TICKET_PAGE),
      page,
    });
    const result = await ask(of, `?${query}`);
    for (const issue of listed(of, result)) {
      const facts = issueOf(of, issue);
      if (facts) issues.push(facts);
    }
    const counted = result.headers.get('x-total');
    total = counted && /^\d+$/.test(counted) ? Number(counted) : null;
    page = result.headers.get('x-next-page') ?? '';
    if (!/^\d+$/.test(page)) return { issues, total, more: false };
  }
  return { issues, total, more: true };
}

/** Every issue of the repository the board shows. */
export async function readGitLabIssues(of: GitLabOf, now: number): Promise<IssueReading> {
  const from = now - DONE_MS;
  const open = await pages(of, { state: 'opened' });
  const closed = await pages(of, {
    state: 'closed',
    updated_after: new Date(from).toISOString(),
  });
  return {
    tickets: bothLists(
      open.issues,
      closed.issues.filter((i) => i.closedAt === null || i.closedAt >= from),
    ),
    total: open.total,
    cut: open.more,
    // An issue that changed while the pages were read may have slipped between two of them.
    full: !open.more && !closed.more && open.issues.length >= (open.total ?? 0),
  };
}

const hitOf = (of: GitLabOf, issue: Json): TicketHit | null => {
  const facts = issueOf(of, issue);
  if (!facts) return null;
  const { key, title, stateCategory, kind, url, updatedAt } = facts;
  return {
    key,
    title,
    state: stateCategory === 'done' ? 'closed' : 'open',
    stateCategory,
    kind,
    url,
    updatedAt,
  };
};

/** The issues matching what was typed, the last changed first; with nothing typed, the open ones. */
export async function searchGitLab(
  of: GitLabOf,
  text: string,
  signal?: AbortSignal,
): Promise<TicketHit[]> {
  const number = githubNumber(text);
  if (number !== null) {
    const hit = await getGitLab(of, number, signal);
    return hit ? [hit] : [];
  }
  const typed = text.trim();
  const query = new URLSearchParams({
    ...(typed ? { search: typed } : { state: 'opened' }),
    order_by: 'updated_at',
    sort: 'desc',
    per_page: String(HITS),
  });
  return listed(of, await ask(of, `?${query}`, signal)).flatMap((issue) => hitOf(of, issue) ?? []);
}

/** One issue by its number; null when the repository has none. */
export async function getGitLab(
  of: GitLabOf,
  number: number,
  signal?: AbortSignal,
): Promise<TicketHit | null> {
  const result = await ask(of, `/${number}`, signal);
  const issue = result.status === 404 ? null : obj(result.body);
  return issue && hitOf(of, issue);
}
