// The ticket a session was started for (docs/tickets-board.md, "A session keeps its ticket"). A start
// that named one keeps it beside the hosted record (`start_tickets`), since the Claude session it
// belongs to is not known yet: keepStartTicket. Once it is, and its row is there, the ticket becomes
// that session's own: giveStartTickets, called where rows are made and mirrored (sessions.ts,
// store.ts) and right after a start. Given once, so what the owner sets later stays.
//
// The ticket named at the start is known, one read from a session's name or folder is a guess: it
// wins over the guess (a worktree called issue-12 reads as a key ISSUE-12), and never over a ticket
// somebody set.
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { oneLine, type TicketFacts } from '../../shared/ticket-start.ts';
import { atomic, type Db } from '../db.ts';
import { deriveTicket } from '../derive.ts';
import { parseWorkItemUrl, ticketKey, type WorkItemAddress } from '../forge.ts';
import { liftRemovedTicket } from '../removed.ts';
import * as t from '../schema.ts';
import { syncSession, upsertWorkItem, workItemAddress } from '../work.ts';

type StartTicketRow = typeof t.startTickets.$inferSelect;

/** Longer than any tracker's own titles. */
const TITLE_MAX = 500;

/** A ticket as it is kept: its key as people write it, also when its address was given for it. */
function asKept(ticket: TicketFacts): Pick<StartTicketRow, 'key' | 'title' | 'url'> | null {
  const named = ticket.key.trim();
  if (!named) return null;
  const address = parseWorkItemUrl(named);
  return {
    key: address?.key ?? ticketKey(named) ?? named,
    title: oneLine(ticket.title ?? '', TITLE_MAX) || null,
    url: (ticket.url ?? '').trim() || address?.url || null,
  };
}

/** Keeps the ticket a session was started for, and gives it at once when its session is known. */
export function keepStartTicket(
  db: Db,
  hostedId: string,
  ticket: TicketFacts | null | undefined,
  now = Date.now(),
): void {
  const kept = ticket ? asKept(ticket) : null;
  if (!kept) return;
  db.insert(t.startTickets)
    .values({ hostedId, ...kept, createdAt: now })
    .onConflictDoNothing()
    .run();
  giveStartTickets(db, now);
}

/** The tickets kept for these hosted sessions, given or not. */
export function startTicketsOf(db: Db, hostedIds: readonly string[]): Map<string, StartTicketRow> {
  if (hostedIds.length === 0) return new Map();
  const rows = db
    .select()
    .from(t.startTickets)
    .where(inArray(t.startTickets.hostedId, [...hostedIds]))
    .all();
  return new Map(rows.map((row) => [row.hostedId, row]));
}

/** Those not given yet whose Claude session is known and has its row. */
const due = (db: Db) =>
  db
    .select({ start: t.startTickets, session: t.sessions })
    .from(t.startTickets)
    .innerJoin(t.hostedSessions, eq(t.hostedSessions.id, t.startTickets.hostedId))
    .innerJoin(t.sessions, eq(t.sessions.id, t.hostedSessions.claudeSessionId))
    .where(isNull(t.startTickets.givenAt))
    .orderBy(t.startTickets.createdAt)
    .all();

/** Whether giveStartTickets has something to do; read without the write lock. */
export const startTicketsDue = (db: Db): boolean => due(db).length > 0;

/**
 * Makes each kept ticket whose session is known now that session's own. Returns the sessions that
 * got one. A ticket set by hand stays, and the kept one is then done with too.
 */
export function giveStartTickets(db: Db, now = Date.now()): string[] {
  if (!startTicketsDue(db)) return [];
  return atomic(db, () => {
    const given: string[] = [];
    for (const { start, session } of due(db)) {
      const guess = deriveTicket(session.name, session.cwd);
      if (session.ticket === null || session.ticket === guess) {
        give(db, start, session);
        if (session.ticket !== null) forgetGuess(db, session.id, session.ticket);
        given.push(session.id);
      }
      db.update(t.startTickets)
        .set({ givenAt: now })
        .where(eq(t.startTickets.hostedId, start.hostedId))
        .run();
    }
    return given;
  });
}

/** What the kept address names, when that is the very ticket of the kept key. */
function addressOf(start: StartTicketRow): WorkItemAddress | null {
  const address = parseWorkItemUrl(start.url);
  return address && address.key.toUpperCase() === start.key.toUpperCase() ? address : null;
}

function give(db: Db, start: StartTicketRow, session: typeof t.sessions.$inferSelect): void {
  const address = addressOf(start);
  let ticket = start.key;
  if (address) {
    liftRemovedTicket(db, address.url);
    // Its address says where it lives: the site of a Jira key nobody has seen before.
    const item = upsertWorkItem(db, address);
    if (item.title === null && start.title) {
      db.update(t.workItems).set({ title: start.title }).where(eq(t.workItems.id, item.id)).run();
    }
    // #12 means the repository of the session's project. Started elsewhere, only the address says it.
    const project = session.projectId
      ? db.select().from(t.projects).where(eq(t.projects.id, session.projectId)).get()
      : undefined;
    const meant = workItemAddress(db, start.key, project ?? null);
    if (meant?.ref !== address.ref && address.url) ticket = address.url;
  }
  // As setSession (store.ts) does, which this cannot call: store.ts calls it.
  db.update(t.sessions).set({ ticket }).where(eq(t.sessions.id, session.id)).run();
  liftRemovedTicket(db, ticket);
  syncSession(db, session.id);
}

/**
 * A key read out of a folder's name was linked as the session's ticket before the real one was
 * given. When nothing but that guess knows it, it is no ticket: it goes, instead of staying on the
 * session's page as one it mentions.
 */
function forgetGuess(db: Db, sessionId: string, guess: string): void {
  const item = db
    .select({ id: t.workItems.id })
    .from(t.workItems)
    .where(
      and(
        eq(t.workItems.ref, guess),
        eq(t.workItems.tracker, 'unknown'),
        isNull(t.workItems.title),
        isNull(t.workItems.url),
      ),
    )
    .get();
  if (!item) return;
  const links = db
    .select()
    .from(t.sessionWorkItems)
    .where(eq(t.sessionWorkItems.workItemId, item.id))
    .all();
  const pulls = db
    .select({ id: t.workItemPullRequests.pullRequestId })
    .from(t.workItemPullRequests)
    .where(eq(t.workItemPullRequests.workItemId, item.id))
    .all();
  const onlyHere = links.every((l) => l.sessionId === sessionId && !l.main);
  if (onlyHere && pulls.length === 0) {
    db.delete(t.workItems).where(eq(t.workItems.id, item.id)).run();
  }
}
