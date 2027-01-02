// Keeps what a tracker answered for a project's board (docs/tickets-board.md, "What is kept"), one
// transaction a source, so a page never meets half an answer:
//
//   an answer    every ticket in it is stored as it is now. One that is missing from a full answer
//                was finished long ago (its row goes) or is not there any more (it is gone, and
//                shown as that for a week). Missing from a cut answer it proves nothing: its row goes
//   a failure    only that it failed, and why; the tickets of the last answer stay
//
// What is read anew when something else is asked, or answers: another repository, key or filter
// (`scope`), another GitHub Project, or the issues in place of one (`board`).
//
// No work item is made here. Those there are, because a session has or named the ticket, take the
// title, state and type over, as the provider sync would bring them (sync.ts).
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { TicketSourceName } from '../../shared/types.ts';
import { atomic, type Db } from '../db.ts';
import {
  type BoardFacts,
  DONE_MS,
  DRAFT_ISSUE,
  type IssueFacts,
  type IssueReading,
  PULL_REQUEST,
} from '../providers/issues.ts';
import * as t from '../schema.ts';
import { matchWorkItems } from './match.ts';

type BoardTicketRow = typeof t.boardTickets.$inferSelect;
type BoardReadRow = typeof t.boardReads.$inferSelect;

/** How long a ticket that is not there any more is shown as gone. */
export const GONE_MS = 7 * 24 * 3_600_000;

/** One source of one project, and what was asked of it. */
export interface SourceOf {
  projectId: string;
  source: TicketSourceName;
  scope: string;
}

/** How each source's last reading went. */
export function lastReads(db: Db, projectId: string): Map<string, BoardReadRow> {
  const rows = db.select().from(t.boardReads).where(eq(t.boardReads.projectId, projectId)).all();
  return new Map(rows.map((row) => [row.source, row]));
}

const ofSource = ({ projectId, source }: SourceOf) =>
  and(eq(t.boardTickets.projectId, projectId), eq(t.boardTickets.source, source));

/** What another scope left goes before this one's is stored. Returns the scope's own last read. */
function startScope(db: Db, of: SourceOf): BoardReadRow | null {
  const last = lastReads(db, of.projectId).get(of.source) ?? null;
  if (!last || last.scope === of.scope) return last;
  db.delete(t.boardTickets).where(ofSource(of)).run();
  db.delete(t.boardReads)
    .where(and(eq(t.boardReads.projectId, of.projectId), eq(t.boardReads.source, of.source)))
    .run();
  return null;
}

/** What GitHub's last answer said of the repository's Projects; null for none, and for other sources. */
export function boardFacts(row: BoardReadRow | null | undefined): BoardFacts | null {
  try {
    const facts: unknown = JSON.parse(row?.board ?? 'null');
    return facts && typeof facts === 'object' ? (facts as BoardFacts) : null;
  } catch {
    return null;
  }
}

/** The Project an answer's tickets are of, as one word; empty for none. */
const projectIn = (facts: BoardFacts | null | undefined): string =>
  facts?.project ? `${facts.project.owner}/${facts.project.number}`.toLowerCase() : '';

function saveRead(db: Db, of: SourceOf, set: Partial<BoardReadRow> & { triedAt: number }): void {
  db.insert(t.boardReads)
    .values({ ...of, ...set })
    .onConflictDoUpdate({ target: [t.boardReads.projectId, t.boardReads.source], set })
    .run();
}

const projectThere = (db: Db, id: string) =>
  db.select({ id: t.projects.id }).from(t.projects).where(eq(t.projects.id, id)).get() !==
  undefined;

/** Keeps that a source could not be read. Returns whether the board says anything new by it. */
export function keepFailure(db: Db, of: SourceOf, problem: string, now: number): boolean {
  return atomic(db, () => {
    if (!projectThere(db, of.projectId)) return false;
    const last = startScope(db, of);
    saveRead(db, of, { problem, triedAt: now });
    return last?.problem !== problem;
  });
}

