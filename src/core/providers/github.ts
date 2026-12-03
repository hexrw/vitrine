// GitHub and GitHub Enterprise through GraphQL: one query reads up to 25 pull
// requests and issues across repositories, with their checks, review decision
// and the issues a pull request closes. GraphQL answers what it can and names
// what it could not (NOT_FOUND for a repository the token cannot see).
import type { CiState, PullRequestState, ReviewState } from '../../shared/types.ts';
import type { Credential } from './credentials.ts';
import { failure, type HttpClient, HttpError } from './http.ts';
import {
  chunks,
  type Outcome,
  type Provider,
  type PullRequestFacts,
  type PullRequestTarget,
  type WorkItemFacts,
  type WorkItemTarget,
} from './types.ts';

const BATCH = 25;

export const githubApi = (host: string) =>
  host === 'github.com' ? 'https://api.github.com/graphql' : `https://${host}/api/graphql`;

const PR_FIELDS = `title state isDraft merged headRefName baseRefName reviewDecision
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  closingIssuesReferences(first: 10) { nodes { url } }`;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

const CI: Record<string, CiState> = {
  SUCCESS: 'passed',
  FAILURE: 'failed',
  ERROR: 'failed',
  PENDING: 'pending',
  EXPECTED: 'pending',
};
const REVIEW: Record<string, ReviewState> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes_requested',
  REVIEW_REQUIRED: 'review_required',
};

export function pullFacts(node: Json): PullRequestFacts {
  const state: PullRequestState =
    node.merged === true || node.state === 'MERGED'
      ? 'merged'
      : node.state === 'CLOSED'
        ? 'closed'
        : node.isDraft === true
          ? 'draft'
          : 'open';
  const commits = obj(node.commits)?.nodes;
  const commit = Array.isArray(commits) ? obj(commits[0]) : null;
  const rollup = obj(obj(commit?.commit)?.statusCheckRollup);
  const closing = obj(node.closingIssuesReferences)?.nodes;
  return {
    title: str(node.title),
    state,
    ciState: CI[str(rollup?.state) ?? ''] ?? null,
    reviewState: REVIEW[str(node.reviewDecision) ?? ''] ?? null,
    sourceBranch: str(node.headRefName),
    targetBranch: str(node.baseRefName),
    closes: Array.isArray(closing)
      ? closing.map((n) => str(obj(n)?.url)).filter((u): u is string => u !== null)
      : null,
  };
}

export function issueFacts(node: Json): WorkItemFacts {
  const pull = node.__typename === 'PullRequest';
  const open = node.state === 'OPEN';
  return {
    title: str(node.title),
    state: pull
      ? node.merged === true
        ? 'merged'
        : open
          ? 'open'
          : 'closed'
      : open
        ? 'open'
        : 'closed',
    stateCategory: open ? 'todo' : 'done',
    type: pull ? 'Pull request' : 'Issue',
  };
}

interface Slot {
  alias: string;
  id: string;
  owner: string;
  name: string;
  field: string;
}

/** The query for a batch: one aliased repository per record, so one missing repository fails only its own. */
function buildQuery(slots: Slot[]): { query: string; variables: Json } {
  const vars: string[] = [];
  const parts: string[] = [];
  const variables: Json = {};
  for (const slot of slots) {
    vars.push(`$${slot.alias}o: String!`, `$${slot.alias}n: String!`);
    variables[`${slot.alias}o`] = slot.owner;
    variables[`${slot.alias}n`] = slot.name;
    parts.push(
      `${slot.alias}: repository(owner: $${slot.alias}o, name: $${slot.alias}n) { ${slot.field} }`,
    );
  }
  const query = `query(${vars.join(', ')}) {\n${parts.join('\n')}\nrateLimit { remaining resetAt }\n}`;
  return { query, variables };
}

async function runBatch<T>(
  http: HttpClient,
  host: string,
  credential: Credential,
  slots: Slot[],
  read: (node: Json) => T,
  out: Map<string, Outcome<T>>,
): Promise<void> {
  const { query, variables } = buildQuery(slots);
  let result: Awaited<ReturnType<HttpClient['graphql']>>;
  try {
    result = await http.graphql(
      githubApi(host),
      { Authorization: `bearer ${credential.token}` },
      query,
      variables,
    );
  } catch (error) {
    if (error instanceof HttpError && error.kind === 'rate-limited' && error.until !== null) {
      for (const s of slots) out.set(s.id, { kind: 'limited', until: error.until });
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    for (const s of slots) out.set(s.id, { kind: 'failed', error: message });
    return;
  }
  const body = obj(result.body);
  if (result.status !== 200 || !body) {
    const error = failure(result);
    for (const s of slots) {
      out.set(s.id, result.status === 404 ? { kind: 'missing', error } : { kind: 'failed', error });
    }
    return;
  }
  const data = obj(body.data);
  const errors = Array.isArray(body.errors) ? body.errors.map(obj).filter((e) => e !== null) : [];
  for (const slot of slots) {
    const node = obj(obj(data?.[slot.alias])?.[slot.field.split('(')[0]?.trim() ?? '']);
    if (node) {
      out.set(slot.id, { kind: 'ok', facts: read(node), etag: null });
      continue;
    }
    const why = errors.find((e) => Array.isArray(e.path) && e.path[0] === slot.alias);
    const message = str(why?.message) ?? 'not found';
    const missing = !why || why.type === 'NOT_FOUND';
    out.set(
      slot.id,
      missing ? { kind: 'missing', error: message } : { kind: 'failed', error: message },
    );
  }
}

function split(path: string): { owner: string; name: string } | null {
  const [owner, name, ...rest] = path.split('/');
  return owner && name && rest.length === 0 ? { owner, name } : null;
}

export function githubProvider(host: string, credential: Credential): Provider {
  const run = async <T, R extends { id: string }>(
    http: HttpClient,
    targets: R[],
    slotOf: (target: R, alias: string) => Slot | null,
    read: (node: Json) => T,
  ) => {
    const out = new Map<string, Outcome<T>>();
    const slots: Slot[] = [];
    targets.forEach((target, i) => {
      const slot = slotOf(target, `r${i}`);
      if (slot) slots.push(slot);
      else out.set(target.id, { kind: 'missing', error: 'not an owner/repo path' });
    });
    for (const batch of chunks(slots, BATCH))
      await runBatch(http, host, credential, batch, read, out);
    return out;
  };
  return {
    name: 'github',
    host,
    pullRequests: (http, targets: PullRequestTarget[]) =>
      run(
        http,
        targets,
        (t, alias) => {
          const repo = split(t.repoPath);
          return repo
            ? {
                alias,
                id: t.id,
                ...repo,
                field: `pullRequest(number: ${t.number}) { ${PR_FIELDS} }`,
              }
            : null;
        },
        pullFacts,
      ),
    workItems: (http, targets: WorkItemTarget[]) =>
      run(
        http,
        targets,
        (t, alias) => {
          const repo = t.scope ? split(t.scope) : null;
          return repo && t.number !== null
            ? {
                alias,
                id: t.id,
                ...repo,
                field: `issueOrPullRequest(number: ${t.number}) { __typename ... on Issue { title state } ... on PullRequest { title state merged } }`,
              }
            : null;
        },
        issueFacts,
      ),
  };
}
