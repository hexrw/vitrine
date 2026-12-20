// The links of the work model: which project a session ran in, which work
// items and pull requests it worked on, and which pull requests carry which
// work items. Fed from what sessions already say (folder, ticket, PR URL), the
// links they publish and the references in their transcripts. Reading them
// back for the API is browse.ts.
import { and, eq, inArray, isNotNull, like, ne, or, sql } from 'drizzle-orm';
import type { LinkSource, Tracker } from '../shared/types.ts';
import { atomic, type Db, newId } from './db.ts';
import { deriveProject } from './derive.ts';
import {
  issueRef,
  keyAddress,
  keyPrefix,
  keysIn,
  type PullRequestAddress,
  parsePullRequestUrl,
  parseWorkItemUrl,
  ticketKey,
  type WorkItemAddress,
} from './forge.ts';
import { issueKeyAddress } from './issue-keys.ts';
import { HOST } from './paths.ts';
import { projectForFolder, projectNamed, throwawayFolder } from './projects.ts';
import { workItemRemoved } from './removed.ts';
import * as t from './schema.ts';

type ProjectRow = typeof t.projects.$inferSelect;
type WorkItemRow = typeof t.workItems.$inferSelect;
type PullRequestRow = typeof t.pullRequests.$inferSelect;

// --------------------------------------------------------------- work items

interface Known {
  tracker: Tracker;
  host: string | null;
  base: string | null;
}

/** Where keys of each prefix live (PRJ: Jira at example.atlassian.net), from work items with a URL. */
function knownPrefixes(db: Db): Map<string, Known> {
  const known = new Map<string, Known>();
  const rows = db
    .select({
      key: t.workItems.key,
      tracker: t.workItems.tracker,
      host: t.workItems.host,
      url: t.workItems.url,
    })
    .from(t.workItems)
    .where(and(inArray(t.workItems.tracker, ['jira', 'linear']), isNotNull(t.workItems.url)))
    .all();
  for (const row of rows) {
    const marker = row.tracker === 'jira' ? '/browse/' : '/issue/';
    const at = row.url?.lastIndexOf(marker) ?? -1;
    const prefix = keyPrefix(row.key);
    if (at < 0 || known.has(prefix)) continue;
    known.set(prefix, {
      tracker: row.tracker as Tracker,
      host: row.host,
      base: row.url?.slice(0, at) ?? null,
    });
  }
  return known;
}

const FORGES = new Set<string>(['github', 'gitlab']);

/**
 * What a session's ticket text names: an issue URL, a key such as PRJ-1176 (an
 * issue of a project's repository when the key's prefix is that project's, see
 * issue-keys.ts), or #123 in its project's repository.
 */
export function workItemAddress(
  db: Db,
  text: string,
  project: ProjectRow | null,
): WorkItemAddress | null {
  const trimmed = text.trim();
  const fromUrl = parseWorkItemUrl(trimmed);
  if (fromUrl) return fromUrl;
  const key = ticketKey(trimmed);
  if (key) {
    // A project's own issue keys (WEB-142 for issue #142), when its setting says so.
    const issue = issueKeyAddress(db, key);
    if (issue) return issue;
    const known = knownPrefixes(db).get(keyPrefix(key));
    return keyAddress(key, known?.tracker ?? 'unknown', known?.host ?? null, known?.base ?? null);
  }
  const issue = /^#(\d{1,9})$/.exec(trimmed);
  if (
    issue &&
    project?.forge &&
    FORGES.has(project.forge) &&
    project.forgeHost &&
    project.repoPath
  ) {
    const n = Number(issue[1]);
    const gitlab = project.forge === 'gitlab';
    return {
      tracker: gitlab ? 'gitlab' : 'github',
      host: project.forgeHost,
      scope: project.repoPath,
      key: `#${n}`,
      number: n,
      url: `https://${project.forgeHost}/${project.repoPath}/${gitlab ? '-/' : ''}issues/${n}`,
      ref: issueRef(project.forgeHost, project.repoPath, n),
    };
  }
  return null;
}

/**
 * The project of a repository on a forge, when one is known. `forge` is what
 * the address proves the host runs; a project that did not know learns it.
 */
function projectOfRepo(
  db: Db,
  host: string,
  repoPath: string,
  forge: 'github' | 'gitlab' | null,
): string | null {
  const project = db
    .select({ id: t.projects.id, forge: t.projects.forge })
    .from(t.projects)
    .where(
      and(
        eq(t.projects.forgeHost, host),
        sql`lower(${t.projects.repoPath}) = ${repoPath.toLowerCase()}`,
      ),
    )
    .get();
  if (!project) return null;
  if (forge && (project.forge === null || project.forge === 'other')) {
    // A self-hosted GitLab is only known to be one once a merge request shows it.
    db.update(t.projects)
      .set({ forge, updatedAt: Date.now() })
      .where(eq(t.projects.id, project.id))
      .run();
  }
  return project.id;
}

