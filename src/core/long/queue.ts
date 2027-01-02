// What a long-living session has left to do (docs/long-living.md, "Next"): its steps in their order,
// kept by the session with `vitrine next` and by its owner on the page. A step may wait for a question
// or an action item of the session, for a teammate's task, or for a time. Nothing in a step is an
// approval: it is data.
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { QUEUE_MAX, STEP_MAX } from '../../shared/long-keep.ts';
import { typedWords } from '../../shared/typed-words.ts';
import type { LongAuthor, LongItem, LongItemState } from '../../shared/types.ts';
import { parseRef } from '../card.ts';
import { atomic, type Db, newId } from '../db.ts';
import { findRecord } from '../records.ts';
import { redact } from '../redact.ts';
import * as t from '../schema.ts';
import { teammateRef, teammateTask } from '../team-messages.ts';
import { LongError, type MemoryRow } from './memory.ts';

export type QueueRow = typeof t.longQueue.$inferSelect;

const OPEN: readonly LongItemState[] = ['doing', 'open'];
/** Closed ones a page and `vitrine next --all` show. */
export const CLOSED_SHOWN = 10;

const isOpen = (row: Pick<QueueRow, 'state'>) => (OPEN as readonly string[]).includes(row.state);

const rowsOf = (db: Db, memoryId: string): QueueRow[] =>
  db
    .select()
    .from(t.longQueue)
    .where(and(eq(t.longQueue.memoryId, memoryId), inArray(t.longQueue.state, [...OPEN])))
    .orderBy(asc(t.longQueue.place), asc(t.longQueue.n))
    .all();

/** Whether a question or action item of the session is still open. */
function refOpen(db: Db, sessionId: string | null, ref: string): boolean {
  const short = parseRef(ref);
  if (!sessionId || !short) return false;
  const record = findRecord(db, sessionId, short.kind, short.position);
  return record !== null && record.closedAt === null;
}

/** What a step waits for: the owner's answer, a teammate's task, or nothing that is still open. */
function waitsOn(db: Db, memory: Whose, ref: string): 'owner' | 'team' | null {
  const mate = teammateRef(ref);
  if (mate) return teammateTask(db, memory.hostedId, mate).state === 'open' ? 'team' : null;
  return refOpen(db, memory.sessionId, ref) ? 'owner' : null;
}

const toItem = (db: Db, memory: Whose, row: QueueRow, now: number): LongItem => ({
  id: row.id,
  ref: `n${row.n}`,
  text: row.text,
  state: row.state as LongItemState,
  by: row.by as LongAuthor,
  waits: row.waits,
  until: row.untilAt,
  held: !isOpen(row)
    ? null
    : ((row.waits ? waitsOn(db, memory, row.waits) : null) ??
      (row.untilAt !== null && row.untilAt > now ? 'time' : null)),
  proof: row.proof,
  why: row.why,
  createdAt: row.createdAt,
  closedAt: row.closedAt,
});

type Whose = Pick<MemoryRow, 'id' | 'sessionId' | 'hostedId'>;

/** The open steps, in order. */
export const openItems = (db: Db, memory: Whose, now = Date.now()): LongItem[] =>
  rowsOf(db, memory.id).map((row) => toItem(db, memory, row, now));

/** The last ones closed, newest first. */
export const closedItems = (
  db: Db,
  memory: Whose,
  limit = CLOSED_SHOWN,
  now = Date.now(),
): LongItem[] =>
  db
    .select()
    .from(t.longQueue)
    .where(
      and(
        eq(t.longQueue.memoryId, memory.id),
        inArray(t.longQueue.state, ['done', 'dropped'] satisfies LongItemState[]),
      ),
    )
    .orderBy(desc(t.longQueue.closedAt), desc(t.longQueue.n))
    .limit(limit)
    .all()
    .map((row) => toItem(db, memory, row, now));

/** When the steps last changed; 0 without any. */
export const queueChangedAt = (db: Db, memoryId: string): number =>
  db
    .select({ at: t.longQueue.updatedAt })
    .from(t.longQueue)
    .where(eq(t.longQueue.memoryId, memoryId))
    .orderBy(desc(t.longQueue.updatedAt))
    .get()?.at ?? 0;

/** A step closed since `since` counts as work: done with something to show, or dropped by its owner. */
export const provenSince = (db: Db, memoryId: string, since: number): boolean =>
  db
    .select()
    .from(t.longQueue)
    .where(and(eq(t.longQueue.memoryId, memoryId), eq(t.longQueue.state, 'done')))
    .orderBy(desc(t.longQueue.closedAt))
    .limit(CLOSED_SHOWN)
    .all()
    .some((row) => row.proof !== null && (row.closedAt ?? 0) >= since);

function stepText(text: string): string {
  const own = typedWords(text.replace(/\s+/g, ' ')).trim();
  if (!own) throw new LongError('A step needs words: one line that says what to do.');
  if (redact(own) !== own) {
    throw new LongError(
      'That looks like a secret (a key, a token or a password), so it was not kept: keep it in the vault.',
    );
  }
  if (own.length > STEP_MAX) {
    throw new LongError(
      `A step is one line of at most ${STEP_MAX} characters; this is ${own.length}.`,
    );
  }
  return own;
}

