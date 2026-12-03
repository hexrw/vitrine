// Ticket keys that name a repository's own issues: in some projects PRJ-142
// is issue #142 of the project's GitHub or GitLab repository, not a Jira
// ticket. Such a key never comes with a URL, so on its own its tracker stays
// unknown and nothing syncs it.
//
// The prefix is a per-project setting (projects.issue_key_prefix). It is
// inferred once from evidence the sessions already hold, and the owner can set
// it or turn it off (`vitrine issue-keys`), which inference never undoes. The
// evidence: in at least MIN_MATCHES cases a session of the project names both
// KEY-N and issue #N of the project's repository (its URL, or #N in its
// ticket), for a prefix no Jira or Linear URL has ever claimed and no other
// project has. Once set, every work item of that prefix whose tracker is
// unknown becomes that repository's issue N (keeping its key, so later
// mentions find it), and new mentions are addressed the same way.
import { and, eq, inArray, isNotNull, like, ne } from 'drizzle-orm';
import { atomic, type Db } from './db.ts';
import { keyPrefix, ticketKey, type WorkItemAddress } from './forge.ts';
import * as t from './schema.ts';

type ProjectRow = typeof t.projects.$inferSelect;

/** Keys of a prefix that must each meet their issue in one session before it is inferred. */
export const MIN_MATCHES = 2;

export type IssueKeySetter = 'inferred' | 'owner';

/** As forge.ts reads a key's prefix (ticketKey). */
const PREFIX = /^[A-Z][A-Z0-9_]{1,9}$/;

/** A prefix as stored: capitals, digits and underscores, starting with a letter; null otherwise. */
export function cleanPrefix(text: string): string | null {
  const prefix = text.trim().toUpperCase();
  return PREFIX.test(prefix) ? prefix : null;
}

type ForgeProject = ProjectRow & {
  forge: 'github' | 'gitlab';
  forgeHost: string;
  repoPath: string;
};

const isForge = (p: ProjectRow): p is ForgeProject =>
  (p.forge === 'github' || p.forge === 'gitlab') && Boolean(p.forgeHost && p.repoPath);

/** The web address of issue `n` of a project's repository. */
function issueUrl(p: ForgeProject, n: number): string {
  return `https://${p.forgeHost}/${p.repoPath}/${p.forge === 'gitlab' ? '-/' : ''}issues/${n}`;
}

/** A key's number: 142 for PRJ-142. */
const numberOf = (key: string) => Number(key.slice(key.lastIndexOf('-') + 1));

/** The project whose repository's issues this key names, as an address; null when none does. */
export function issueKeyAddress(db: Db, key: string): WorkItemAddress | null {
  const prefix = keyPrefix(key);
  const project = db
    .select()
    .from(t.projects)
    .where(eq(t.projects.issueKeyPrefix, prefix))
    .all()
    .find(isForge);
  if (!project) return null;
  const n = numberOf(key);
  return {
    tracker: project.forge,
    host: project.forgeHost,
    scope: project.repoPath,
    key,
    number: n,
    url: issueUrl(project, n),
    ref: key,
  };
}

/** Makes every unknown work item of the project's prefix an issue of its repository. Returns how many. */
function applyPrefix(db: Db, project: ProjectRow): number {
  const prefix = project.issueKeyPrefix;
  if (!prefix || !isForge(project)) return 0;
  const rows = db
    .select({ id: t.workItems.id, key: t.workItems.key, projectId: t.workItems.projectId })
    .from(t.workItems)
    .where(and(eq(t.workItems.tracker, 'unknown'), like(t.workItems.key, `${prefix}-%`)))
    .all()
    .filter((r) => ticketKey(r.key) === r.key && keyPrefix(r.key) === prefix);
  const now = Date.now();
  for (const row of rows) {
    const n = numberOf(row.key);
    db.update(t.workItems)
      .set({
        tracker: project.forge,
        host: project.forgeHost,
        scope: project.repoPath,
        number: n,
        url: issueUrl(project, n),
        projectId: row.projectId ?? project.id,
        updatedAt: now,
      })
      .where(eq(t.workItems.id, row.id))
      .run();
  }
  return rows.length;
}

/** Turns the project's mapped items back into keys of an unknown tracker, forgetting what was read for them. */
function unapplyPrefix(db: Db, project: ProjectRow): void {
  const prefix = project.issueKeyPrefix;
  if (!prefix || !isForge(project)) return;
  const rows = db
    .select({ id: t.workItems.id, key: t.workItems.key })
    .from(t.workItems)
    .where(
      and(
        eq(t.workItems.tracker, project.forge),
        eq(t.workItems.host, project.forgeHost),
        eq(t.workItems.scope, project.repoPath),
        like(t.workItems.key, `${prefix}-%`),
      ),
    )
    .all()
    .filter((r) => keyPrefix(r.key) === prefix);
  const now = Date.now();
  for (const row of rows) {
    db.update(t.workItems)
      .set({
        tracker: 'unknown',
        host: null,
        scope: null,
        number: null,
        url: null,
        title: null,
        state: null,
        stateCategory: null,
        type: null,
        fetchedAt: null,
        syncError: null,
        syncAttemptAt: null,
        syncFailures: 0,
        syncEtag: null,
        updatedAt: now,
      })
      .where(eq(t.workItems.id, row.id))
      .run();
  }
}

