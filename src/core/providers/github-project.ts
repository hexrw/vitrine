// A GitHub Project for the tickets board, read with GitHub's GraphQL API as the issues are
// (github-issues.ts), queries only. Which one: the one chosen in the project's Ticket sources, else
// the only open one linked to the repository. Three questions:
//
//   repository { issues { totalCount } projectsV2 }   the Projects linked to the repository
//   repositoryOwner { projectV2(number) }             the options of its Status in their order, and
//       its items in the board's own order, page by page. Archived ones are left out, as GitHub's
//       own views leave them out; items of other repositories are only counted
//   repository { issueOrPullRequest { projectItems } } for open tickets a full answer came without:
//       archived in the Project, closed in the meantime, or neither
//
// Reading Projects takes a right of its own (read:project), which the gh command does not ask for by
// itself. Without it there is no Project, the board works from the issues, and `need` says what to do.
import type { GitHubProjectNeed, GitHubProjectRef } from '../../shared/types.ts';
import { issueRef } from '../forge.ts';
import type { Credential } from './credentials.ts';
import { askGitHub, SearchProblem } from './github-search.ts';
import type { HttpClient } from './http.ts';
import {
  type BoardFacts,
  DRAFT_ISSUE,
  ISSUE,
  type IssueFacts,
  type IssueReading,
  type Lost,
  PROJECT_LIMIT,
  PULL_REQUEST,
  TICKET_PAGE,
} from './issues.ts';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj).filter((x) => x !== null) : []);
const time = (v: unknown): number | null => {
  const at = Date.parse(str(v) ?? '');
  return Number.isFinite(at) ? at : null;
};

/** The repository and the login it is read with. */
export interface GitHubOf {
  http: HttpClient;
  host: string;
  credential: Credential;
  /** owner/name */
  repo: string;
}

// -------------------------------------------------------------------- which one

/** In place of a Project: the repository's issues, whatever is linked to it. */
export const ISSUES_ONLY = 'issues';

