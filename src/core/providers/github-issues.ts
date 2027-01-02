// A repository's issues for the tickets board, read with GitHub's GraphQL API through the provider
// http layer with the login the search uses (github-search.ts). One query, asked page by page:
//
//   repository(owner, name) { issues(states: OPEN, first: 100, after, orderBy: UPDATED_AT DESC) }
//       the open issues, the last changed first, with how many there are (totalCount); three pages
//       at most
//   repository(owner, name) { issues(states: CLOSED, filterBy: { since }, ...) }
//       the closed ones changed in the last 14 days: `since` is "updated at or after". Closing is a
//       change, so those closed in these days are among them; one closed earlier and commented on
//       since is left out by its closedAt
//
// Repository.issues holds issues alone, no pull requests. Each comes with its first five labels.
// An answer with data and an error beside it is a part of the truth, and counts as a failure: a
// ticket it lacks would read as gone.
import { issueRef, parseWorkItemUrl } from '../forge.ts';
import type { Credential } from './credentials.ts';
import { askGitHub, SearchProblem } from './github-search.ts';
import type { HttpClient } from './http.ts';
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
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj).filter((x) => x !== null) : []);

const FIELDS = `totalCount pageInfo { hasNextPage endCursor }
    nodes { number title state url updatedAt closedAt labels(first: 5) { nodes { name } } }`;
const ORDER = 'orderBy: { field: UPDATED_AT, direction: DESC }';

const OPEN = `query($owner: String!, $name: String!, $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: $first, after: $after, ${ORDER}) { ${FIELDS} }
  }
}`;

const CLOSED = `query($owner: String!, $name: String!, $first: Int!, $after: String, $since: DateTime!) {
  repository(owner: $owner, name: $name) {
    issues(states: CLOSED, first: $first, after: $after, filterBy: { since: $since }, ${ORDER}) { ${FIELDS} }
  }
}`;

const time = (v: unknown): number | null => {
  const at = Date.parse(str(v) ?? '');
  return Number.isFinite(at) ? at : null;
};

function issueOf(host: string, repo: string, node: Json): IssueFacts | null {
  const number = typeof node.number === 'number' ? node.number : null;
  if (number === null) return null;
  const url = str(node.url);
  const open = node.state === 'OPEN';
  return {
    ref: parseWorkItemUrl(url)?.ref ?? issueRef(host, repo, number),
    key: `#${number}`,
    title: str(node.title)?.trim() || null,
    url,
    kind: 'Issue',
    state: open ? 'open' : 'closed',
    stateCategory: open ? 'todo' : 'done',
    labels: list(obj(node.labels)?.nodes).flatMap((l) => str(l.name) ?? []),
    updatedAt: time(node.updatedAt),
    closedAt: time(node.closedAt),
  };
}

interface Pages {
  issues: IssueFacts[];
  total: number;
  /** There were more than the limit. */
  more: boolean;
}

/** Every issue of `repo` (owner/name) on `host` the board shows. */
export async function readGitHubIssues(
  http: HttpClient,
  host: string,
  credential: Credential,
  repo: string,
  now: number,
): Promise<IssueReading> {
  const [owner, name] = repo.split('/');

  async function pages(document: string, more: object): Promise<Pages> {
    const issues: IssueFacts[] = [];
    let after: string | null = null;
    let total = 0;
    for (let read = 0; read < TICKET_LIMIT; read += TICKET_PAGE) {
      const data: Json = await askGitHub(
        http,
        host,
        credential,
        document,
        { owner, name, first: TICKET_PAGE, after, ...more },
        { whole: true },
      );
      const page = obj(obj(data.repository)?.issues);
      if (!page) throw new SearchProblem(`GitHub did not answer for ${repo}.`);
      total = typeof page.totalCount === 'number' ? page.totalCount : total;
      for (const node of list(page.nodes)) {
        const issue = issueOf(host, repo, node);
        if (issue) issues.push(issue);
      }
      const info = obj(page.pageInfo);
      after = str(info?.endCursor);
      if (info?.hasNextPage !== true || !after) return { issues, total, more: false };
    }
    return { issues, total, more: true };
  }

  const from = now - DONE_MS;
  const open = await pages(OPEN, {});
  const closed = await pages(CLOSED, { since: new Date(from).toISOString() });
  return {
    tickets: bothLists(
      open.issues,
      closed.issues.filter((i) => i.closedAt === null || i.closedAt >= from),
    ),
    total: open.total,
    cut: open.more,
    // An issue that changed while the pages were read may have slipped between two of them.
    full: !open.more && !closed.more && open.issues.length >= open.total,
  };
}