/** Keys of this prefix whose tracker was not known live where this one does. */
function learnPrefix(db: Db, address: WorkItemAddress, now: number): void {
  if (address.tracker !== 'jira' && address.tracker !== 'linear') return;
  if (!address.url) return;
  const marker = address.tracker === 'jira' ? '/browse/' : '/issue/';
  const base = address.url.slice(0, address.url.lastIndexOf(marker));
  const prefix = keyPrefix(address.key);
  const unknown = db
    .select({ id: t.workItems.id, key: t.workItems.key })
    .from(t.workItems)
    .where(and(eq(t.workItems.tracker, 'unknown'), like(t.workItems.key, `${prefix}-%`)))
    .all()
    .filter((row) => keyPrefix(row.key) === prefix);
  for (const row of unknown) {
    const learned = keyAddress(row.key, address.tracker, address.host, base);
    db.update(t.workItems)
      .set({
        tracker: learned.tracker,
        host: learned.host,
        scope: learned.scope,
        url: learned.url,
        updatedAt: now,
      })
      .where(eq(t.workItems.id, row.id))
      .run();
  }
}

/** The stored work item for an address: made, or filled in with what the address adds. */
export function upsertWorkItem(db: Db, address: WorkItemAddress): WorkItemRow {
  return atomic(db, () => {
    const now = Date.now();
    const projectId =
      address.scope &&
      address.host &&
      (address.tracker === 'github' || address.tracker === 'gitlab')
        ? // Only GitLab's /-/issues/ path proves the forge; /issues/N alone does not.
          projectOfRepo(
            db,
            address.host,
            address.scope,
            address.tracker === 'gitlab' ? 'gitlab' : null,
          )
        : null;
    const found = db.select().from(t.workItems).where(eq(t.workItems.ref, address.ref)).get();
    let row: WorkItemRow;
    if (!found) {
      row = db
        .insert(t.workItems)
        .values({
          id: newId(),
          ref: address.ref,
          tracker: address.tracker,
          host: address.host,
          scope: address.scope,
          key: address.key,
          number: address.number,
          url: address.url,
          projectId,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
      // Pull requests already known whose title names this key carry it.
      const { id, key } = row;
      if (ticketKey(key)) {
        const titled = db
          .select({ id: t.pullRequests.id, title: t.pullRequests.title })
          .from(t.pullRequests)
          .where(like(t.pullRequests.title, `%${key}%`))
          .all();
        for (const pr of titled) {
          if (keysIn(pr.title).includes(key)) linkWorkItemPullRequest(db, id, pr.id, 'title');
        }
      }
    } else {
      const set: Partial<WorkItemRow> = {};
      const learns = found.tracker === 'unknown' && address.tracker !== 'unknown';
      if (learns) set.tracker = address.tracker;
      if ((learns || found.host === null) && address.host) set.host = address.host;
      if ((learns || found.scope === null) && address.scope) set.scope = address.scope;
      if ((learns || found.url === null) && address.url) set.url = address.url;
      if (found.number === null && address.number !== null) set.number = address.number;
      if (found.projectId === null && projectId) set.projectId = projectId;
      row =
        Object.keys(set).length === 0
          ? found
          : db
              .update(t.workItems)
              .set({ ...set, updatedAt: now })
              .where(eq(t.workItems.id, found.id))
              .returning()
              .get();
    }
    learnPrefix(db, address, now);
    return row;
  });
}

// ------------------------------------------------------------ pull requests

/** The stored pull request for an address: made, or filled in (a title, its project). */
export function upsertPullRequest(
  db: Db,
  address: PullRequestAddress,
  title: string | null = null,
): PullRequestRow {
  return atomic(db, () => {
    const now = Date.now();
    const projectId = projectOfRepo(db, address.host, address.repoPath, address.forge);
    const found = db
      .select()
      .from(t.pullRequests)
      .where(
        and(
          eq(t.pullRequests.host, address.host),
          eq(t.pullRequests.repoPath, address.repoPath),
          eq(t.pullRequests.number, address.number),
        ),
      )
      .get();
    let row: PullRequestRow;
    if (!found) {
      row = db
        .insert(t.pullRequests)
        .values({
          id: newId(),
          forge: address.forge,
          host: address.host,
          repoPath: address.repoPath,
          number: address.number,
          url: address.url,
          projectId,
          title,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
    } else {
      const set: Partial<PullRequestRow> = {};
      if (found.title === null && title) set.title = title;
      if (found.projectId === null && projectId) set.projectId = projectId;
      row =
        Object.keys(set).length === 0
          ? found
          : db
              .update(t.pullRequests)
              .set({ ...set, updatedAt: now })
              .where(eq(t.pullRequests.id, found.id))
              .returning()
              .get();
    }
    // A key in the title (PRJ-1176: fix the cart) says which work item it carries.
    for (const key of keysIn(row.title)) {
      const item = db
        .select({ id: t.workItems.id })
        .from(t.workItems)
        .where(eq(t.workItems.ref, key))
        .get();
      if (item) linkWorkItemPullRequest(db, item.id, row.id, 'title');
    }
    return row;
  });
}

// -------------------------------------------------------------------- links

/** Links a work item to a pull request that carries it; an existing link keeps its source. */
export function linkWorkItemPullRequest(
  db: Db,
  workItemId: string,
  pullRequestId: string,
  source: LinkSource,
): void {
  db.insert(t.workItemPullRequests)
    .values({ workItemId, pullRequestId, source, createdAt: Date.now() })
    .onConflictDoNothing()
    .run();
}

/** Links a session to a work item; `main` makes it the session's own (and no other). */
export function linkSessionWorkItem(
  db: Db,
  sessionId: string,
  workItemId: string,
  source: LinkSource,
  main = false,
): void {
  atomic(db, () => {
    if (main) {
      db.update(t.sessionWorkItems)
        .set({ main: false })
        .where(
          and(
            eq(t.sessionWorkItems.sessionId, sessionId),
            ne(t.sessionWorkItems.workItemId, workItemId),
          ),
        )
        .run();
    }
    db.insert(t.sessionWorkItems)
      .values({ sessionId, workItemId, main, source, createdAt: Date.now() })
      .onConflictDoNothing()
      .run();
    if (main) {
      db.update(t.sessionWorkItems)
        .set({ main: true })
        .where(
          and(
            eq(t.sessionWorkItems.sessionId, sessionId),
            eq(t.sessionWorkItems.workItemId, workItemId),
          ),
        )
        .run();
    }
  });
}

/** Links a session to a pull request; `created` and `main` are only ever turned on here. */
export function linkSessionPullRequest(
  db: Db,
  sessionId: string,
  pullRequestId: string,
  source: LinkSource,
  { main = false, created = false }: { main?: boolean; created?: boolean } = {},
): void {
  atomic(db, () => {
    if (main) {
      db.update(t.sessionPullRequests)
        .set({ main: false })
        .where(
          and(
            eq(t.sessionPullRequests.sessionId, sessionId),
            ne(t.sessionPullRequests.pullRequestId, pullRequestId),
          ),
        )
        .run();
    }
    db.insert(t.sessionPullRequests)
      .values({ sessionId, pullRequestId, main, created, source, createdAt: Date.now() })
      .onConflictDoNothing()
      .run();
    const set: { main?: boolean; created?: boolean } = {};
    if (main) set.main = true;
    if (created) set.created = true;
    if (Object.keys(set).length > 0) {
      db.update(t.sessionPullRequests)
        .set(set)
        .where(
          and(
            eq(t.sessionPullRequests.sessionId, sessionId),
            eq(t.sessionPullRequests.pullRequestId, pullRequestId),
          ),
        )
        .run();
    }
  });
}

/** Pairs a session vouches for: its own work item × its own pull request and the ones it opened. */
function sessionPairs(db: Db, sessionId: string): [string, string][] {
  const items = db
    .select({ id: t.sessionWorkItems.workItemId })
    .from(t.sessionWorkItems)
    .where(and(eq(t.sessionWorkItems.sessionId, sessionId), eq(t.sessionWorkItems.main, true)))
    .all();
  if (items.length === 0) return [];
  const pulls = db
    .select({ id: t.sessionPullRequests.pullRequestId })
    .from(t.sessionPullRequests)
    .where(
      and(
        eq(t.sessionPullRequests.sessionId, sessionId),
        or(eq(t.sessionPullRequests.main, true), eq(t.sessionPullRequests.created, true)),
      ),
    )
    .all();
  return items.flatMap((item) => pulls.map((pull): [string, string] => [item.id, pull.id]));
}

function linkSessionWork(db: Db, sessionId: string): void {
  for (const [item, pull] of sessionPairs(db, sessionId)) {
    linkWorkItemPullRequest(db, item, pull, 'session');
  }
}

/**
 * Drops the pairs a session no longer vouches for (its ticket or pull request
 * changed), unless another session still does.
 */
function unlinkStalePairs(db: Db, sessionId: string, before: [string, string][]): void {
  const now = new Set(sessionPairs(db, sessionId).map(([w, p]) => `${w} ${p}`));
  for (const [item, pull] of before) {
    if (now.has(`${item} ${pull}`)) continue;
    const other = db
      .select({ id: t.sessionWorkItems.sessionId })
      .from(t.sessionWorkItems)
      .innerJoin(
        t.sessionPullRequests,
        eq(t.sessionPullRequests.sessionId, t.sessionWorkItems.sessionId),
      )
      .where(
        and(
          eq(t.sessionWorkItems.workItemId, item),
          eq(t.sessionWorkItems.main, true),
          ne(t.sessionWorkItems.sessionId, sessionId),
          eq(t.sessionPullRequests.pullRequestId, pull),
          or(eq(t.sessionPullRequests.main, true), eq(t.sessionPullRequests.created, true)),
        ),
      )
      .get();
    if (other) continue;
    db.delete(t.workItemPullRequests)
      .where(
        and(
          eq(t.workItemPullRequests.workItemId, item),
          eq(t.workItemPullRequests.pullRequestId, pull),
          eq(t.workItemPullRequests.source, 'session'),
        ),
      )
      .run();
  }
}

const sessionExists = (db: Db, sessionId: string) =>
  db.select({ id: t.sessions.id }).from(t.sessions).where(eq(t.sessions.id, sessionId)).get() !==
  undefined;

/**
 * Brings a session's links in line with its own fields: its project (from its
 * folder, or the name it was given), its ticket and its pull request. Keeps
 * the `project` text the project's name. `projectName` is a name just set by
 * a person (null: cleared); left undefined, the folder decides unless the
 * text names some other project.
 */
export function syncSession(
  db: Db,
  sessionId: string,
  { projectName }: { projectName?: string | null } = {},
): void {
  atomic(db, () => {
    const row = db.select().from(t.sessions).where(eq(t.sessions.id, sessionId)).get();
    if (!row) return;
    const pairsBefore = sessionPairs(db, sessionId);
    let project: ProjectRow | null = null;
    if (projectName !== undefined) {
      project = projectName ? projectNamed(db, projectName) : null;
    } else {
      // A throwaway folder (a temporary directory) belongs to no project.
      const fromFolder =
        row.cwd && !throwawayFolder(row.cwd)
          ? projectForFolder(db, row.cwd, row.host ?? HOST)
          : null;
      const named =
        row.project !== null &&
        row.project !== fromFolder?.name &&
        row.project !== deriveProject(row.cwd);
      project = named && row.project ? projectNamed(db, row.project) : fromFolder;
    }
    const projectId = project?.id ?? null;
    const projectText = project?.name ?? (projectName === undefined ? row.project : null);
    if (row.projectId !== projectId || row.project !== projectText) {
      db.update(t.sessions)
        .set({ projectId, project: projectText })
        .where(eq(t.sessions.id, sessionId))
        .run();
    }

    // A work item removed for good is not made again from the session's ticket text.
    const found = row.ticket ? workItemAddress(db, row.ticket, project) : null;
    const address = found && !workItemRemoved(db, found.ref) ? found : null;
    if (address) {
      linkSessionWorkItem(db, sessionId, upsertWorkItem(db, address).id, 'session', true);
    } else {
      db.update(t.sessionWorkItems)
        .set({ main: false })
        .where(eq(t.sessionWorkItems.sessionId, sessionId))
        .run();
    }

    const pull = row.prUrl ? parsePullRequestUrl(row.prUrl) : null;
    if (pull) {
      const pr = upsertPullRequest(db, pull);
      linkSessionPullRequest(db, sessionId, pr.id, 'session', { main: true });
    } else {
      db.update(t.sessionPullRequests)
        .set({ main: false })
        .where(eq(t.sessionPullRequests.sessionId, sessionId))
        .run();
    }
    unlinkStalePairs(db, sessionId, pairsBefore);
    linkSessionWork(db, sessionId);
  });
}

/** Links what a URL a session published or mentioned points at: a pull request or an issue. */
export function linkUrl(db: Db, sessionId: string, url: string, source: LinkSource): boolean {
  const pull = parsePullRequestUrl(url);
  const issue = pull ? null : parseWorkItemUrl(url);
  if (!pull && !issue) return false;
  return atomic(db, () => {
    if (!sessionExists(db, sessionId)) return false;
    if (pull) linkSessionPullRequest(db, sessionId, upsertPullRequest(db, pull).id, source);
    if (issue && !workItemRemoved(db, issue.ref)) {
      linkSessionWorkItem(db, sessionId, upsertWorkItem(db, issue).id, source);
    }
    return true;
  });
}

export interface RefLike {
  kind: string;
  value: string;
  label: string | null;
  created: boolean;
}

/** Key prefixes worth linking when a transcript mentions a key: trackers known, or some session's own ticket. */
function trustedPrefixes(db: Db): Set<string> {
  const rows = db
    .select({ key: t.workItems.key })
    .from(t.workItems)
    .where(
      or(
        ne(t.workItems.tracker, 'unknown'),
        inArray(
          t.workItems.id,
          db
            .select({ id: t.sessionWorkItems.workItemId })
            .from(t.sessionWorkItems)
            .where(eq(t.sessionWorkItems.main, true)),
        ),
      ),
    )
    .all();
  return new Set(rows.filter((r) => ticketKey(r.key)).map((r) => keyPrefix(r.key)));
}

/**
 * Links the pull requests, issues and tickets a session's transcript names.
 * A bare key is linked only when its prefix is already trusted, so look-alikes
 * (ISO-8601, an example ABC-123) stay out. Returns the keys left out.
 */
export function linkRefs(db: Db, sessionId: string, refs: Iterable<RefLike>): string[] {
  const skipped: string[] = [];
  atomic(db, () => {
    if (!sessionExists(db, sessionId)) return;
    let trusted: Set<string> | null = null;
    for (const ref of refs) {
      if (ref.kind === 'pr' || ref.kind === 'link') {
        const pull = parsePullRequestUrl(ref.value);
        if (pull) {
          const pr = upsertPullRequest(db, pull, ref.label);
          linkSessionPullRequest(db, sessionId, pr.id, 'transcript', { created: ref.created });
          continue;
        }
        const issue = parseWorkItemUrl(ref.value);
        if (issue && !workItemRemoved(db, issue.ref)) {
          linkSessionWorkItem(db, sessionId, upsertWorkItem(db, issue).id, 'transcript');
        }
        continue;
      }
      if (ref.kind !== 'ticket') continue;
      const key = ticketKey(ref.value);
      if (!key) continue;
      trusted ??= trustedPrefixes(db);
      if (!trusted.has(keyPrefix(key))) {
        skipped.push(key);
        continue;
      }
      const address = workItemAddress(db, key, null);
      // A mention does not bring back a work item removed for good.
      if (address && !workItemRemoved(db, address.ref)) {
        linkSessionWorkItem(db, sessionId, upsertWorkItem(db, address).id, 'transcript');
      }
    }
    linkSessionWork(db, sessionId);
  });
  return skipped;
}

// ------------------------------------------------------------------ backfill

export interface BackfillReport {
  sessions: number;
  /** Transcript ticket mentions left out because their prefix is not trusted. */
  skippedMentions: string[];
}

/**
 * Builds the work model from what the store already holds: every session's
 * folder, ticket and pull request, the link items, then the transcripts'
 * references (last, so the prefixes the first two taught are trusted).
 * Safe to run again: it only adds and fills in.
 */
export function backfillWork(db: Db): BackfillReport {
  return atomic(db, () => {
    const sessions = db.select({ id: t.sessions.id }).from(t.sessions).all();
    for (const { id } of sessions) syncSession(db, id);
    const links = db
      .select({ sessionId: t.items.sessionId, url: t.items.url })
      .from(t.items)
      .where(isNotNull(t.items.url))
      .all();
    for (const link of links) if (link.url) linkUrl(db, link.sessionId, link.url, 'item');
    const refs = db
      .select()
      .from(t.activityRefs)
      .where(inArray(t.activityRefs.kind, ['pr', 'link', 'ticket']))
      .all();
    const bySession = new Map<string, RefLike[]>();
    for (const ref of refs) {
      const list = bySession.get(ref.sessionId) ?? [];
      list.push({ kind: ref.kind, value: ref.value, label: ref.label, created: ref.created === 1 });
      bySession.set(ref.sessionId, list);
    }
    // Pull requests and URLs first everywhere, so keys learned anywhere are trusted.
    const urls = (list: RefLike[]) => list.filter((r) => r.kind !== 'ticket');
    for (const [id, list] of bySession) linkRefs(db, id, urls(list));
    const skippedMentions: string[] = [];
    for (const [id, list] of bySession) {
      skippedMentions.push(
        ...linkRefs(
          db,
          id,
          list.filter((r) => r.kind === 'ticket'),
        ),
      );
    }
    return { sessions: sessions.length, skippedMentions };
  });
}