const CHOICE = /^([a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?)\/([1-9]\d{0,8})$/i;
const ADDRESS =
  /^https?:\/\/[^/\s?#]+\/(?:orgs|users)\/([^/\s?#]+)\/projects\/(\d+)(?:[/?#]\S*)?$/i;

/** A choice as it is kept: `issues`, or `owner/4`, also from the Project's address; else null. */
export function projectChoice(text: string): string | null {
  const typed = text.trim();
  if (typed === ISSUES_ONLY) return ISSUES_ONLY;
  const address = ADDRESS.exec(typed);
  const short = address ? `${address[1]}/${Number(address[2])}` : typed;
  return CHOICE.test(short) ? short : null;
}

const LINKED = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN) { totalCount }
    projectsV2(first: 50, orderBy: { field: NUMBER, direction: ASC }) {
      nodes { number title url closed owner { ... on Organization { login } ... on User { login } } }
    }
  }
}`;

function projectOf(node: Json, owner: string | null): GitHubProjectRef | null {
  const number = num(node.number);
  const url = str(node.url);
  if (number === null || !url || !owner) return null;
  return { owner, number, title: str(node.title)?.trim() || `${owner}/${number}`, url };
}

/** Whether GitHub refused because the login may not read Projects, whatever kind of token it is. */
const lacksRight = (error: unknown): boolean =>
  error instanceof SearchProblem &&
  (error.kind === 'INSUFFICIENT_SCOPES' || /\bnot accessible by\b/i.test(error.message));

/** What gives the login the right to read Projects. */
function rightOf({ credential, host }: GitHubOf): GitHubProjectNeed {
  if (credential.source !== 'gh') return { kind: 'token' };
  const where = host === 'github.com' ? '' : ` -h ${host}`;
  return { kind: 'right', command: `gh auth refresh${where} -s read:project` };
}

const NO_PROJECT: BoardFacts = {
  project: null,
  elsewhere: 0,
  outside: 0,
  linked: [],
  need: null,
};

/**
 * The Project to read, or null with what is missing for one; throws when GitHub did not answer. One
 * that was chosen is read whether or not it is linked to the repository.
 */
export async function findProject(
  of: GitHubOf,
  choice: string | null,
): Promise<{ pick: { owner: string; number: number } | null; open: number; facts: BoardFacts }> {
  const none = (facts: Partial<BoardFacts> = {}) => ({
    pick: null,
    open: 0,
    facts: { ...NO_PROJECT, ...facts },
  });
  if (choice === ISSUES_ONLY) return none();
  const [owner, name] = of.repo.split('/');
  let repository: Json | null;
  try {
    const { http, host, credential } = of;
    const asked = { owner, name };
    repository = obj(
      (await askGitHub(http, host, credential, LINKED, asked, { whole: true })).repository,
    );
  } catch (error) {
    if (lacksRight(error)) return none({ need: rightOf(of) });
    // A server of its own, older than Projects: nothing to choose, and nothing to say.
    const older = error instanceof SearchProblem && error.kind === 'undefinedField';
    if (older && !choice) return none();
    throw error;
  }
  const linked = list(obj(repository?.projectsV2)?.nodes)
    .filter((node) => node.closed !== true)
    .flatMap((node) => projectOf(node, str(obj(node.owner)?.login)) ?? []);
  const open = num(obj(repository?.issues)?.totalCount) ?? 0;
  const facts = { ...NO_PROJECT, linked };
  if (choice) {
    const [by = '', number] = choice.split('/');
    return { pick: { owner: by, number: Number(number) }, open, facts };
  }
  const only = linked.length === 1 ? linked[0] : undefined;
  if (only) return { pick: only, open, facts };
  return linked.length === 0
    ? none()
    : none({ linked, need: { kind: 'choose', count: linked.length } });
}

// ------------------------------------------------------------------- its items

const LABELS = 'labels(first: 5) { nodes { name } } repository { nameWithOwner }';
const ITEMS = `query($owner: String!, $number: Int!, $first: Int!, $after: String) {
  repositoryOwner(login: $owner) {
    ... on ProjectV2Owner {
      projectV2(number: $number) {
        id number title url
        field(name: "Status") { ... on ProjectV2SingleSelectField { options { name } } }
        items(first: $first, after: $after, orderBy: { field: POSITION, direction: ASC }) {
          totalCount pageInfo { hasNextPage endCursor }
          nodes {
            id isArchived
            fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
            content {
              __typename
              ... on Issue { number title state url updatedAt closedAt ${LABELS} }
              ... on PullRequest { number title pullState: state isDraft url updatedAt closedAt ${LABELS} }
              ... on DraftIssue { title updatedAt }
            }
          }
        }
      }
    }
  }
}`;

/** open, draft, merged or closed. */
function pullState(content: Json): string {
  if (content.pullState === 'MERGED') return 'merged';
  if (content.pullState !== 'OPEN') return 'closed';
  return content.isDraft === true ? 'draft' : 'open';
}

/** An item as a ticket; null for one of another repository, or one this login may not see. */
function ticketOf(of: GitHubOf, project: GitHubProjectRef, item: Json): IssueFacts | null {
  const content = obj(item.content);
  if (!content) return null;
  const status = str(obj(item.fieldValueByName)?.name);
  const title = str(content.title)?.trim() || null;
  const updatedAt = time(content.updatedAt);
  const id = str(item.id);
  if (content.__typename === 'DraftIssue') {
    if (!id) return null;
    return {
      ref: draftRef(of.host, project, id),
      key: 'Draft',
      title,
      url: project.url,
      kind: DRAFT_ISSUE,
      state: 'draft',
      stateCategory: 'todo',
      status,
      labels: [],
      updatedAt,
      closedAt: null,
    };
  }
  const number = num(content.number);
  const repo = str(obj(content.repository)?.nameWithOwner);
  if (number === null || repo?.toLowerCase() !== of.repo.toLowerCase()) return null;
  const pull = content.__typename === 'PullRequest';
  const state = pull ? pullState(content) : content.state === 'OPEN' ? 'open' : 'closed';
  const over = state === 'closed' || state === 'merged';
  return {
    ref: issueRef(of.host, repo, number),
    key: `#${number}`,
    title,
    url: str(content.url),
    kind: pull ? PULL_REQUEST : ISSUE,
    state,
    stateCategory: over ? 'done' : 'todo',
    status,
    labels: list(obj(content.labels)?.nodes).flatMap((l) => str(l.name) ?? []),
    updatedAt,
    closedAt: time(content.closedAt),
  };
}

/** A draft has no number: it is known by its item in the Project. */
const draftRef = (host: string, { owner, number }: GitHubProjectRef, id: string) =>
  `${host}/${owner}/projects/${number}#draft-${id}`;
const DRAFT = /#draft-([\w=-]+)$/;

export interface ProjectReading extends IssueReading {
  /** The Project's own id, by which `whereTheyWent` knows it. */
  projectId: string;
}

