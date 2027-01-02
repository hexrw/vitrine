// Which of the store's work items are a board's tickets, and which tickets were removed for good
// (docs/tickets-board.md). Mostly the same `ref`. An issue of a repository may be there under two
// more: as its project's own key (WEB-142 is issue #142, issue-keys.ts), and with the repository's
// name in other capitals; those are matched by the repository and the number. A Jira key is one
// site's: PRJ-12 of another site with a project PRJ is another ticket.
import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { TicketSourceName } from '../../shared/types.ts';
import type { Db } from '../db.ts';
import * as t from '../schema.ts';

type WorkItemRow = typeof t.workItems.$inferSelect;

/** host/owner/repo#12 taken apart, in lower case; null for a key. */
function issueOf(ref: string): { host: string; scope: string; number: number } | null {
  const m = /^([^/]+)\/(.+)#(\d+)$/.exec(ref);
  if (!m?.[1] || !m[2]) return null;
  return { host: m[1].toLowerCase(), scope: m[2].toLowerCase(), number: Number(m[3]) };
}

const issueId = (host: string, scope: string, n: number) =>
  `${host.toLowerCase()}/${scope.toLowerCase()}#${n}`;

const siteOf = (url: string | null): string | null =>
  URL.parse(url ?? '')?.host.toLowerCase() ?? null;

/** The work items of these tickets, by the ticket's ref. */
export function matchWorkItems(
  db: Db,
  source: TicketSourceName,
  tickets: readonly { ref: string; url: string | null }[],
): Map<string, WorkItemRow[]> {
  const out = new Map<string, WorkItemRow[]>();
  if (tickets.length === 0) return out;
  const add = (ref: string | undefined, row: WorkItemRow) => {
    if (ref !== undefined) out.set(ref, [...(out.get(ref) ?? []), row]);
  };
  if (source === 'jira') {
    const rows = db
      .select()
      .from(t.workItems)
      .where(
        and(
          inArray(
            t.workItems.ref,
            tickets.map((x) => x.ref),
          ),
          // A key that is an issue of a repository, or Linear's, is another ticket.
          inArray(t.workItems.tracker, ['jira', 'unknown', 'other']),
        ),
      )
      .all();
    const sites = new Map(tickets.map((x) => [x.ref, siteOf(x.url)]));
    for (const row of rows) {
      const site = sites.get(row.ref);
      // One named by its key alone has no site yet.
      if (!site || row.host === null || row.host.toLowerCase() === site) add(row.ref, row);
    }
    return out;
  }
  const byIssue = new Map<string, string>();
  const repos = new Map<string, { host: string; scope: string }>();
  for (const { ref } of tickets) {
    const issue = issueOf(ref);
    if (!issue) continue;
    byIssue.set(issueId(issue.host, issue.scope, issue.number), ref);
    repos.set(`${issue.host}/${issue.scope}`, issue);
  }
  if (repos.size === 0) return out;
  const rows = db
    .select()
    .from(t.workItems)
    .where(
      and(
        isNotNull(t.workItems.number),
        or(
          ...[...repos.values()].map(({ host, scope }) =>
            and(eq(t.workItems.host, host), sql`lower(${t.workItems.scope}) = ${scope}`),
          ),
        ),
      ),
    )
    .all();
  for (const row of rows) {
    if (row.host && row.scope && row.number !== null) {
      add(byIssue.get(issueId(row.host, row.scope, row.number)), row);
    }
  }
  return out;
}

/** The pull requests these tickets are, by ref, each with the sessions that opened or own it. */
export function matchPullRequests(
  db: Db,
  tickets: readonly { ref: string }[],
): Map<string, { pull: typeof t.pullRequests.$inferSelect; sessions: string[] }> {
  const out = new Map<string, { pull: typeof t.pullRequests.$inferSelect; sessions: string[] }>();
  const numbers = new Map<string, string>();
  for (const { ref } of tickets) {
    const at = issueOf(ref);
    if (at) numbers.set(issueId(at.host, at.scope, at.number), ref);
  }
  if (numbers.size === 0) return out;
  const rows = db
    .select({ pull: t.pullRequests, session: t.sessions.id })
    .from(t.pullRequests)
    .leftJoin(
      t.sessionPullRequests,
      and(
        eq(t.sessionPullRequests.pullRequestId, t.pullRequests.id),
        or(eq(t.sessionPullRequests.main, true), eq(t.sessionPullRequests.created, true)),
      ),
    )
    .leftJoin(
      t.sessions,
      and(eq(t.sessions.id, t.sessionPullRequests.sessionId), eq(t.sessions.archived, 0)),
    )
    .where(
      inArray(
        t.pullRequests.number,
        [...numbers.keys()].map((id) => Number(id.slice(id.lastIndexOf('#') + 1))),
      ),
    )
    .all();
  for (const { pull, session } of rows) {
    const ref = numbers.get(issueId(pull.host, pull.repoPath, pull.number));
    if (!ref) continue;
    const found = out.get(ref) ?? { pull, sessions: [] };
    if (session) found.sessions.push(session);
    out.set(ref, found);
  }
  return out;
}

/** Whether a ticket was removed for good in Vitrine, whichever way its work item was called. */
export function removedTickets(
  db: Db,
  issueKeyPrefix: string | null,
): (ticket: { source: string; ref: string }) => boolean {
  const rows = db.select({ ref: t.removedWorkItems.ref }).from(t.removedWorkItems).all();
  const removed = new Set(rows.map((row) => row.ref.toLowerCase()));
  if (removed.size === 0) return () => false;
  return ({ source, ref }) => {
    if (removed.has(ref.toLowerCase())) return true;
    const issue = source !== 'jira' && issueKeyPrefix ? issueOf(ref) : null;
    return issue !== null && removed.has(`${issueKeyPrefix}-${issue.number}`.toLowerCase());
  };
}
