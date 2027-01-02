// Lessons shared within a project (docs/long-living.md, "Shared with the project"): a lesson one
// long-living session proved comes to the project's other ones at their start, and what they say of it
// goes back to its row: once more with what shows it, or that it does not hold there.
//
// The owner shares and stops. A session, and Vitrine at the third time a lesson is seen, only propose.
// A shared lesson is one row in two columns, `scope` (session, proposed, project) and `project_id`:
// dropped or merged by its session, it is shared no more, and no other rule takes its place by itself.
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import {
  byUse,
  LESSON_LINE_MAX,
  lessonMoment,
  SHARE_PROPOSALS_MAX,
  SHARED_CHARS,
  SHARED_MAX,
  SHARED_REF,
  sharedLine,
  sharedRef,
} from '../../shared/long.ts';
import type { LongAuthor, LongReturn, LongSharedLesson } from '../../shared/types.ts';
import { atomic, type Db } from '../db.ts';
import { getHosted } from '../hosted.ts';
import { knownProjectOf } from '../project-sections.ts';
import { redact } from '../redact.ts';
import * as t from '../schema.ts';
import { getSession } from '../store.ts';
import {
  changeLesson,
  type LessonRow,
  proofOf,
  RETURNS,
  returnNote,
  sameLesson,
  sharingOf,
} from './lessons.ts';
import {
  getMemory,
  isLong,
  LongError,
  type MemoryRow,
  memoryName,
  routineMemory,
} from './memory.ts';

/** The project a memory is of: its session's, or its routine's; null for a folder of none. */
export function projectOf(
  db: Db,
  { sessionId, hostedId, routineId }: Pick<MemoryRow, 'sessionId' | 'hostedId' | 'routineId'>,
): string | null {
  if (routineId) {
    const r = t.routines;
    const routine = db
      .select({ projectId: r.projectId, cwd: r.cwd })
      .from(r)
      .where(eq(r.id, routineId))
      .get();
    return routine ? (routine.projectId ?? knownProjectOf(db, routine.cwd)) : null;
  }
  const session = sessionId ? getSession(db, sessionId) : null;
  if (session?.projectId) return session.projectId;
  const cwd = session?.cwd ?? (hostedId ? getHosted(db, hostedId)?.cwd : null);
  return cwd ? knownProjectOf(db, cwd) : null;
}

const scopeTo = (
  db: Db,
  row: LessonRow,
  values: Pick<LessonRow, 'scope' | 'projectId'>,
  what: Parameters<typeof changeLesson>[3],
  now: number,
) => changeLesson(db, row, values, what, now);

const shares = ['shared', 'unshared', 'share-proposed', 'share-declined'];

/** The last word on sharing a lesson, with why; null when nobody spoke of it. */
function lastWord(db: Db, lessonId: string) {
  const v = t.longLessonVersions;
  return (
    db
      .select({ change: v.change, why: v.why })
      .from(v)
      .where(and(eq(v.lessonId, lessonId), inArray(v.change, shares)))
      .orderBy(desc(v.n))
      .get() ?? null
  );
}

/** What is proved enough for other sessions: something shows it, or it is the owner's own word. */
const proven = (row: LessonRow): boolean =>
  proofOf(row.proof).length > 0 || row.by === 'owner' || row.pinned === 1;

/** The project a lesson would go to; refuses one that cannot be shared. */
function shareable(db: Db, memory: MemoryRow, row: LessonRow): string {
  const ref = `l${row.n}`;
  if (row.state !== 'kept') throw new LongError(`${ref} is not a kept lesson.`, 409);
  const project = projectOf(db, memory);
  if (!project)
    throw new LongError(
      'It belongs to no project, so there is no other session to share with.',
      409,
    );
  if (!proven(row))
    throw new LongError(`Nothing shows ${ref} yet: a lesson is shared once something does.`, 409);
  return project;
}

/** The owner's: the project's other long-living sessions get it from their next start on. */
export function shareLesson(
  db: Db,
  memory: MemoryRow,
  row: LessonRow,
  now = Date.now(),
): LessonRow {
  const project = shareable(db, memory, row);
  if (sharingOf(row) === 'shared') return row;
  return scopeTo(
    db,
    row,
    { scope: 'project', projectId: project },
    { change: 'shared', by: 'owner' },
    now,
  );
}

/** The owner's: no other session gets it any more; of a proposal: it is turned down. */
export function unshareLesson(db: Db, row: LessonRow, now = Date.now()): LessonRow {
  const was = sharingOf(row);
  if (was === 'none') return row;
  return scopeTo(
    db,
    row,
    { scope: 'session', projectId: null },
    { change: was === 'shared' ? 'unshared' : 'share-declined', by: 'owner' },
    now,
  );
}

/**
 * Proposes to share a lesson: a session's own, or Vitrine's at the third time it was seen. It waits for
 * the owner, and one they turned down or took back is not proposed again.
 */
