// The score of a long-living session (docs/long-living.md, "The score"): eight numbers counted from
// recorded rows, this week against the one before. The session never grades itself, and there is no
// total, which would hide the part that got worse. A finished day is kept in `long_days`, so the score
// outlives the rows and transcripts it was counted from; today is counted when asked.
//
// The words and what counts as better are src/shared/long-score.ts.
import { and, eq, gte, inArray, isNotNull, lt } from 'drizzle-orm';
import { directionOf, ENOUGH_MS, NUMBERS } from '../../shared/long-score.ts';
import type { LongNumber, LongScore, LongScoreNumber } from '../../shared/types.ts';
import { dayOf, nextDay, startOfDay } from '../calendar.ts';
import type { Db } from '../db.ts';
import * as t from '../schema.ts';
import { addRow, daysBefore, noSpendTotals } from '../spend.ts';
import type { FactKind } from './keep-store.ts';
import type { MemoryRow } from './memory.ts';

const HOUR = 3_600_000;
/** The days shown, and how many of them are a week. */
export const SCORE_DAYS = 14;
const WEEK = 7;
/** A finished day is counted again until this long after its end: the indexer may lag behind. */
const SETTLED_MS = 12 * HOUR;

export type DayRow = typeof t.longDays.$inferSelect;

/** What the owner turned down. */
const CORRECTED: readonly FactKind[] = ['correction', 'refused', 'interrupted', 'not-right'];

const dataOf = (json: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const count = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** One day of a memory, counted from the rows. */
export function countDay(db: Db, memory: MemoryRow, day: string, now = Date.now()): DayRow {
  const from = startOfDay(day) ?? 0;
  const to = startOfDay(nextDay(day)) ?? from + 24 * HOUR;
  const e = t.longEvents;
  const events = db
    .select()
    .from(e)
    .where(and(eq(e.memoryId, memory.id), gte(e.at, from), lt(e.at, to)))
    .all()
    .map((row) => ({ kind: row.kind, data: dataOf(row.data) }));
  const of = (...kinds: string[]) => events.filter((x) => kinds.includes(x.kind));
  const sum = (kind: string, key: string) =>
    of(kind).reduce((total, x) => total + count(x.data[key]), 0);
  // A /clear gives the memory another Claude session: the day's turns name theirs.
  const sessions = [
    ...new Set(
      [memory.sessionId, ...of('turn-end').map((x) => x.data.session)].filter(
        (id): id is string => typeof id === 'string' && id !== '',
      ),
    ),
  ];
  const u = t.usageHistory;
  const spend = noSpendTotals();
  let workMs = 0;
  for (const row of db
    .select()
    .from(u)
    .where(and(inArray(u.sessionId, sessions), eq(u.day, day)))
    .all()) {
    addRow(spend, row);
    if (row.agentId === '') workMs += row.workMs;
  }
  const v = t.longLessonVersions;
  const again = db
    .select({ id: v.id })
    .from(v)
    .innerJoin(t.longLessons, eq(t.longLessons.id, v.lessonId))
    .where(
      and(
        eq(t.longLessons.memoryId, memory.id),
        eq(v.change, 'again'),
        gte(v.at, from),
        lt(v.at, to),
      ),
    )
    .all().length;
  const q = t.longQueue;
  const steps = db
    .select({ id: q.id })
    .from(q)
    .where(
      and(
        eq(q.memoryId, memory.id),
        eq(q.state, 'done'),
        isNotNull(q.proof),
        gte(q.closedAt, from),
        lt(q.closedAt, to),
      ),
    )
    .all().length;
  const r = t.workRecords;
  const checks = db
    .select({ id: r.id })
    .from(r)
    .where(
      and(
        inArray(r.sessionId, sessions),
        eq(r.kind, 'verification'),
        gte(r.createdAt, from),
        lt(r.createdAt, to),
      ),
    )
    .all().length;
  const c = t.compactRequests;
  const compactions = db
    .select({ id: c.id })
    .from(c)
    .where(and(inArray(c.sessionId, sessions), gte(c.compactedAt, from), lt(c.compactedAt, to)))
    .all().length;
  const [run, entry] = [t.scheduleRuns, t.schedules];
  const wakes = db
    .select({ id: run.id })
    .from(run)
    .innerJoin(entry, eq(entry.id, run.scheduleId))
    .where(
      and(
        eq(entry.kind, 'wake'),
        inArray(run.sessionId, sessions),
        gte(run.startedAt, from),
        lt(run.startedAt, to),
      ),
    )
    .all().length;
  const notRight = of('not-right').filter((x) => x.data.passed === true).length;
  return {
    memoryId: memory.id,
    day,
    workMs,
    usd: spend.cost,
    corrections: of(...CORRECTED).length,
    passedWrong: of('passed-wrong').length + notRight,
    idleMs: sum('idle', 'ms'),
    // A command that raised a lesson is that lesson's count already.
    again: again + of('failing').filter((x) => typeof x.data.raised !== 'string').length,
    merged: of('merged').length,
    steps,
    calls: sum('calls', 'calls'),
    wasted: sum('calls', 'wasted'),
    helpers: sum('calls', 'helpers'),
    helpersLost: sum('helpers-lost', 'count'),
    questions: of('needless-question').length,
    checks,
    nudges: of('nudge').length,
    wakes,
    compactions,
    at: now,
  };
}

const settled = (row: Pick<DayRow, 'day' | 'at'>): boolean =>
  row.at >= (startOfDay(nextDay(row.day)) ?? 0) + SETTLED_MS;

const keptDays = (db: Db, memoryId: string, from: string): Map<string, DayRow> =>
  new Map(
    db
      .select()
      .from(t.longDays)
      .where(and(eq(t.longDays.memoryId, memoryId), gte(t.longDays.day, from)))
      .all()
      .map((row) => [row.day, row]),
  );

/** The last days, oldest first, since the session became long-living. */
const lastDays = (memory: MemoryRow, now: number): string[] => {
  const [today, first] = [dayOf(now), dayOf(memory.createdAt)];
  return Array.from({ length: SCORE_DAYS }, (_, i) => daysBefore(today, SCORE_DAYS - 1 - i)).filter(
    (day) => day >= first,
  );
};

/** Keeps each finished day that is not kept for good yet; true when one was written. */
export function keepDays(db: Db, memory: MemoryRow, now = Date.now()): boolean {
  const days = lastDays(memory, now).slice(0, -1);
  const kept = keptDays(db, memory.id, days[0] ?? dayOf(now));
  let wrote = false;
  for (const day of days) {
    const before = kept.get(day);
    if (before && settled(before)) continue;
    const row = countDay(db, memory, day, now);
    db.insert(t.longDays)
      .values(row)
      .onConflictDoUpdate({ target: [t.longDays.memoryId, t.longDays.day], set: row })
      .run();
    wrote = true;
  }
  return wrote;
}

// ------------------------------------------------------------------ the two weeks

type Sums = Omit<DayRow, 'memoryId' | 'day' | 'at'>;

const sumDays =
  (rows: readonly DayRow[]) =>
  (key: keyof Sums): number =>
    rows.reduce((total, row) => total + row[key], 0);

/** null when there is nothing to divide by. */
const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);
/** A helper started yesterday may be lost today. */
const share = (a: number, b: number): number | null =>
  b > 0 ? Math.min(1, a / b) : a > 0 ? 1 : null;