/** Sets (or, with null, turns off) a project's prefix; the owner's choice is never inferred over. */
export function setIssueKeyPrefix(
  db: Db,
  projectId: string,
  prefix: string | null,
  by: IssueKeySetter | null,
): ProjectRow | null {
  return atomic(db, () => {
    const project = db.select().from(t.projects).where(eq(t.projects.id, projectId)).get();
    if (!project) return null;
    if (project.issueKeyPrefix !== prefix) unapplyPrefix(db, project);
    const next = db
      .update(t.projects)
      .set({ issueKeyPrefix: prefix, issueKeyBy: by, updatedAt: Date.now() })
      .where(eq(t.projects.id, projectId))
      .returning()
      .get();
    if (next) applyPrefix(db, next);
    return next ?? null;
  });
}

/** Prefixes a Jira or Linear URL has shown: never a repository's own. */
function trackedPrefixes(db: Db): Set<string> {
  return new Set(
    db
      .select({ key: t.workItems.key })
      .from(t.workItems)
      .where(and(inArray(t.workItems.tracker, ['jira', 'linear']), isNotNull(t.workItems.url)))
      .all()
      .map((r) => keyPrefix(r.key)),
  );
}

/** The prefix the project's sessions show its issues go by, with how many keys showed it; null when none does. */
export function evidenceFor(
  db: Db,
  project: ProjectRow,
): { prefix: string; matches: number } | null {
  if (!isForge(project)) return null;
  const links = db
    .select({
      sessionId: t.sessionWorkItems.sessionId,
      key: t.workItems.key,
      tracker: t.workItems.tracker,
      host: t.workItems.host,
      scope: t.workItems.scope,
      number: t.workItems.number,
    })
    .from(t.sessionWorkItems)
    .innerJoin(t.workItems, eq(t.workItems.id, t.sessionWorkItems.workItemId))
    .innerJoin(t.sessions, eq(t.sessions.id, t.sessionWorkItems.sessionId))
    .where(eq(t.sessions.projectId, project.id))
    .all();
  const repo = project.repoPath.toLowerCase();
  const issues = new Set<string>();
  for (const l of links) {
    if (
      l.tracker === project.forge &&
      l.host === project.forgeHost &&
      l.scope?.toLowerCase() === repo &&
      l.number !== null
    ) {
      issues.add(`${l.sessionId}\0${l.number}`);
    }
  }
  const tracked = trackedPrefixes(db);
  const claimed = new Set(
    db
      .select({ prefix: t.projects.issueKeyPrefix })
      .from(t.projects)
      .where(and(isNotNull(t.projects.issueKeyPrefix), ne(t.projects.id, project.id)))
      .all()
      .map((r) => r.prefix),
  );
  const matched = new Map<string, Set<string>>();
  for (const l of links) {
    if (l.tracker !== 'unknown' || ticketKey(l.key) !== l.key) continue;
    const prefix = keyPrefix(l.key);
    if (tracked.has(prefix) || claimed.has(prefix)) continue;
    if (!issues.has(`${l.sessionId}\0${numberOf(l.key)}`)) continue;
    const keys = matched.get(prefix) ?? new Set<string>();
    keys.add(l.key);
    matched.set(prefix, keys);
  }
  let best: { prefix: string; matches: number } | null = null;
  for (const [prefix, keys] of matched) {
    if (keys.size >= MIN_MATCHES && (!best || keys.size > best.matches)) {
      best = { prefix, matches: keys.size };
    }
  }
  return best;
}

/**
 * Infers the prefix of every forge project nobody has set one for yet, stores
 * it and converts the items it names. Returns the projects it set.
 */
export function inferIssueKeys(db: Db): ProjectRow[] {
  const set: ProjectRow[] = [];
  for (const project of db.select().from(t.projects).all()) {
    if (project.issueKeyBy !== null || !isForge(project)) continue;
    const found = evidenceFor(db, project);
    if (!found) continue;
    const next = setIssueKeyPrefix(db, project.id, found.prefix, 'inferred');
    if (next) set.push(next);
  }
  return set;
}

/** One line per forge project for `vitrine doctor` and `vitrine issue-keys`. */
export function issueKeyLines(db: Db): string[] {
  return db
    .select()
    .from(t.projects)
    .all()
    .filter(isForge)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => {
      const repo = `${p.forgeHost}/${p.repoPath}`;
      if (p.issueKeyPrefix) {
        return `${p.name}: ${p.issueKeyPrefix}-<n> is ${repo} issue #<n> (${p.issueKeyBy ?? 'set'})`;
      }
      return p.issueKeyBy === 'owner'
        ? `${p.name}: no ticket keys for ${repo}'s issues (owner)`
        : `${p.name}: no ticket keys known for ${repo}'s issues`;
    });
}
