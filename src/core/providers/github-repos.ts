// The repositories a GitHub login can clone, read with GraphQL queries (never a mutation) through
// the provider http layer and its rate-limit handling: the account and its organisations, its own
// repositories and its organisations' a page of 100 at a time (the most recently pushed first),
// and one repository by owner and name. The token goes only to its own host's API.
import type { HostedRepository } from '../../shared/types.ts';
import type { Credential } from './credentials.ts';
import { githubApi } from './github.ts';
import { failure, type HttpClient, HttpError } from './http.ts';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Why the forge could not be read; `status` is the answer the endpoint gives. */
export class ForgeReadError extends Error {
  constructor(
    message: string,
    readonly status: 503 = 503,
  ) {
    super(message);
  }
}

const PAGE = 100;

const REPOSITORY_FIELDS = 'name owner { login } isPrivate pushedAt description isFork isArchived';

const VIEWER = `query {
  viewer { login organizations(first: 100) { nodes { login } } }
}`;

const LIST = `query($after: String) {
  viewer {
    repositories(first: ${PAGE}, after: $after, orderBy: { field: PUSHED_AT, direction: DESC },
      affiliations: [OWNER, ORGANIZATION_MEMBER], ownerAffiliations: [OWNER, ORGANIZATION_MEMBER]) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes { ${REPOSITORY_FIELDS} }
    }
  }
}`;

const ONE = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { ${REPOSITORY_FIELDS} }
}`;

/** A repository node as the dialog lists it; null when it lacks an owner or a name. */
export function repositoryOf(host: string, node: Json): HostedRepository | null {
  const name = str(node.name);
  const owner = str(obj(node.owner)?.login);
  if (!name || !owner) return null;
  const pushed = str(node.pushedAt);
  const at = pushed ? Date.parse(pushed) : Number.NaN;
  return {
    forge: 'github',
    host,
    owner,
    name,
    private: node.isPrivate === true,
    pushedAt: Number.isFinite(at) ? at : null,
    description: str(node.description)?.trim() || null,
    fork: node.isFork === true,
    archived: node.isArchived === true,
  };
}

/** Sends one query; the reason in words when GitHub could not be asked or refused it. */
async function query(
  http: HttpClient,
  host: string,
  credential: Credential,
  document: string,
  variables: object,
): Promise<Json> {
  let result: Awaited<ReturnType<HttpClient['graphql']>>;
  try {
    result = await http.graphql(
      githubApi(host),
      { Authorization: `bearer ${credential.token}` },
      document,
      variables,
    );
  } catch (error) {
    if (error instanceof HttpError && error.kind === 'rate-limited' && error.until !== null) {
      const at = new Date(error.until).toTimeString().slice(0, 5);
      throw new ForgeReadError(
        `${host}'s rate limit is spent until ${at}: paste owner/name to clone meanwhile.`,
      );
    }
    const why = error instanceof Error ? error.message : String(error);
    throw new ForgeReadError(`${host} did not answer: ${why}`);
  }
  const body = obj(result.body);
  if (result.status === 401) {
    throw new ForgeReadError(
      `${host} refused the login (HTTP 401): run gh auth login --hostname ${host}.`,
    );
  }
  if (result.status !== 200 || !body) throw new ForgeReadError(`${host}: ${failure(result)}`);
  return body;
}

/** The errors a GraphQL answer carries, as their types and messages. */
const errorsOf = (body: Json) =>
  (Array.isArray(body.errors) ? body.errors : [])
    .map(obj)
    .filter((e): e is Json => e !== null)
    .map((e) => ({ type: str(e.type), message: str(e.message) ?? 'error' }));

/** The account's login and its organisations. */
export async function githubViewer(
  http: HttpClient,
  host: string,
  credential: Credential,
): Promise<{ login: string | null; organizations: string[] }> {
  const body = await query(http, host, credential, VIEWER, {});
  const viewer = obj(obj(body.data)?.viewer);
  const nodes = obj(viewer?.organizations)?.nodes;
  return {
    login: str(viewer?.login),
    organizations: Array.isArray(nodes)
      ? nodes.map((n) => str(obj(n)?.login)).filter((x): x is string => !!x)
      : [],
  };
}

/** One page of the account's own repositories and its organisations', the most recently pushed first. */
export async function githubRepositories(
  http: HttpClient,
  host: string,
  credential: Credential,
  after: string | null,
): Promise<{ repositories: HostedRepository[]; next: string | null; total: number | null }> {
  const body = await query(http, host, credential, LIST, { after });
  const connection = obj(obj(obj(body.data)?.viewer)?.repositories);
  if (!connection) {
    const [first] = errorsOf(body);
    throw new ForgeReadError(`${host}: ${first?.message ?? 'no repositories in the answer'}`);
  }
  const nodes = Array.isArray(connection.nodes) ? connection.nodes : [];
  const page = obj(connection.pageInfo);
  const total = connection.totalCount;
  return {
    repositories: nodes
      .map((n) => {
        const node = obj(n);
        return node ? repositoryOf(host, node) : null;
      })
      .filter((r): r is HostedRepository => r !== null),
    next: page?.hasNextPage === true ? str(page.endCursor) : null,
    total: typeof total === 'number' ? total : null,
  };
}

/** One repository by owner and name; null when there is none the login can see. */
export async function githubRepository(
  http: HttpClient,
  host: string,
  credential: Credential,
  owner: string,
  name: string,
): Promise<HostedRepository | null> {
  const body = await query(http, host, credential, ONE, { owner, name });
  const node = obj(obj(body.data)?.repository);
  if (node) return repositoryOf(host, node);
  const errors = errorsOf(body);
  if (errors.length === 0 || errors.some((e) => e.type === 'NOT_FOUND')) return null;
  throw new ForgeReadError(`${host}: ${errors[0]?.message ?? 'error'}`);
}