/** Every item of a Project that is of the repository, or of none yet, in the Project's order. */
export async function readGitHubProject(
  of: GitHubOf,
  { pick, open, facts }: Awaited<ReturnType<typeof findProject>> & { pick: object },
): Promise<ProjectReading> {
  const named = `${pick.owner}/${pick.number}`;
  const tickets: IssueFacts[] = [];
  let found: { id: string; project: GitHubProjectRef; statuses: string[] } | null = null;
  let total = 0;
  let items = 0;
  let elsewhere = 0;
  let after: string | null = null;
  let more = true;
  while (more && items < PROJECT_LIMIT) {
    const asked = { owner: pick.owner, number: pick.number, first: TICKET_PAGE, after };
    const data: Json = await askGitHub(of.http, of.host, of.credential, ITEMS, asked, {
      whole: true,
    });
    const node = obj(obj(data.repositoryOwner)?.projectV2);
    const project = node && projectOf(node, pick.owner);
    const id = str(node?.id);
    if (!node || !project || !id) {
      throw new SearchProblem(`GitHub has no Project ${named} that this login may see.`);
    }
    const options = obj(node.field)?.options;
    if (!Array.isArray(options)) {
      throw new SearchProblem(`The GitHub Project ${project.title} has no Status to go by.`);
    }
    found ??= { id, project, statuses: list(options).flatMap((o) => str(o.name) ?? []) };
    const page = obj(node.items);
    const nodes = list(page?.nodes);
    for (const item of nodes) {
      items++;
      if (item.isArchived === true) continue;
      const ticket = ticketOf(of, project, item);
      if (ticket) tickets.push(ticket);
      else elsewhere++;
    }
    total = num(page?.totalCount) ?? items;
    const info = obj(page?.pageInfo);
    after = str(info?.endCursor);
    more = info?.hasNextPage === true && after !== null && nodes.length > 0;
  }
  if (!found) throw new SearchProblem(`GitHub did not answer for the Project ${named}.`);
  const openHere = tickets.filter((x) => x.kind === ISSUE && x.state === 'open').length;
  return {
    tickets: once(tickets),
    total,
    cut: more,
    // One that was moved while the pages were read may have slipped between two of them.
    full: !more && items >= total,
    board: {
      ...facts,
      project: found.project,
      elsewhere,
      outside: more ? 0 : Math.max(0, open - openHere),
    },
    statuses: found.statuses,
    projectId: found.id,
  };
}

/** One moved while the pages were read can be on two of them: its first place counts. */
function once(tickets: readonly IssueFacts[]): IssueFacts[] {
  const seen = new Set<string>();
  return tickets.filter((x) => !seen.has(x.ref) && seen.add(x.ref) !== undefined);
}

// --------------------------------------------------------- where a ticket went

/** At most this many are asked about at once; the others are gone without a reason. */
const ASKED = 50;

/** For open tickets a full answer came without: archived in the Project, or closed since. */
export async function whereTheyWent(
  of: GitHubOf,
  projectId: string,
  refs: readonly string[],
): Promise<Map<string, Lost>> {
  const out = new Map<string, Lost>();
  const asked = refs.slice(0, ASKED);
  const numbers = new Map<number, string>();
  const drafts = new Map<string, string>();
  for (const ref of asked) {
    const draft = DRAFT.exec(ref)?.[1];
    const number = /#(\d+)$/.exec(ref)?.[1];
    if (draft) drafts.set(draft, ref);
    else if (number) numbers.set(Number(number), ref);
  }
  if (numbers.size + drafts.size === 0) return out;
  const places =
    'projectItems(first: 50, includeArchived: true) { nodes { isArchived project { id } } }';
  const one = (n: number) => `n${n}: issueOrPullRequest(number: ${n}) {
      ... on Issue { state ${places} }
      ... on PullRequest { pullState: state ${places} }
    }`;
  const document = `query($owner: String!, $name: String!, $drafts: [ID!]!) {
  repository(owner: $owner, name: $name) { id ${[...numbers.keys()].map(one).join('\n')} }
  nodes(ids: $drafts) { ... on ProjectV2Item { id isArchived } }
}`;
  const [owner, name] = of.repo.split('/');
  // One that was deleted is an error beside the others' answers.
  const data = await askGitHub(of.http, of.host, of.credential, document, {
    owner,
    name,
    drafts: [...drafts.keys()],
  });
  const repository = obj(data.repository);
  for (const [number, ref] of numbers) {
    const node = obj(repository?.[`n${number}`]);
    if (!node) continue;
    const here = list(obj(node.projectItems)?.nodes).find(
      (item) => obj(item.project)?.id === projectId,
    );
    const open = (node.state ?? node.pullState) === 'OPEN';
    if (!open) out.set(ref, 'done');
    else if (here?.isArchived === true) out.set(ref, 'archived');
  }
  for (const node of list(data.nodes)) {
    const ref = drafts.get(str(node.id) ?? '');
    if (ref && node.isArchived === true) out.set(ref, 'archived');
  }
  return out;
}