const COUNTS: Readonly<Partial<Record<LongNumber, keyof Sums>>> = {
  corrections: 'corrections',
  'passed-wrong': 'passedWrong',
  again: 'again',
  questions: 'questions',
};

const unitOf = (key: LongNumber): LongScoreNumber['unit'] =>
  key === 'cost' ? 'usd' : key in COUNTS ? 'per-10h' : 'share';

/** One number over some days; `each`: of one day, where a count is not spread over ten hours. */
function numberOver(
  key: LongNumber,
  rows: readonly DayRow[],
  finished: 'merged' | 'steps',
  each = false,
): number | null {
  const sum = sumDays(rows);
  const counted = COUNTS[key];
  if (counted) {
    if (sum('workMs') === 0) return null;
    return each ? sum(counted) : (sum(counted) * 10 * HOUR) / sum('workMs');
  }
  switch (key) {
    case 'idle':
      return ratio(sum('idleMs'), sum('idleMs') + sum('workMs'));
    case 'cost':
      return ratio(sum('usd'), sum(finished));
    case 'wasted':
      return share(sum('wasted'), sum('calls'));
    default:
      return share(sum('helpersLost'), sum('helpers'));
  }
}

/** The score as it stands now. */
export function scoreOf(db: Db, memory: MemoryRow, now = Date.now()): LongScore {
  const days = lastDays(memory, now);
  const kept = keptDays(db, memory.id, days[0] ?? dayOf(now));
  const rows = days.map((day) => {
    const row = kept.get(day);
    return row && settled(row) ? row : countDay(db, memory, day, now);
  });
  const [before, week] = [rows.slice(0, -WEEK), rows.slice(-WEEK)];
  const [had, has] = [sumDays(before), sumDays(week)];
  const finished = sumDays(rows)('merged') > 0 ? 'merged' : 'steps';
  const enough = has('workMs') >= ENOUGH_MS && had('workMs') >= ENOUGH_MS;
  return {
    days: rows.map((row) => ({ day: row.day, workMs: row.workMs })),
    enough,
    finished,
    numbers: NUMBERS.map((key) => {
      const [a, b] = [numberOver(key, week, finished), numberOver(key, before, finished)];
      return {
        key,
        unit: unitOf(key),
        now: a,
        before: b,
        direction: enough ? directionOf(a, b) : null,
        days: rows.map((row) =>
          row.workMs > 0 || row.idleMs > 0 ? numberOver(key, [row], finished, true) : null,
        ),
      };
    }),
    week: {
      workMs: has('workMs'),
      usd: has('usd'),
      nudges: has('nudges'),
      wakes: has('wakes'),
      compactions: has('compactions'),
      checks: has('checks'),
    },
  };
}