/** A step of this memory by its id or its short name (n4). */
export function findItem(db: Db, memory: Whose, ref: string): QueueRow {
  const n = /^n(\d{1,6})$/i.exec(ref.trim())?.[1];
  const row = db
    .select()
    .from(t.longQueue)
    .where(
      and(
        eq(t.longQueue.memoryId, memory.id),
        n ? eq(t.longQueue.n, Number(n)) : eq(t.longQueue.id, ref.trim()),
      ),
    )
    .get();
  if (!row) throw new LongError(`No step ${ref} here (vitrine next lists them).`, 404);
  return row;
}

/** What a step waits for, checked: an open question or action item of the session, or a teammate's task. */
export function checkWaits(db: Db, memory: Whose, ref: string): string {
  const own = ref.trim().toLowerCase();
  const mate = teammateRef(own);
  if (mate) {
    const { state, ref: short, title } = teammateTask(db, memory.hostedId, mate);
    if (state === 'open') return short;
    throw new LongError(
      state === 'none'
        ? `${own} is no one teammate of this session (vitrine team lists them).`
        : `“${title}” has no open task to wait for: vitrine team assign gives one.`,
      state === 'none' ? 404 : 409,
    );
  }
  const short = parseRef(own);
  if (!short || (short.kind !== 'question' && short.kind !== 'action')) {
    throw new LongError(
      '--waits names a question or an action item of this session (q3, a2), or a teammate whose task it waits for (team:1a2b3c4d).',
    );
  }
  if (!refOpen(db, memory.sessionId, own)) {
    throw new LongError(`${own} is not open here (vitrine card lists them).`, 409);
  }
  return own;
}

/** The open steps' places as the given order says. */
function reorder(db: Db, rows: readonly QueueRow[], now: number): void {
  rows.forEach((row, i) => {
    if (row.place === i + 1) return;
    db.update(t.longQueue)
      .set({ place: i + 1, updatedAt: now })
      .where(eq(t.longQueue.id, row.id))
      .run();
  });
}

export interface NewStep {
  text: string;
  top?: boolean;
  waits?: string | null;
  until?: number | null;
}

export function addItem(
  db: Db,
  memory: Whose,
  step: NewStep,
  by: LongAuthor,
  now = Date.now(),
): LongItem {
  return atomic(db, () => {
    const text = stepText(step.text);
    const waits = step.waits ? checkWaits(db, memory, step.waits) : null;
    if (step.until && step.until <= now)
      throw new LongError('--until is a time that is still to come.');
    const open = rowsOf(db, memory.id);
    if (open.some((row) => row.text === text))
      throw new LongError('This step is in the list already.', 409);
    if (open.length >= QUEUE_MAX) {
      throw new LongError(`${QUEUE_MAX} steps are left already: finish or drop some first.`, 409);
    }
    const last = db
      .select({ n: t.longQueue.n })
      .from(t.longQueue)
      .where(eq(t.longQueue.memoryId, memory.id))
      .orderBy(desc(t.longQueue.n))
      .get();
    const row: QueueRow = {
      id: newId(),
      memoryId: memory.id,
      n: (last?.n ?? 0) + 1,
      place: step.top ? 0 : open.length + 1,
      text,
      state: 'open',
      by,
      waits,
      untilAt: step.until ?? null,
      proof: null,
      why: null,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      closedAt: null,
    };
    db.insert(t.longQueue).values(row).run();
    reorder(db, step.top ? [row, ...open] : [...open, row], now);
    return toItem(db, memory, row, now);
  });
}

function change(db: Db, row: QueueRow, values: Partial<QueueRow>, now: number): void {
  db.update(t.longQueue)
    .set({ ...values, updatedAt: now })
    .where(eq(t.longQueue.id, row.id))
    .run();
}

const needOpen = (row: QueueRow) => {
  if (!isOpen(row)) throw new LongError(`n${row.n} is ${row.state} already.`, 409);
};

export function startItem(db: Db, row: QueueRow, now = Date.now()): void {
  needOpen(row);
  atomic(db, () => {
    // One step at a time: the one before goes back to where it stood.
    for (const other of rowsOf(db, row.memoryId)) {
      if (other.state === 'doing' && other.id !== row.id) change(db, other, { state: 'open' }, now);
    }
    change(db, row, { state: 'doing', startedAt: row.startedAt ?? now }, now);
  });
}

export function closeItem(
  db: Db,
  row: QueueRow,
  how: { state: 'done'; proof: string | null } | { state: 'dropped'; why: string | null },
  now = Date.now(),
): void {
  needOpen(row);
  change(db, row, { ...how, closedAt: now }, now);
}

/** What an open step waits for from now on; null for neither. */
export function holdItem(
  db: Db,
  memory: Whose,
  row: QueueRow,
  { waits, until }: { waits: string | null; until: number | null },
  now = Date.now(),
): void {
  needOpen(row);
  if (until && until <= now) throw new LongError('--until is a time that is still to come.');
  change(
    db,
    row,
    { waits: waits ? checkWaits(db, memory, waits) : null, untilAt: until, state: 'open' },
    now,
  );
}

export function editItem(db: Db, row: QueueRow, text: string, now = Date.now()): void {
  needOpen(row);
  change(db, row, { text: stepText(text) }, now);
}

/** To this place among the open ones, counted from 1. */
export function moveItem(db: Db, row: QueueRow, place: number, now = Date.now()): void {
  needOpen(row);
  if (!Number.isInteger(place) || place < 1) throw new LongError('The place is a number from 1.');
  atomic(db, () => {
    const others = rowsOf(db, row.memoryId).filter((r) => r.id !== row.id);
    others.splice(Math.min(place, others.length + 1) - 1, 0, row);
    reorder(db, others, now);
  });
}