export function proposeShare(
  db: Db,
  memory: MemoryRow,
  row: LessonRow,
  { by, why }: { by: Exclude<LongAuthor, 'owner'>; why: string | null },
  now = Date.now(),
): LessonRow {
  const ref = `l${row.n}`;
  const text = why?.replace(/\s+/g, ' ').trim() || null;
  if (text && text.length > LESSON_LINE_MAX)
    throw new LongError(`Why is one line of at most ${LESSON_LINE_MAX} characters.`);
  if (text && redact(text) !== text) throw new LongError('That holds what looks like a secret.');
  const project = shareable(db, memory, row);
  const was = sharingOf(row);
  if (was === 'shared') throw new LongError(`${ref} is shared already.`, 409);
  if (was === 'proposed') throw new LongError(`${ref} waits for the owner already.`, 409);
  const last = lastWord(db, row.id)?.change;
  if (last === 'share-declined' || last === 'unshared')
    throw new LongError(`The owner does not want ${ref} shared.`, 409);
  if (row.count < 2)
    throw new LongError(`${ref} was seen once: a lesson is proposed once it was seen again.`, 409);
  const l = t.longLessons;
  const waiting = db
    .select({ id: l.id })
    .from(l)
    .where(and(eq(l.memoryId, memory.id), eq(l.scope, 'proposed'), eq(l.state, 'kept')))
    .all().length;
  if (waiting >= SHARE_PROPOSALS_MAX)
    throw new LongError(`${waiting} lessons wait for the owner already.`, 409);
  return scopeTo(
    db,
    row,
    { scope: 'proposed', projectId: project },
    { change: 'share-proposed', by, why: text },
    now,
  );
}

/** A memory while its session is long-living, or its routine keeps one; else null. */
export function inUse(db: Db, memoryId: string): MemoryRow | null {
  const own = getMemory(db, memoryId);
  const memory = own?.routineId ? routineMemory(db, own.routineId) : own;
  return isLong(memory) ? memory : null;
}

/** Why a proposed one would be shared. */
export const proposedWhy = (db: Db, lessonId: string): string | null =>
  lastWord(db, lessonId)?.why ?? null;

/** Every lesson that waits for the owner's word on sharing, newest first. */
export function shareProposals(
  db: Db,
): { memory: MemoryRow; row: LessonRow; why: string | null }[] {
  const l = t.longLessons;
  return db
    .select()
    .from(l)
    .where(and(eq(l.scope, 'proposed'), eq(l.state, 'kept')))
    .orderBy(desc(l.updatedAt))
    .all()
    .flatMap((row) => {
      const memory = inUse(db, row.memoryId);
      return memory ? [{ memory, row, why: proposedWhy(db, row.id) }] : [];
    });
}

// ------------------------------------------------------------------ what came back

type Said = { lessonId: string; memory: string } & Pick<LongReturn, 'change' | 'why' | 'at'>;

/** What the sessions that got them said of these lessons, newest first. */
function saidOf(db: Db, lessonIds: readonly string[], since = 0): Said[] {
  if (lessonIds.length === 0) return [];
  const v = t.longLessonVersions;
  return db
    .select()
    .from(v)
    .where(and(inArray(v.lessonId, [...lessonIds]), inArray(v.change, [...RETURNS])))
    .orderBy(desc(v.at), desc(v.n))
    .all()
    .flatMap((row) => {
      const note = returnNote(row.why);
      return note && row.at >= since
        ? [
            {
              lessonId: row.lessonId,
              memory: note.memory,
              change: row.change as LongReturn['change'],
              why: note.why,
              at: row.at,
            },
          ]
        : [];
    });
}

/** The same for the page, by lesson. */
export function returnsOf(
  db: Db,
  lessonIds: readonly string[],
  since = 0,
): Map<string, LongReturn[]> {
  const found = new Map<string, LongReturn[]>();
  for (const { lessonId, memory, ...said } of saidOf(db, lessonIds, since)) {
    const list = found.get(lessonId) ?? [];
    list.push({ ...said, from: memoryName(db, memory) });
    found.set(lessonId, list);
  }
  return found;
}

// ------------------------------------------------------------------ what a session gets

function ofDeletedRoutine(db: Db, memoryId: string): boolean {
  const id = getMemory(db, memoryId)?.routineId;
  if (!id) return false;
  const r = t.routines;
  const state = db.select({ state: r.state }).from(r).where(eq(r.id, id)).get()?.state;
  return state === undefined || state === 'deleted';
}

