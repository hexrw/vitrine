// A repository's issues and pull requests for the Ticket field, read with GitHub's GraphQL API
// through the provider http layer, with the login the provider sync uses (credentials.ts: Vitrine's
// own secret, else `gh auth token`): words typed are one search (search(type: ISSUE), which finds
// pull requests too), the most recently updated first; a number (#12) is that one issue or pull
// request. Queries only; the token goes only to its own host's API.
import type { TicketHit } from '../../shared/types.ts';
import type { Credential } from './credentials.ts';
import { githubApi } from './github.ts';
import { failure, type HttpClient, HttpError } from './http.ts';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** At most this many matches. */
export const HITS = 20;

const FIELDS = `__typename
  ... on Issue { number title state url updatedAt }
  ... on PullRequest { number title state merged isDraft url updatedAt }`;

const SEARCH = `query($q: String!, $first: Int!) {
  search(query: $q, type: ISSUE, first: $first) { nodes { ${FIELDS} } }
}`;

const ONE = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { issueOrPullRequest(number: $number) { ${FIELDS} } }
}`;

/** Why GitHub could not be searched, in words. */
export class SearchProblem extends Error {
  constructor(
    message: string,
    /** GitHub's own word for the kind of refusal: INSUFFICIENT_SCOPES, NOT_FOUND, undefinedField. */
    readonly kind: string | null = null,
  ) {
    super(message);
  }
}

/** An issue or pull request node as a hit; null when it is neither. */
export function githubHit(node: Json): TicketHit | null {
  const pull = node.__typename === 'PullRequest';
  if (!pull && node.__typename !== 'Issue') return null;
  const number = typeof node.number === 'number' ? node.number : null;
  if (number === null) return null;
  const open = node.state === 'OPEN';
  const state = pull
    ? node.merged === true || node.state === 'MERGED'
      ? 'merged'
      : open
        ? node.isDraft === true
          ? 'draft'
          : 'open'
        : 'closed'
    : open
      ? 'open'
      : 'closed';
  const updated = str(node.updatedAt);
  const at = updated ? Date.parse(updated) : Number.NaN;
  return {
    key: `#${number}`,
    title: str(node.title)?.trim() || null,
    state,
    stateCategory: open ? 'todo' : 'done',
    kind: pull ? 'Pull request' : 'Issue',
    url: str(node.url),
    updatedAt: Number.isFinite(at) ? at : null,
  };
}

/**
 * The search GitHub is sent: the repository, the words typed (without qualifiers that would
 * search elsewhere), the most recently updated first; with no words, the open ones.
 */
export function githubQuery(repo: string, text: string): string {
  const words = text
    .split(/\s+/)
    .filter((w) => w && !/^-?(repo|org|user|owner|is|in|sort|archived):/i.test(w));
  const terms = words.length > 0 ? words.join(' ') : 'is:open';
  return `repo:${repo} ${terms} sort:updated-desc`;
}

/** #12 or 12: that number; null for anything else. */
export function githubNumber(text: string): number | null {
  const m = /^#?(\d{1,9})$/.exec(text.trim());
  return m ? Number(m[1]) : null;
}

/**
 * One query's data, or why there is none. `whole`: an answer that names an error beside its data
 * (GraphQL gives what it can) is none either, for who must not take a part for everything.
 */
export async function askGitHub(
  http: HttpClient,
  host: string,
  credential: Credential,
  document: string,
  variables: object,
  { signal, whole = false }: { signal?: AbortSignal; whole?: boolean } = {},
): Promise<Json> {
  let result: Awaited<ReturnType<HttpClient['graphql']>>;
  try {
    result = await http.graphql(
      githubApi(host),
      { Authorization: `bearer ${credential.token}` },
      document,
      variables,
      signal,
    );
  } catch (error) {
    if (error instanceof HttpError && error.kind === 'rate-limited') {
      throw new SearchProblem(`GitHub's rate limit is spent for now: ${error.message}.`);
    }
    if (error instanceof HttpError && error.timedOut) {
      throw new SearchProblem(`${host} did not answer in time.`);
    }
    if (signal?.aborted) throw error;
    throw new SearchProblem(`${host} could not be reached.`);
  }
  if (result.status === 401) {
    throw new SearchProblem(
      `GitHub did not accept the login (HTTP 401): run gh auth login where Vitrine runs.`,
    );
  }
  const body = obj(result.body);
  if (result.status !== 200 || !body) {
    throw new SearchProblem(`GitHub answered ${failure(result)}.`);
  }
  const errors = Array.isArray(body.errors) ? body.errors.map(obj).filter((e) => e !== null) : [];
  const data = obj(body.data);
  if (errors.length > 0 && (!data || whole)) {
    const why = (str(errors[0]?.message) ?? 'unknown').slice(0, 240).replace(/\.$/, '');
    throw new SearchProblem(
      whole ? `GitHub did not give all of it: ${why}.` : `GitHub refused the search: ${why}.`,
      str(errors[0]?.type) ?? str(obj(errors[0]?.extensions)?.code),
    );
  }
  return data ?? {};
}

/** Issues and pull requests of `repo` (owner/name) on `host` matching what was typed. */
export async function searchGitHub(
  http: HttpClient,
  host: string,
  credential: Credential,
  repo: string,
  text: string,
  signal?: AbortSignal,
): Promise<TicketHit[]> {
  const number = githubNumber(text);
  if (number !== null) {
    const hit = await getGitHub(http, host, credential, repo, number, signal);
    return hit ? [hit] : [];
  }
  const data = await askGitHub(
    http,
    host,
    credential,
    SEARCH,
    { q: githubQuery(repo, text), first: HITS },
    { signal },
  );
  const nodes = obj(data.search)?.nodes;
  return (Array.isArray(nodes) ? nodes : [])
    .map(obj)
    .filter((n) => n !== null)
    .map(githubHit)
    .filter((h): h is TicketHit => h !== null);
}

/** One issue or pull request by its number; null when the repository has none. */
export async function getGitHub(
  http: HttpClient,
  host: string,
  credential: Credential,
  repo: string,
  number: number,
  signal?: AbortSignal,
): Promise<TicketHit | null> {
  const [owner, name] = repo.split('/');
  if (!owner || !name) return null;
  const data = await askGitHub(http, host, credential, ONE, { owner, name, number }, { signal });
  const node = obj(obj(data.repository)?.issueOrPullRequest);
  return node ? githubHit(node) : null;
}
