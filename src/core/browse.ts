// The work model read back for the API: projects, work items and pull
// requests with what links them, and one session's work. The tables are
// small (one owner's work), so membership is worked out in code from a few
// plain queries rather than with database-specific SQL.
import { eq, inArray, isNotNull } from 'drizzle-orm';
import type {
  LinkedSessionCard,
  Project,
  ProjectSummary,
  PullRequest,
  PullRequestSummary,
  SessionCard,
  SessionEvidence,
  SessionLink,
  SessionWork,
  WorkItem,
  WorkItemRef,
  WorkItemRole,
  WorkItemSessionCard,
  WorkItemSummary,
} from '../shared/types.ts';
import { checksSince, isGated } from './checks.ts';
import type { Db } from './db.ts';
import { emptiedProjects } from './projects.ts';
import { listRecords } from './records.ts';
import {
  pullRequestCounts,
  sessionRefs,
  toLink,
  toProject,
  toProjectRef,
  toPullRequest,
  toWorkItem,
  toWorkItemRef,
} from './refs.ts';
import * as t from './schema.ts';
import { getSession, listSessions, sessionItems } from './store.ts';

const add = <K, V>(map: Map<K, Set<V>>, key: K, value: V) => {
  const set = map.get(key) ?? new Set<V>();
  set.add(value);
  map.set(key, set);
};

interface Graph {
  sessions: Map<string, { projectId: string | null; live: boolean; activeAt: number }>;
  /** Sessions per work item and per pull request (every link). */
  itemSessions: Map<string, Set<string>>;
  pullSessions: Map<string, Set<string>>;
  /** Work items ↔ pull requests. */
  itemPulls: Map<string, Set<string>>;
  pullItems: Map<string, Set<string>>;
  /** What belongs to each project. */
  projectSessions: Map<string, Set<string>>;
  projectItems: Map<string, Set<string>>;
  projectPulls: Map<string, Set<string>>;
}

/**
 * Who links to what. A project holds its sessions; its repository's issues
 * and pull requests; its sessions' own tickets and the pull requests they
 * opened or own; and the work items those pull requests carry.
 */
function graph(db: Db): Graph {
  const g: Graph = {
    sessions: new Map(),
    itemSessions: new Map(),
    pullSessions: new Map(),
    itemPulls: new Map(),
    pullItems: new Map(),
    projectSessions: new Map(),
    projectItems: new Map(),
    projectPulls: new Map(),
  };
  for (const s of db
    .select({
      id: t.sessions.id,
      projectId: t.sessions.projectId,
      status: t.sessions.status,
      updatedAt: t.sessions.updatedAt,
    })
    .from(t.sessions)
    .all()) {
    g.sessions.set(s.id, {
      projectId: s.projectId,
      live: s.status !== 'ended',
      activeAt: s.updatedAt ?? 0,
    });
    if (s.projectId) add(g.projectSessions, s.projectId, s.id);
  }
  const projectOf = (sessionId: string) => g.sessions.get(sessionId)?.projectId ?? null;
  for (const l of db.select().from(t.sessionWorkItems).all()) {
    add(g.itemSessions, l.workItemId, l.sessionId);
    const p = projectOf(l.sessionId);
    if (p && l.main) add(g.projectItems, p, l.workItemId);
  }
  for (const l of db.select().from(t.sessionPullRequests).all()) {
    add(g.pullSessions, l.pullRequestId, l.sessionId);
    const p = projectOf(l.sessionId);
    if (p && (l.main || l.created)) add(g.projectPulls, p, l.pullRequestId);
  }
  for (const w of db
    .select({ id: t.workItems.id, projectId: t.workItems.projectId })
    .from(t.workItems)
    .where(isNotNull(t.workItems.projectId))
    .all()) {
    if (w.projectId) add(g.projectItems, w.projectId, w.id);
  }
  for (const pr of db
    .select({ id: t.pullRequests.id, projectId: t.pullRequests.projectId })
    .from(t.pullRequests)
    .where(isNotNull(t.pullRequests.projectId))
    .all()) {
    if (pr.projectId) add(g.projectPulls, pr.projectId, pr.id);
  }
  for (const l of db.select().from(t.workItemPullRequests).all()) {
    add(g.itemPulls, l.workItemId, l.pullRequestId);
    add(g.pullItems, l.pullRequestId, l.workItemId);
  }
  for (const [projectId, pulls] of g.projectPulls) {
    for (const pull of pulls) {
      for (const item of g.pullItems.get(pull) ?? []) add(g.projectItems, projectId, item);
    }
  }
  return g;
}

const lastActive = (g: Graph, sessionIds: Iterable<string>): number | null => {
  let last: number | null = null;
  for (const id of sessionIds) {
    const at = g.sessions.get(id)?.activeAt ?? 0;
    if (at > 0 && (last === null || at > last)) last = at;
  }
  return last;
};

