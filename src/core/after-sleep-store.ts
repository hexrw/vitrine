// The rows of carrying on after the Mac slept (docs/scheduling.md, "After the Mac slept"): an entry
// of kind `after-sleep` in `schedules` per stop (its id made from the hosted session and the error
// entry's uuid, so a restart of the server never types twice), its run in `schedule_runs` as a
// wake-up's (when, the context read again, the cache, the spend baseline). The kinds and the
// payload are open sets: no migration. The rules are after-sleep.ts.
import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNull, ne, or } from 'drizzle-orm';
import type { CarryOnView } from '../shared/types.ts';
import type { Db } from './db.ts';
import { DAY, type Gap, type ScheduleWhy } from './schedule.ts';
import { getSchedule, type RunRow, type ScheduleRow } from './schedule-store.ts';
import * as t from './schema.ts';

export const CARRY_ON_KIND = 'after-sleep';

/**
 * What an open run is called in the server's words (the hooks' spend notes, the `wake-limit`
 * notice): the glossary's one word for its entry's kind (AFTER_SLEEP and WAKE_UP in the web's
 * glossary-terminal.ts), a carry-on for one after the Mac slept, else a wake-up.
 */
export const runWord = (kind: string | null | undefined): 'carry-on' | 'wake-up' =>
  kind === CARRY_ON_KIND ? 'carry-on' : 'wake-up';
/** Typed ones the session page shows: of the last week, at most this many. */
const SHOWN_DAYS = 7;
const SHOWN_DONE = 5;

/** A carry-on's details, kept as the entry's payload. */
export interface CarryOnPayload {
  /** The error entry's uuid (or time) and time, and its apiError. */
  stopKey: string;
  stopAt: number;
  apiError: string | null;
  /** What the clock read when it decided: the context, what a cold re-read costs, the model. */
  tokens: number | null;
  coldUsd: number | null;
  model: string | null;
}

/** One stop's entry id: c- and 16 hex digits of the hosted session and the stop's key. */
export function carryOnId(hostedId: string, stopKey: string): string {
  return `c-${createHash('sha256').update(`${hostedId}\n${stopKey}`).digest('hex').slice(0, 16)}`;
}

export function carryOnPayload(row: Pick<ScheduleRow, 'payload'>): CarryOnPayload {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = row.payload ? JSON.parse(row.payload) : {};
    if (parsed && typeof parsed === 'object') raw = parsed as Record<string, unknown>;
  } catch {
    raw = {};
  }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    stopKey: str(raw.stopKey) ?? '',
    stopAt: num(raw.stopAt) ?? 0,
    apiError: str(raw.apiError),
    tokens: num(raw.tokens),
    coldUsd: num(raw.coldUsd),
    model: str(raw.model),
  };
}

/**
 * Writes a stop's entry: active (about to be typed) or held (for the owner). Null when the stop
 * has one already: each stop is acted on once, across restarts.
 */
export function createCarryOn(
  db: Db,
  c: {
    hostedId: string;
    sessionId: string | null;
    state: 'active' | 'held';
    why: ScheduleWhy | null;
    payload: CarryOnPayload;
  },
  now: number,
): ScheduleRow | null {
  const row = {
    id: carryOnId(c.hostedId, c.payload.stopKey),
    kind: CARRY_ON_KIND,
    action: 'wake',
    payload: JSON.stringify(c.payload),
    targetKind: 'hosted',
    targetId: c.hostedId,
    sessionId: c.sessionId,
    ruleKind: 'once',
    rule: String(c.payload.stopAt),
    tz: null,
    followMacTz: 0,
    nextAt: null,
    lastAt: null,
    state: c.state,
    why: c.why,
    missed: 'skip',
    lateMs: 0,
    note: null,
    chain: 0,
    condition: null,
    machine: '',
    createdBy: 'vitrine',
    createdByRef: null,
    createdVia: 'api',
    createdAt: now,
    updatedAt: now,
    cancelledAt: null,
    cancelledBy: null,
  } satisfies ScheduleRow;
  const done = db.insert(t.schedules).values(row).onConflictDoNothing().run();
  return done.changes > 0 ? row : null;
}

