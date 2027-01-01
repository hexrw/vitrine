// Taking back the newest change a session made of a memory by itself (docs/long-living.md, "A
// routine's memory"): a handoff, or a change of a lesson. The owner's: what they took back stays out.
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { LongLastChange, LongLessonVersion } from '../../shared/types.ts';
import { atomic, type Db } from '../db.ts';
import * as t from '../schema.ts';
import { changeLesson, type LessonRow } from './lessons.ts';
import { LongError, statesOf } from './memory.ts';

type Version = typeof t.longLessonVersions.$inferSelect;
type Newest =
  | { what: 'state'; id: string; at: number }
  | { what: 'lesson'; row: LessonRow; version: Version; at: number };

/** What a session, or Vitrine for it, does to a lesson that can be taken back. */
const TAKEN_BACK: readonly string[] = [
  'added',
  'again',
  'dropped',
] satisfies LongLessonVersion['change'][];

/** The newest version of each lesson of a memory. */
function newestVersions(db: Db, memoryId: string): { row: LessonRow; version: Version }[] {
  const [l, v] = [t.longLessons, t.longLessonVersions];
  const rows = db.select().from(l).where(eq(l.memoryId, memoryId)).all();
  if (rows.length === 0) return [];
  const versions = db
    .select()
    .from(v)
    .where(
      inArray(
        v.lessonId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(desc(v.n))
    .all();
  return rows.flatMap((row) => {
    const version = versions.find((x) => x.lessonId === row.id);
    return version ? [{ row, version }] : [];
  });
}

function newest(db: Db, memoryId: string): Newest | null {
  const [state] = statesOf(db, memoryId, 1);
  const changes: Newest[] = newestVersions(db, memoryId)
    // One the owner touched since is theirs.
    .filter(({ version }) => version.by !== 'owner' && TAKEN_BACK.includes(version.change))
    .map(({ row, version }): Newest => ({ what: 'lesson', row, version, at: version.at }));
  if (state) changes.push({ what: 'state', id: state.id, at: state.at });
  // Two lessons that became one are taken back through the one they became (`added`).
  return changes.sort((a, b) => b.at - a.at)[0] ?? null;
}

/** What Undo would take back now, for the page; null when nothing. */
export function lastChange(db: Db, memoryId: string): LongLastChange | null {
  const last = newest(db, memoryId);
  if (!last) return null;
  if (last.what === 'state') return { what: 'state', lesson: null, at: last.at };
  return {
    what: last.version.change as LongLessonVersion['change'],
    lesson: { ref: `l${last.row.n}`, rule: last.row.rule },
    at: last.at,
  };
}

/** Takes it back. `at`: the change the owner saw, so that one made meanwhile is not taken instead. */
export function undoLast(db: Db, memoryId: string, at: number, now = Date.now()): void {
  atomic(db, () => {
    const last = newest(db, memoryId);
    if (!last) throw new LongError('There is nothing to take back.', 409);
    if (last.at !== at) throw new LongError('It changed again meanwhile: look first.', 409);
    if (last.what === 'state') {
      db.update(t.longTexts)
        .set({ state: 'dropped', decidedAt: now })
        .where(eq(t.longTexts.id, last.id))
        .run();
      return;
    }
    const { row, version } = last;
    const undone = (of: LessonRow, values: Partial<LessonRow>) =>
      changeLesson(db, of, values, { change: 'undone', by: 'owner' }, now);
    if (version.change === 'dropped') {
      undone(row, { state: 'kept', why: null });
      return;
    }
    if (version.change === 'again') {
      const v = t.longLessonVersions;
      const before = db
        .select()
        .from(v)
        .where(and(eq(v.lessonId, row.id), eq(v.n, version.n - 1)))
        .get();
      undone(row, {
        count: Math.max(1, row.count - 1),
        // Counted again after it was dropped: it is dropped again.
        ...(before?.change === 'dropped' ? { state: 'dropped', why: before.why } : {}),
      });
      return;
    }
    // Written, or made of two: those come back.
    for (const old of newestVersions(db, memoryId)) {
      if (old.version.change === 'merged' && old.row.mergedInto === `l${row.n}`)
        undone(old.row, { state: 'kept', mergedInto: null });
    }
    undone(row, { state: 'dropped' });
  });
}