const byActivity = <T extends { lastActiveAt: number | null; updatedAt: number }>(a: T, b: T) =>
  (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0) || b.updatedAt - a.updatedAt;

// ------------------------------------------------------------------ projects

/** Every project but those only sessions removed for good ran in (emptiedProjects). */
export function listProjects(db: Db): ProjectSummary[] {
  const g = graph(db);
  const emptied = emptiedProjects(db);
  return db
    .select()
    .from(t.projects)
    .all()
    .filter((row) => !emptied.has(row.id))
    .map((row): ProjectSummary => {
      const sessions = g.projectSessions.get(row.id) ?? new Set<string>();
      return {
        ...toProject(db, row),
        sessions: sessions.size,
        liveSessions: [...sessions].filter((id) => g.sessions.get(id)?.live).length,
        workItems: g.projectItems.get(row.id)?.size ?? 0,
        pullRequests: g.projectPulls.get(row.id)?.size ?? 0,
        lastActiveAt: lastActive(g, sessions),
      };
    })
    .sort(byActivity);
}

export function getProject(
  db: Db,
  id: string,
): {
  project: Project;
  sessions: SessionCard[];
  workItems: WorkItemSummary[];
  pullRequests: PullRequestSummary[];
} | null {
  const row = db.select().from(t.projects).where(eq(t.projects.id, id)).get();
  if (!row) return null;
  const g = graph(db);
  return {
    project: toProject(db, row),
    sessions: listSessions(db, { ids: [...(g.projectSessions.get(id) ?? [])] }),
    workItems: workItemSummaries(db, g, [...(g.projectItems.get(id) ?? [])]),
    pullRequests: pullRequestSummaries(db, g, [...(g.projectPulls.get(id) ?? [])]),
  };
}

// ---------------------------------------------------------------- work items

function workItemSummaries(db: Db, g: Graph, ids: string[] | null): WorkItemSummary[] {
  if (ids && ids.length === 0) return [];
  return db
    .select()
    .from(t.workItems)
    .where(ids ? inArray(t.workItems.id, ids) : undefined)
    .all()
    .map((row) => {
      const sessions = g.itemSessions.get(row.id) ?? new Set<string>();
      return {
        ...toWorkItem(row),
        sessions: sessions.size,
        pullRequests: g.itemPulls.get(row.id)?.size ?? 0,
        lastActiveAt: lastActive(g, sessions),
      };
    })
    .sort(byActivity);
}

/** Every work item, or a project's; most recently active first. */
export function listWorkItems(db: Db, { projectId }: { projectId?: string } = {}) {
  const g = graph(db);
  return workItemSummaries(db, g, projectId ? [...(g.projectItems.get(projectId) ?? [])] : null);
}

/** Sessions linked to a work item or a pull request, as board cards with the link. */
function linkedCards(
  db: Db,
  links: { sessionId: string; main: boolean; created?: boolean; source: string }[],
): LinkedSessionCard[] {
  const cards = listSessions(db, { ids: links.map((l) => l.sessionId) });
  return cards.flatMap((card) => {
    const link = links.find((l) => l.sessionId === card.id);
    return link ? [{ ...card, link: toLink(link) }] : [];
  });
}

const activeAt = (card: SessionCard) =>
  Math.max(card.updatedAt ?? 0, card.lastItemAt, card.activity?.lastMessageAt ?? 0);

