// What was removed for good stays gone (src/core/removal.ts removes it; docs/data-and-sync.md,
// "Removed for good"): every importer asks here before it makes a session or a work item again.
//
// A session's id stays in removed_sessions until its transcript is written after the removal:
// resumed from Claude Code, it is a session again and comes back, read anew from its transcript
// (its usage, kept at the removal, is taken away first: reading it again adds it again; the
// indexer does the same when it first finds the transcript of a session with no cursor).
// Its record also says where its kept usage counts on the Usage page (its project and main work
// item): readers there name it as removed (removedKeeps in src/core/usage.ts).
// A command or hook from the session itself (ensureSession) means it runs again too. A work item's
// identity stays in removed_work_items until a person picks or links that ticket again.
import { statSync } from 'node:fs';
import { eq, or, sql } from 'drizzle-orm';
import type { Db } from './db.ts';
import { parseWorkItemUrl } from './forge.ts';
import { forgetKeptUsage } from './history.ts';
import { locateTranscript } from './indexer.ts';
import * as t from './schema.ts';

/** When a session was removed for good; null when it was not, or has come back. */
export function sessionRemovedAt(db: Db, id: string): number | null {
  return (
    db
      .select({ at: t.removedSessions.removedAt })
      .from(t.removedSessions)
      .where(eq(t.removedSessions.id, id))
      .get()?.at ?? null
  );
}

/**
 * Ends a removed session's record: it is a session again. Its kept usage goes when its
 * transcript is here to be read again from the start, which adds it anew. Returns whether there
 * was a record. Inside the caller's transaction.
 */
export function liftRemovedSession(db: Db, id: string, cwd: string | null): boolean {
  if (sessionRemovedAt(db, id) === null) return false;
  db.delete(t.removedSessions).where(eq(t.removedSessions.id, id)).run();
  if (locateTranscript(id, cwd) !== null) forgetKeptUsage(db, id);
  return true;
}

/** When a session's transcript was last written, epoch ms; null when there is none here. */
export function transcriptWrittenAt(id: string, cwd: string | null): number | null {
  const path = locateTranscript(id, cwd);
  if (!path) return null;
  try {
    return Math.trunc(statSync(path).mtimeMs);
  } catch {
    return null;
  }
}

/**
 * Whether an importer leaves a session out: removed for good, and its transcript not written
 * since (`writtenAt`, epoch ms, null when unknown). Written after the removal, it was resumed:
 * the record is lifted and the importer brings the session back.
 */
export function staysRemoved(
  db: Db,
  id: string,
  writtenAt: number | null,
  cwd: string | null,
): boolean {
  const at = sessionRemovedAt(db, id);
  if (at === null) return false;
  if (writtenAt === null || writtenAt <= at) return true;
  liftRemovedSession(db, id, cwd);
  return false;
}

/** Whether a work item of this identity (work_items.ref) was removed for good. */
export function workItemRemoved(db: Db, ref: string): boolean {
  return (
    db
      .select({ ref: t.removedWorkItems.ref })
      .from(t.removedWorkItems)
      .where(eq(t.removedWorkItems.ref, ref))
      .get() !== undefined
  );
}

/**
 * A person picked or linked a ticket on purpose (the New session dialog's ticket, `vitrine
 * session new --ticket`, a ticket set on a session): a work item removed for good under that key
 * or address may come back. Returns whether a record was lifted.
 */
export function liftRemovedTicket(db: Db, ticket: string | null | undefined): boolean {
  const text = ticket?.trim() ?? '';
  if (!text) return false;
  const ref = parseWorkItemUrl(text)?.ref ?? text;
  const upper = text.toUpperCase();
  return (
    db
      .delete(t.removedWorkItems)
      .where(
        or(
          eq(t.removedWorkItems.ref, ref),
          sql`upper(${t.removedWorkItems.ref}) = ${upper}`,
          sql`upper(${t.removedWorkItems.key}) = ${upper}`,
        ),
      )
      .returning({ ref: t.removedWorkItems.ref })
      .all().length > 0
  );
}