/** The lessons shared with a memory's project by its others, those that come back first. */
export function sharedFor(db: Db, memory: MemoryRow, room = SHARED_CHARS): LongSharedLesson[] {
  const project = projectOf(db, memory);
  if (!project) return [];
  const l = t.longLessons;
  const rows = db
    .select()
    .from(l)
    .where(
      and(
        eq(l.scope, 'project'),
        eq(l.projectId, project),
        eq(l.state, 'kept'),
        ne(l.memoryId, memory.id),
      ),
    )
    .all()
    // A deleted routine has no page to stop it on, so what it shared goes with it.
    .filter((r) => !ofDeletedRoutine(db, r.memoryId));
  if (rows.length === 0) return [];
  const said = saidOf(
    db,
    rows.map((r) => r.id),
  );
  const facts = (r: LessonRow) => ({
    n: r.n,
    count: r.count,
    pinned: r.pinned === 1,
    createdAt: r.createdAt,
    seenAt: r.seenAt ?? r.createdAt,
    came: r.came,
    cameAt: r.cameAt,
  });
  let chars = 0;
  let loaded = 0;
  return rows
    .sort((a, b) => byUse(facts(a), facts(b)))
    .map((row) => {
      const of = said.filter((s) => s.lessonId === row.id);
      const owner = getMemory(db, row.memoryId);
      const lesson: LongSharedLesson = {
        id: row.id,
        ref: sharedRef(row.id),
        rule: row.rule,
        happened: row.happened,
        when: row.moment !== null && lessonMoment(row.moment) ? row.moment : null,
        proof: proofOf(row.proof),
        count: row.count,
        createdAt: row.createdAt,
        from: memoryName(db, row.memoryId) ?? 'a session',
        owner: owner?.routineId ?? owner?.sessionId ?? owner?.hostedId ?? null,
        confirmed: of.filter((s) => s.change === 'confirmed').length,
        contradicted: of.filter((s) => s.change === 'contradicted').length,
        said: of.find((s) => s.memory === memory.id)?.change ?? null,
        loaded: false,
      };
      // What it said does not hold here, and what it knows itself, cost it no room.
      if (lesson.said === 'contradicted' || loaded >= SHARED_MAX) return lesson;
      if (sameLesson(db, memory.id, row.rule)?.state === 'kept') return lesson;
      const { length } = sharedLine(lesson);
      if (chars + length + 1 > room) return lesson;
      chars += length + 1;
      loaded++;
      return { ...lesson, loaded: true };
    });
}

/** A lesson another session shared, by the short name this one reads; refuses in words. */
export function findShared(db: Db, memory: MemoryRow, ref: string): LessonRow {
  const wanted = ref.trim().toLowerCase();
  const found = SHARED_REF.test(wanted)
    ? sharedFor(db, memory).filter((l) => l.ref === wanted)
    : [];
  const l = t.longLessons;
  const row =
    found.length === 1 && found[0]
      ? db.select().from(l).where(eq(l.id, found[0].id)).get()
      : undefined;
  if (!row)
    throw new LongError(`No shared lesson ${ref} (vitrine lesson list names those you got).`, 404);
  return row;
}

/** Another session's proof as the lesson keeps it: a record or an event is a name of that session's. */
const proofFrom = (memory: MemoryRow, proof: string): string =>
  /^[a-z]{1,2}\d+$/i.test(proof) ? `${proof}@${memory.id.slice(-6)}` : proof;

/** It showed itself in another session as well: counted once more, with what shows it there. */
export function confirmShared(
  db: Db,
  memory: MemoryRow,
  row: LessonRow,
  proof: readonly string[],
  now = Date.now(),
): LessonRow {
  const known = proofOf(row.proof);
  const added = proof.map((p) => proofFrom(memory, p)).filter((p) => !known.includes(p));
  if (added.length === 0)
    throw new LongError(
      proof.length === 0
        ? 'Name what shows it happened here too (--proof).'
        : 'That was counted already.',
      proof.length === 0 ? 400 : 409,
    );
  return atomic(db, () =>
    changeLesson(
      db,
      row,
      { count: row.count + 1, proof: JSON.stringify([...known, ...added]), seenAt: now, came: 0 },
      { change: 'confirmed', by: 'session', why: JSON.stringify({ memory: memory.id, why: null }) },
      now,
    ),
  );
}

/** It does not hold in another session: a note for the owner. Its words and its count stay as they are. */
export function contradictShared(
  db: Db,
  memory: MemoryRow,
  row: LessonRow,
  why: string,
  now = Date.now(),
): LessonRow {
  const text = why.replace(/\s+/g, ' ').trim();
  if (!text) throw new LongError('Say what you saw instead (--why).');
  if (text.length > LESSON_LINE_MAX)
    throw new LongError(`Say it in one line of at most ${LESSON_LINE_MAX} characters.`);
  if (redact(text) !== text) throw new LongError('That holds what looks like a secret.');
  const said = saidOf(db, [row.id]).find((s) => s.memory === memory.id);
  if (said?.change === 'contradicted') throw new LongError('You said so already.', 409);
  return changeLesson(
    db,
    row,
    {},
    {
      change: 'contradicted',
      by: 'session',
      why: JSON.stringify({ memory: memory.id, why: text }),
    },
    now,
  );
}