export function getWorkItem(
  db: Db,
  id: string,
): {
  workItem: WorkItem;
  sessions: LinkedSessionCard[];
  pullRequests: PullRequest[];
  workedBy: WorkItemSessionCard[];
  mentionedBy: WorkItemSessionCard[];
  evidence: SessionEvidence[];
} | null {
  const row = db.select().from(t.workItems).where(eq(t.workItems.id, id)).get();
  if (!row) return null;
  const links = db
    .select()
    .from(t.sessionWorkItems)
    .where(eq(t.sessionWorkItems.workItemId, id))
    .all();
  const pulls = db
    .select({ pull: t.pullRequests })
    .from(t.workItemPullRequests)
    .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.workItemPullRequests.pullRequestId))
    .where(eq(t.workItemPullRequests.workItemId, id))
    .all()
    .map((r) => toPullRequest(r.pull))
    .sort((a, b) => b.createdAt - a.createdAt);
  // Who works on it: sessions whose own ticket it is, then those that opened (or own) one of
  // the pull requests that carry it. Everyone else linked to it only mentions it.
  const roles = new Map<string, { role: WorkItemRole; link: SessionLink }>();
  for (const l of links) if (l.main) roles.set(l.sessionId, { role: 'main', link: toLink(l) });
  const pullLinks = pulls.length
    ? db
        .select()
        .from(t.sessionPullRequests)
        .where(
          inArray(
            t.sessionPullRequests.pullRequestId,
            pulls.map((p) => p.id),
          ),
        )
        .all()
        .filter((l) => l.main || l.created)
    : [];
  for (const l of pullLinks) {
    if (roles.has(l.sessionId)) continue;
    const own = links.find((w) => w.sessionId === l.sessionId);
    roles.set(l.sessionId, {
      role: 'pullRequest',
      link: own ? toLink(own) : { main: false, created: false, source: toLink(l).source },
    });
  }
  for (const l of links) {
    if (!roles.has(l.sessionId)) roles.set(l.sessionId, { role: 'mention', link: toLink(l) });
  }
  const cards = listSessions(db, { ids: [...roles.keys()] }).sort(
    (a, b) => activeAt(b) - activeAt(a),
  );
  const withRole = (card: SessionCard): WorkItemSessionCard[] => {
    const found = roles.get(card.id);
    return found ? [{ ...card, link: found.link, role: found.role }] : [];
  };
  const workedBy = cards.flatMap(withRole).filter((c) => c.role !== 'mention');
  const mentionedBy = cards.flatMap(withRole).filter((c) => c.role === 'mention');
  const evidence = workedBy.flatMap((card): SessionEvidence[] => {
    const items = sessionItems(db, card.id);
    return items.length > 0 ? [{ sessionId: card.id, items }] : [];
  });
  return {
    workItem: toWorkItem(row),
    sessions: linkedCards(db, links),
    pullRequests: pulls,
    workedBy,
    mentionedBy,
    evidence,
  };
}

// ------------------------------------------------------------- pull requests

function pullRequestSummaries(db: Db, g: Graph, ids: string[] | null): PullRequestSummary[] {
  if (ids && ids.length === 0) return [];
  const items = new Map(
    db
      .select()
      .from(t.workItems)
      .all()
      .map((row): [string, WorkItemRef] => [row.id, toWorkItemRef(row)]),
  );
  return db
    .select()
    .from(t.pullRequests)
    .where(ids ? inArray(t.pullRequests.id, ids) : undefined)
    .all()
    .map((row) => {
      const sessions = g.pullSessions.get(row.id) ?? new Set<string>();
      return {
        ...toPullRequest(row),
        sessions: sessions.size,
        workItems: [...(g.pullItems.get(row.id) ?? [])].flatMap((id) => {
          const ref = items.get(id);
          return ref ? [ref] : [];
        }),
        lastActiveAt: lastActive(g, sessions),
      };
    })
    .sort(byActivity);
}

/** Every pull request, or a project's; most recently active first. */
export function listPullRequests(db: Db, { projectId }: { projectId?: string } = {}) {
  const g = graph(db);
  return pullRequestSummaries(db, g, projectId ? [...(g.projectPulls.get(projectId) ?? [])] : null);
}

export function getPullRequest(
  db: Db,
  id: string,
): { pullRequest: PullRequest; sessions: LinkedSessionCard[]; workItems: WorkItem[] } | null {
  const row = db.select().from(t.pullRequests).where(eq(t.pullRequests.id, id)).get();
  if (!row) return null;
  const links = db
    .select()
    .from(t.sessionPullRequests)
    .where(eq(t.sessionPullRequests.pullRequestId, id))
    .all();
  const items = db
    .select({ item: t.workItems })
    .from(t.workItemPullRequests)
    .innerJoin(t.workItems, eq(t.workItems.id, t.workItemPullRequests.workItemId))
    .where(eq(t.workItemPullRequests.pullRequestId, id))
    .all()
    .map((r) => toWorkItem(r.item));
  return { pullRequest: toPullRequest(row), sessions: linkedCards(db, links), workItems: items };
}

// ------------------------------------------------------------------- session

/** A session's project, work items, pull requests and records. */
export function sessionWork(db: Db, sessionId: string): SessionWork {
  const project = db
    .select({ project: t.projects })
    .from(t.sessions)
    .innerJoin(t.projects, eq(t.projects.id, t.sessions.projectId))
    .where(eq(t.sessions.id, sessionId))
    .get();
  const refs = sessionRefs(db, [sessionId], false).get(sessionId);
  const pullRequests = refs?.pullRequests ?? [];
  return {
    project: project ? toProjectRef(project.project) : null,
    workItems: refs?.workItems ?? [],
    pullRequests,
    records: listRecords(db, sessionId),
    pullRequestCounts: pullRequestCounts(pullRequests.map((p) => p.link)),
    checksLinked: isGated(getSession(db, sessionId)?.startedAt, checksSince(db)),
  };
}
