// Work model rows shaped for the API, and the small references board cards carry.
import { and, eq, inArray, or } from 'drizzle-orm';
import type {
  CiState,
  LinkedPullRequest,
  LinkedWorkItem,
  LinkSource,
  Project,
  ProjectForge,
  ProjectRef,
  PullRequest,
  PullRequestCounts,
  PullRequestForge,
  PullRequestRef,
  PullRequestState,
  ReviewState,
  SessionLink,
  StateCategory,
  Tracker,
  WorkItem,
  WorkItemRef,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import { iconField } from './icon-store.ts';
import * as t from './schema.ts';

type ProjectRow = typeof t.projects.$inferSelect;
type WorkItemRow = typeof t.workItems.$inferSelect;
type PullRequestRow = typeof t.pullRequests.$inferSelect;

const pick = <T extends string>(allowed: readonly T[], value: string | null): T | null =>
  allowed.find((a) => a === value) ?? null;

const PROJECT_FORGES: readonly ProjectForge[] = ['github', 'gitlab', 'other'];
const PR_FORGES: readonly PullRequestForge[] = ['github', 'gitlab'];
const TRACKERS: readonly Tracker[] = [
  'jira',
  'github',
  'gitlab',
  'linear',
  'other',
  'none',
  'unknown',
];
const CATEGORIES: readonly StateCategory[] = ['todo', 'in_progress', 'done'];
const PR_STATES: readonly PullRequestState[] = ['open', 'draft', 'merged', 'closed'];
const CI_STATES: readonly CiState[] = ['pending', 'running', 'passed', 'failed', 'canceled'];
const REVIEW_STATES: readonly ReviewState[] = ['approved', 'changes_requested', 'review_required'];
const SOURCES: readonly LinkSource[] = [
  'session',
  'item',
  'transcript',
  'title',
  'owner',
  'agent',
  'provider',
];

export const toProjectRef = (row: ProjectRow): ProjectRef => ({
  id: row.id,
  name: row.name,
  forge: pick(PROJECT_FORGES, row.forge),
  forgeHost: row.forgeHost,
  repoPath: row.repoPath,
  ...iconField(row.icon),
});

export function toProject(db: Db, row: ProjectRow): Project {
  const roots = db
    .select()
    .from(t.projectRoots)
    .where(eq(t.projectRoots.projectId, row.id))
    .all()
    .sort((a, b) => Number(a.worktree) - Number(b.worktree) || a.path.localeCompare(b.path))
    .map((r) => ({ host: r.host, path: r.path, worktree: r.worktree }));
  return {
    ...toProjectRef(row),
    remoteUrl: row.remoteUrl,
    roots,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const toWorkItemRef = (row: WorkItemRow): WorkItemRef => ({
  id: row.id,
  tracker: pick(TRACKERS, row.tracker) ?? 'unknown',
  key: row.key,
  url: row.url,
  title: row.title,
  state: row.state,
  stateCategory: pick(CATEGORIES, row.stateCategory),
});

export const toWorkItem = (row: WorkItemRow): WorkItem => ({
  ...toWorkItemRef(row),
  host: row.host,
  scope: row.scope,
  number: row.number,
  projectId: row.projectId,
  type: row.type,
  fetchedAt: row.fetchedAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  syncError: row.syncError,
  syncAttemptAt: row.syncAttemptAt,
});

export const toPullRequestRef = (row: PullRequestRow): PullRequestRef => ({
  id: row.id,
  forge: pick(PR_FORGES, row.forge) ?? 'github',
  repoPath: row.repoPath,
  number: row.number,
  url: row.url,
  title: row.title,
  state: pick(PR_STATES, row.state),
  ciState: pick(CI_STATES, row.ciState),
  reviewState: pick(REVIEW_STATES, row.reviewState),
});

export const toPullRequest = (row: PullRequestRow): PullRequest => ({
  ...toPullRequestRef(row),
  host: row.host,
  projectId: row.projectId,
  sourceBranch: row.sourceBranch,
  targetBranch: row.targetBranch,
  fetchedAt: row.fetchedAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  syncError: row.syncError,
  syncAttemptAt: row.syncAttemptAt,
});

export const toLink = (row: { main: boolean; created?: boolean; source: string }): SessionLink => ({
  main: row.main,
  created: row.created ?? false,
  source: pick(SOURCES, row.source) ?? 'session',
});

/** PullRequestCounts of one list of a session's pull requests (see shared/types.ts). */
export function pullRequestCounts(list: readonly { created: boolean }[]): PullRequestCounts {
  const created = list.filter((p) => p.created).length;
  return { created, referenced: list.length - created, linked: list.length };
}

export interface SessionRefs {
  workItems: LinkedWorkItem[];
  pullRequests: LinkedPullRequest[];
}

/**
 * Work items and pull requests linked to sessions, main first, then (pull
 * requests) the ones the session opened, then by when they were linked.
 * `cardsOnly` keeps what a board card shows: the main ticket, and the main
 * pull request with those the session opened.
 */
export function sessionRefs(
  db: Db,
  sessionIds: string[] | null,
  cardsOnly: boolean,
): Map<string, SessionRefs> {
  const out = new Map<string, SessionRefs>();
  const entry = (id: string) => {
    let e = out.get(id);
    if (!e) {
      e = { workItems: [], pullRequests: [] };
      out.set(id, e);
    }
    return e;
  };
  const items = db
    .select({ link: t.sessionWorkItems, item: t.workItems })
    .from(t.sessionWorkItems)
    .innerJoin(t.workItems, eq(t.workItems.id, t.sessionWorkItems.workItemId))
    .where(
      and(
        sessionIds ? inArray(t.sessionWorkItems.sessionId, sessionIds) : undefined,
        cardsOnly ? eq(t.sessionWorkItems.main, true) : undefined,
      ),
    )
    .all()
    .sort(
      (a, b) =>
        Number(b.link.main) - Number(a.link.main) ||
        a.link.createdAt - b.link.createdAt ||
        a.item.key.localeCompare(b.item.key),
    );
  for (const { link, item } of items) {
    entry(link.sessionId).workItems.push({ ...toWorkItemRef(item), link: toLink(link) });
  }
  const pulls = db
    .select({ link: t.sessionPullRequests, pull: t.pullRequests })
    .from(t.sessionPullRequests)
    .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.sessionPullRequests.pullRequestId))
    .where(
      and(
        sessionIds ? inArray(t.sessionPullRequests.sessionId, sessionIds) : undefined,
        cardsOnly
          ? or(eq(t.sessionPullRequests.main, true), eq(t.sessionPullRequests.created, true))
          : undefined,
      ),
    )
    .all()
    .sort(
      (a, b) =>
        Number(b.link.main) - Number(a.link.main) ||
        Number(b.link.created) - Number(a.link.created) ||
        a.link.createdAt - b.link.createdAt ||
        a.pull.url.localeCompare(b.pull.url),
    );
  for (const { link, pull } of pulls) {
    entry(link.sessionId).pullRequests.push({ ...toPullRequestRef(pull), link: toLink(link) });
  }
  return out;
}

export function allProjectRefs(db: Db): ProjectRef[] {
  return db
    .select()
    .from(t.projects)
    .all()
    .map(toProjectRef)
    .sort((a, b) => a.name.localeCompare(b.name));
}