/** The names of the statuses, each where it was first seen. */
export function statusesIn(text: string | null | undefined): string[] {
  try {
    const list: unknown = JSON.parse(text ?? '[]');
    return Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

/** More than any tracker has in one project: those of a scope that keeps being renamed stop here. */
const MOST_STATUSES = 200;

/** The columns' names in their order: the tracker's own list when it gives one, else as first seen. */
function statusesOf(reading: IssueReading, last: BoardReadRow | null): string[] {
  const names = new Set(reading.statuses ?? statusesIn(last?.statuses));
  if (!reading.statuses) for (const { state } of reading.tickets) if (state) names.add(state);
  return [...names].slice(0, MOST_STATUSES);
}

/** A ticket's row as this answer has it, without when it was read. */
const rowOf = (of: SourceOf, ticket: IssueFacts, place: number) => ({
  projectId: of.projectId,
  source: of.source,
  ref: ticket.ref,
  key: ticket.key,
  title: ticket.title,
  url: ticket.url,
  kind: ticket.kind,
  state: ticket.state,
  stateCategory: ticket.stateCategory,
  status: ticket.status ?? null,
  labels: ticket.labels === null ? null : JSON.stringify(ticket.labels),
  place,
  updatedAt: ticket.updatedAt,
  closedAt: ticket.closedAt,
  goneAt: null,
  goneWhy: null,
});

const differs = (row: BoardTicketRow, next: ReturnType<typeof rowOf>): boolean =>
  (Object.keys(next) as (keyof typeof next)[]).some((key) => row[key] !== next[key]);

const rowsOf = (db: Db, of: SourceOf): BoardTicketRow[] =>
  db.select().from(t.boardTickets).where(ofSource(of)).all();

/** The open tickets this answer came without although the last one of the same kind had them. */
export function missingFrom(db: Db, of: SourceOf, reading: IssueReading): string[] {
  const last = lastReads(db, of.projectId).get(of.source);
  if (!reading.full || last?.scope !== of.scope) return [];
  if (projectIn(boardFacts(last)) !== projectIn(reading.board)) return [];
  const answered = new Set(reading.tickets.map((x) => x.ref));
  return rowsOf(db, of)
    .filter((r) => r.goneAt === null && r.stateCategory !== 'done' && !answered.has(r.ref))
    .map((r) => r.ref);
}

/** Keeps a source's answer. Returns whether the board shows anything else by it. */
export function keepReading(db: Db, of: SourceOf, reading: IssueReading, now: number): boolean {
  return atomic(db, () => {
    if (!projectThere(db, of.projectId)) return false;
    const last = startScope(db, of);
    const board = reading.board ? JSON.stringify(reading.board) : null;
    // Another Project, or none any more: what the one before had is not gone from this one.
    if (projectIn(boardFacts(last)) !== projectIn(reading.board)) {
      db.delete(t.boardTickets).where(ofSource(of)).run();
    }
    const stored = new Map(rowsOf(db, of).map((row) => [row.ref, row]));
    const statuses = JSON.stringify(statusesOf(reading, last));
    let changed =
      last === null ||
      last.readAt === null ||
      last.problem !== null ||
      last.total !== reading.total ||
      (last.cut !== 0) !== reading.cut ||
      last.board !== board ||
      last.statuses !== statuses;

    const answered = new Set<string>();
    for (const [place, ticket] of reading.tickets.entries()) {
      answered.add(ticket.ref);
      const next = rowOf(of, ticket, place);
      const row = stored.get(ticket.ref);
      // Most are as they were: those are only marked as read, all at once below.
      if (row && !differs(row, next)) continue;
      changed = true;
      db.insert(t.boardTickets)
        .values({ ...next, readAt: now })
        .onConflictDoUpdate({
          target: [t.boardTickets.projectId, t.boardTickets.source, t.boardTickets.ref],
          set: { ...next, readAt: now },
        })
        .run();
    }

    const out: string[] = [];
    const gone: string[] = [];
    for (const row of stored.values()) {
      if (answered.has(row.ref)) continue;
      if (row.goneAt !== null) {
        if (now - row.goneAt > GONE_MS) out.push(row.ref);
      } else if (
        reading.full &&
        row.stateCategory !== 'done' &&
        reading.lost?.get(row.ref) !== 'done' &&
        // Not seen for longer than a finished one is shown: it may have been finished since.
        now - row.readAt < DONE_MS
      ) {
        gone.push(row.ref);
      } else out.push(row.ref);
    }
    const among = (refs: string[]) => and(ofSource(of), inArray(t.boardTickets.ref, refs));
    if (out.length > 0) db.delete(t.boardTickets).where(among(out)).run();
    if (gone.length > 0) db.update(t.boardTickets).set({ goneAt: now }).where(among(gone)).run();
    const archived = gone.filter((ref) => reading.lost?.get(ref) === 'archived');
    if (archived.length > 0) {
      db.update(t.boardTickets).set({ goneWhy: 'archived' }).where(among(archived)).run();
    }
    if (out.length > 0 || gone.length > 0) changed = true;
    db.update(t.boardTickets)
      .set({ readAt: now })
      .where(and(ofSource(of), isNull(t.boardTickets.goneAt)))
      .run();

    saveRead(db, of, {
      readAt: now,
      triedAt: now,
      problem: null,
      total: reading.total,
      cut: reading.cut ? 1 : 0,
      statuses,
      board,
    });
    return refresh(db, of, reading.tickets, now) || changed;
  });
}

/** Brings the work items of these tickets up to date, as a sync would. Makes none. */
function refresh(db: Db, of: SourceOf, all: readonly IssueFacts[], now: number): boolean {
  // A pull request has the numbers of the issues and is none; a draft is not one yet.
  const tickets = all.filter((x) => x.kind !== PULL_REQUEST && x.kind !== DRAFT_ISSUE);
  const items = matchWorkItems(db, of.source, tickets);
  let changed = false;
  for (const ticket of tickets) {
    for (const item of items.get(ticket.ref) ?? []) {
      const facts = {
        title: ticket.title,
        state: ticket.state,
        stateCategory: ticket.stateCategory,
        type: ticket.kind,
      };
      const same =
        item.title === facts.title &&
        item.state === facts.state &&
        item.stateCategory === facts.stateCategory &&
        item.type === facts.type;
      if (!same) changed = true;
      db.update(t.workItems)
        .set({
          ...facts,
          fetchedAt: now,
          syncAttemptAt: now,
          syncError: null,
          syncFailures: 0,
          ...(same ? {} : { updatedAt: now }),
        })
        .where(eq(t.workItems.id, item.id))
        .run();
    }
  }
  return changed;
}