/** A carry-on entry by its id; null for any other entry. */
export function getCarryOn(db: Db, id: string): ScheduleRow | null {
  const row = getSchedule(db, id);
  return row?.kind === CARRY_ON_KIND ? row : null;
}

/** Carry-ons the clock typed into this hosted session since `since` (the owner's not counted). */
export function automaticSince(db: Db, hostedId: string, since: number): number {
  return db
    .select({ id: t.scheduleRuns.id })
    .from(t.scheduleRuns)
    .innerJoin(t.schedules, eq(t.schedules.id, t.scheduleRuns.scheduleId))
    .where(
      and(
        eq(t.schedules.kind, CARRY_ON_KIND),
        eq(t.schedules.targetId, hostedId),
        gte(t.scheduleRuns.firedAt, since),
        or(isNull(t.scheduleRuns.why), ne(t.scheduleRuns.why, 'owner')),
      ),
    )
    .all().length;
}

/** Every held carry-on, oldest first. */
export function heldCarryOns(db: Db): ScheduleRow[] {
  return db
    .select()
    .from(t.schedules)
    .where(and(eq(t.schedules.kind, CARRY_ON_KIND), eq(t.schedules.state, 'held')))
    .orderBy(t.schedules.createdAt)
    .all();
}

/** The recorded sleeps of the Mac that ended since `since`, for the matcher. */
export function asleepSince(db: Db, since: number): Gap[] {
  return db
    .select()
    .from(t.clockGaps)
    .where(and(eq(t.clockGaps.why, 'asleep'), gte(t.clockGaps.toAt, since)))
    .all()
    .map((g) => ({ from: g.fromAt, to: g.toAt, why: 'asleep' as const }));
}

/** An entry and its run as the session page shows it. */
export function carryOnView(row: ScheduleRow, run: RunRow | null): CarryOnView {
  const p = carryOnPayload(row);
  const typed = row.state === 'done' && run !== null;
  return {
    id: row.id,
    state: row.state === 'held' ? 'held' : 'done',
    why: row.state === 'held' ? row.why : null,
    stoppedAt: p.stopAt,
    at: typed ? (run.startedAt ?? run.firedAt) : null,
    by: typed ? (run.why === 'owner' ? 'owner' : 'clock') : null,
    cache: typed ? (run.cache === 'warm' ? 'warm' : 'gone') : null,
    tokens: typed ? (run.tokens ?? p.tokens) : p.tokens,
    coldUsd: p.coldUsd,
  };
}

/** One carry-on as the page shows it, with its latest run; null for any other entry. */
export function carryOnViewOf(db: Db, id: string): CarryOnView | null {
  const row = getCarryOn(db, id);
  if (!row) return null;
  const run =
    db
      .select()
      .from(t.scheduleRuns)
      .where(eq(t.scheduleRuns.scheduleId, id))
      .orderBy(desc(t.scheduleRuns.firedAt))
      .get() ?? null;
  return carryOnView(row, run);
}

/**
 * A Claude session's carry-ons for its page: the held ones, then those typed in the last week (at
 * most five), newest first. The clock cancels a held one whose session was archived or removed,
 * or whose owner typed since.
 */
export function carryOnViews(db: Db, sessionId: string, now: number): CarryOnView[] {
  const rows = db
    .select()
    .from(t.schedules)
    .where(
      and(
        eq(t.schedules.kind, CARRY_ON_KIND),
        eq(t.schedules.sessionId, sessionId),
        or(
          eq(t.schedules.state, 'held'),
          and(eq(t.schedules.state, 'done'), gte(t.schedules.lastAt, now - SHOWN_DAYS * DAY)),
        ),
      ),
    )
    .orderBy(desc(t.schedules.createdAt))
    .all();
  if (rows.length === 0) return [];
  const runs = new Map<string, RunRow>();
  for (const run of db
    .select()
    .from(t.scheduleRuns)
    .where(
      inArray(
        t.scheduleRuns.scheduleId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(t.scheduleRuns.firedAt)
    .all()) {
    runs.set(run.scheduleId, run);
  }
  const held = rows.filter((r) => r.state === 'held');
  const done = rows.filter((r) => r.state === 'done').slice(0, SHOWN_DONE);
  return [...held, ...done].map((r) => carryOnView(r, runs.get(r.id) ?? null));
}
