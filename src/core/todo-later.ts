// To do items put off (docs/scheduling.md, "Later"): what brings an item back is a reminder linked
// to it (`reminders.link_todo_id`), made for that alone and marked by `created_via`. While its
// entry is still to fire the item is away; once it fired, or was cancelled, the item is back. Such a
// reminder is nobody's own: no list, agenda or command shows it, and it raises no notice. Records
// (records.ts) and waits (questions.ts) end one here, so this file reads the store and nothing else.
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from './db.ts';
import { DAY } from './schedule.ts';
import { cancelEntry, moveEntry } from './schedule-store.ts';
import * as t from './schema.ts';

/** `reminders.created_via` of one that brings a To do item back. */
export const LATER_VIA = 'later';
/** An item does not expire while it is away, nor this long after it came back. */
export const LATER_GRACE_MS = 3 * DAY;

export interface PutOff {
  /** The session the item is of. */
  sessionId: string;
  reminderId: string;
  entryId: string;
  /** Away until then; null once it is back. */
  until: number | null;
  /** When it came back at its time; null while away, and for one brought back before. */
  backAt: number | null;
  /** When it stopped being away, however it did; null while away. */
  endedAt: number | null;
}

const linked = and(
  eq(t.schedules.targetKind, 'reminder'),
  eq(t.schedules.targetId, t.reminders.id),
);

/** The open items the owner put off, by id: where each stands now. */
export function putOffs(db: Db): Map<string, PutOff> {
  const rows = db
    .select({
      id: t.workRecords.id,
      sessionId: t.workRecords.sessionId,
      reminderId: t.reminders.id,
      entryId: t.schedules.id,
      state: t.schedules.state,
      nextAt: t.schedules.nextAt,
      lastAt: t.schedules.lastAt,
      cancelledAt: t.schedules.cancelledAt,
    })
    .from(t.reminders)
    .innerJoin(t.workRecords, eq(t.workRecords.id, t.reminders.linkTodoId))
    .innerJoin(t.schedules, linked)
    .where(and(eq(t.reminders.createdVia, LATER_VIA), isNull(t.workRecords.closedAt)))
    .orderBy(asc(t.schedules.updatedAt))
    .all();
  const out = new Map<string, PutOff>();
  for (const { id, state, nextAt, lastAt, cancelledAt, ...ids } of rows) {
    if (state === 'active') {
      out.set(id, { ...ids, until: nextAt ?? 0, backAt: null, endedAt: null });
    } else if (out.get(id)?.until == null) {
      const backAt = cancelledAt === null ? lastAt : null;
      out.set(id, { ...ids, until: null, backAt, endedAt: cancelledAt ?? lastAt ?? 0 });
    }
  }
  return out;
}

/** Gives an item that is away another time to come back. */
export function movePutOff(db: Db, off: PutOff, until: number, now: number): void {
  if (!moveEntry(db, off.entryId, ['active'], 'active', { nextAt: until }, now)) return;
  db.update(t.reminders)
    .set({ startAt: until, updatedAt: now })
    .where(eq(t.reminders.id, off.reminderId))
    .run();
}

/**
 * Brings these items back now, where they are away; returns those that were. owner: their own
 * press; session: it changed the item, or a call of it waits for the answer; gone: the item closed.
 */
export function endPutOff(
  db: Db,
  ids: readonly string[],
  why: 'owner' | 'session' | 'gone',
  now: number,
): string[] {
  if (ids.length === 0) return [];
  const away = db
    .select({ id: t.reminders.linkTodoId, reminderId: t.reminders.id, entryId: t.schedules.id })
    .from(t.reminders)
    .innerJoin(t.schedules, linked)
    .where(
      and(
        eq(t.reminders.createdVia, LATER_VIA),
        inArray(t.reminders.linkTodoId, [...ids]),
        eq(t.schedules.state, 'active'),
      ),
    )
    .all();
  return away.flatMap(({ id, reminderId, entryId }) => {
    if (!id || !cancelEntry(db, entryId, why === 'owner' ? 'owner' : 'vitrine', why, now)) {
      return [];
    }
    db.update(t.reminders)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(t.reminders.id, reminderId))
      .run();
    return [id];
  });
}
