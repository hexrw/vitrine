// When the improvements' reviewer runs by itself (docs/improvements.md, "When the reviewer runs"):
// the server's hourly sweep asks shouldReview, which starts a batch once enough suggestions wait
// and nothing holds it. The decision takes plain values (ReviewFacts), so it is tested without a
// clock or a store; gatherFacts reads them from the store, statusOf builds the page's view.
//
// The trigger: at least improveBatchMin waiting, or the oldest filed improveMaxWaitDays ago and at
// least 3 waiting. Held, in this order: the reviewer is off; a batch is under review; the last
// batch started under improveMinHours ago; improveRunsPerWeek batches or improveBudgetWeekUsd
// dollars this week (from Monday 00:00, local; the owner's batches count too); a rate-limit
// warning seen by the helper, the master or the reviewer in the last 2 hours; today's spend
// across sessions over twice a usual day; outside the hour improveRunAt.
import { desc, eq, gte, sql } from 'drizzle-orm';
import type { ImproveCaps, ImproveHold, ImproveStatus } from '../shared/types.ts';
import { dayOf } from './calendar.ts';
import type { Db } from './db.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { daysBefore, usageHistory } from './spend.ts';
import {
  BATCH_MAX,
  listRuns,
  RUN_TOOL_CALLS,
  RUN_TURNS,
  reviewerOn,
  reviewModel,
  runningRun,
  runUsd,
  runView,
} from './suggestion-review.ts';
import { improvementsOn } from './suggestions.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** How often the server's hourly housekeeping (src/server/serve.ts) sweeps. */
export const SWEEP_MS = HOUR_MS;
/** The oldest-wait trigger needs at least this many waiting. */
export const WAIT_MIN = 3;
/** A rate-limit warning seen this recently holds a batch. */
export const LIMIT_HOLD_MS = 2 * HOUR_MS;
/** Today's spend past this many usual days holds a batch. */
export const SPEND_FACTOR = 2;
/** A usual day: the median of the days with spending among the 14 before today, once 3 have. */
export const USUAL_DAYS = 14;
export const USUAL_MIN_DAYS = 3;
/** Less than this left of the week's dollars counts as spent: a batch could do nothing with it. */
export const RUN_USD_MIN = 0.25;
/** Runs the status lists. */
const STATUS_RUNS = 10;

const RUN_AT = /^([01][0-9]|2[0-3]):00$/;

export interface ReviewCaps {
  batchMin: number;
  maxWaitDays: number;
  minHours: number;
  runsPerWeek: number;
  runUsd: number;
  budgetWeekUsd: number;
  /** The hour batches start in, 0 to 23, or null for any hour. */
  runAt: number | null;
}

/** What the decision needs, as plain values. */
export interface ReviewFacts {
  /** improvements and improveReviewer both on. */
  on: boolean;
  /** Suggestions waiting (state new), and when the oldest of them was filed. */
  waiting: number;
  oldestWaitingAt: number | null;
  /** A run is going. */
  running: boolean;
  /** When the newest run started, whoever started it. */
  lastRunAt: number | null;
  /** This week's runs and their dollars. */
  weekRuns: number;
  weekUsd: number;
  /** The newest rate-limit warning (or limit reached) seen by the helper, master or reviewer. */
  limitSeenAt: number | null;
  /** Today's spend across sessions, and a usual day's (null while too few days are known). */
  spendToday: number;
  spendUsualDay: number | null;
  caps: ReviewCaps;
}

export type ReviewDecision =
  | { run: true; why: string; usd: number }
  | { run: false; hold: ImproveHold; why: string };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const dollars = (usd: number) => `$${usd.toFixed(2)}`;
const hourText = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** The hour a setting improveRunAt names ('06:00' -> 6), or null for empty or anything else. */
export function runAtHour(text: string | undefined): number | null {
  const m = RUN_AT.exec(text ?? '');
  return m ? Number(m[1]) : null;
}

/** Monday 00:00 of the week holding `now`, local time. */
export function weekStart(now: number): number {
  const d = new Date(now);
  const back = (d.getDay() + 6) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
}

/** Whether the sweep starts a batch now, and with how many dollars; or the one reason it holds. */
export function shouldReview(now: number, f: ReviewFacts): ReviewDecision {
  const c = f.caps;
  const held = (hold: ImproveHold, why: string): ReviewDecision => ({ run: false, hold, why });
  if (!f.on) return held('off', 'The reviewer is off: Review suggestions, in Settings.');
  if (f.running) return held('running', 'A batch is under review now.');
  const enough = f.waiting >= c.batchMin;
  const waited =
    f.oldestWaitingAt !== null &&
    now - f.oldestWaitingAt >= c.maxWaitDays * DAY_MS &&
    f.waiting >= WAIT_MIN;
  if (!enough && !waited) {
    return held(
      'few',
      `${plural(f.waiting, 'suggestion')} waiting: a batch starts at ${c.batchMin}, or at ${WAIT_MIN} once the oldest has waited ${plural(c.maxWaitDays, 'day')}.`,
    );
  }
  const capped = capHold(now, f);
  if (capped) return capped;
  const left = c.budgetWeekUsd - f.weekUsd;
  return {
    run: true,
    why: enough
      ? `${plural(f.waiting, 'suggestion')} waiting.`
      : `The oldest suggestion has waited ${plural(c.maxWaitDays, 'day')} or more.`,
    usd: Math.min(c.runUsd, left),
  };
}

/**
 * The holds every batch meets after its trigger, in order: the last batch too recent, the week's
 * batches or dollars, the usage limits, a heavy day, the hour. The owner's Prune now skips the two
 * that only pace the schedule (`schedule: false`: too recent, outside the hour). Null: none holds.
 */
export function capHold(
  now: number,
  f: ReviewFacts,
  o: { schedule?: boolean } = {},
): ReviewDecision | null {
  const c = f.caps;
  const schedule = o.schedule !== false;
  const held = (hold: ImproveHold, why: string): ReviewDecision => ({ run: false, hold, why });
  if (schedule && f.lastRunAt !== null && now - f.lastRunAt < c.minHours * HOUR_MS) {
    return held('recent', `The last batch started less than ${plural(c.minHours, 'hour')} ago.`);
  }
  if (f.weekRuns >= c.runsPerWeek) {
    return held('runs', `${plural(f.weekRuns, 'batch')} this week, the most it allows.`);
  }
  const left = c.budgetWeekUsd - f.weekUsd;
  if (left < RUN_USD_MIN) {
    return held(
      'budget',
      `This week’s batches spent ${dollars(f.weekUsd)} of ${dollars(c.budgetWeekUsd)}.`,
    );
  }
  if (f.limitSeenAt !== null && now - f.limitSeenAt < LIMIT_HOLD_MS) {
    return held('limit', 'The usage limits were near or reached in the last 2 hours.');
  }
  if (
    f.spendUsualDay !== null &&
    f.spendUsualDay > 0 &&
    f.spendToday > SPEND_FACTOR * f.spendUsualDay
  ) {
    return held(
      'spend',
      `Today’s spend, ${dollars(f.spendToday)}, is over twice a usual day’s ${dollars(f.spendUsualDay)}.`,
    );
  }
  if (schedule && c.runAt !== null && new Date(now).getHours() !== c.runAt) {
    return held('hour', `Batches start by themselves at ${hourText(c.runAt)}.`);
  }
  return null;
}

/** The caps as the settings say. */
export function capsOf(db: Db): ReviewCaps {
  const s = getSettings(db);
  return {
    batchMin: s.improveBatchMin ?? 12,
    maxWaitDays: s.improveMaxWaitDays ?? 4,
    minHours: s.improveMinHours ?? 12,
    runsPerWeek: s.improveRunsPerWeek ?? 4,
    runUsd: runUsd(db),
    budgetWeekUsd: s.improveBudgetWeekUsd ?? 5,
    runAt: runAtHour(s.improveRunAt),
  };
}

/** This week's runs (any trigger, any outcome) and their dollars. */
export function weekUse(db: Db, now: number): { from: number; runs: number; usd: number } {
  const from = weekStart(now);
  const row = db
    .select({
      n: sql<number>`count(*)`,
      usd: sql<number>`coalesce(sum(${t.improveRuns.costUsd}), 0)`,
    })
    .from(t.improveRuns)
    .where(gte(t.improveRuns.startedAt, from))
    .get();
  return { from, runs: Number(row?.n ?? 0), usd: Number(row?.usd ?? 0) };
}

/** Today's spend across sessions and a usual day's, from the usage history. */
export function spendFacts(db: Db, now: number): { today: number; usual: number | null } {
  const today = dayOf(now);
  const days = usageHistory(db, daysBefore(today, USUAL_DAYS), today, now).days;
  const costs = days
    .filter((d) => d.day !== today && d.total.cost > 0)
    .map((d) => d.total.cost)
    .sort((a, b) => a - b);
  const mid = costs.length >> 1;
  const usual =
    costs.length < USUAL_MIN_DAYS
      ? null
      : costs.length % 2 === 1
        ? (costs[mid] ?? 0)
        : ((costs[mid - 1] ?? 0) + (costs[mid] ?? 0)) / 2;
  return { today: days.find((d) => d.day === today)?.total.cost ?? 0, usual };
}

/**
 * The decision's facts from the store. `limitSeenAt` is the helper's and master's newest warning
 * (they keep it in memory); the reviewer's own is its newest `limited` run. The usage history is
 * read only while the reviewer is on and `spend` is not false.
 */
export function gatherFacts(
  db: Db,
  now: number,
  o: { limitSeenAt?: number | null; spend?: boolean } = {},
): ReviewFacts {
  const on = reviewerOn(db);
  const waiting = db
    .select({
      n: sql<number>`count(*)`,
      oldest: sql<number | null>`min(${t.suggestions.createdAt})`,
    })
    .from(t.suggestions)
    .where(eq(t.suggestions.state, 'new'))
    .get();
  const last = db
    .select({ at: t.improveRuns.startedAt })
    .from(t.improveRuns)
    .orderBy(desc(t.improveRuns.startedAt))
    .limit(1)
    .get();
  const limited = db
    .select({
      at: sql<number | null>`max(coalesce(${t.improveRuns.endedAt}, ${t.improveRuns.startedAt}))`,
    })
    .from(t.improveRuns)
    .where(eq(t.improveRuns.outcome, 'limited'))
    .get();
  const week = weekUse(db, now);
  const spend = on && o.spend !== false ? spendFacts(db, now) : { today: 0, usual: null };
  const seen = [o.limitSeenAt ?? null, limited?.at ?? null].filter(
    (at): at is number => typeof at === 'number',
  );
  return {
    on,
    waiting: Number(waiting?.n ?? 0),
    oldestWaitingAt: waiting?.oldest ?? null,
    running: runningRun(db) !== null,
    lastRunAt: last?.at ?? null,
    weekRuns: week.runs,
    weekUsd: week.usd,
    limitSeenAt: seen.length > 0 ? Math.max(...seen) : null,
    spendToday: spend.today,
    spendUsualDay: spend.usual,
    caps: capsOf(db),
  };
}

/** What the server keeps of its sweeps, in memory: the last hold and when it last swept. */
export interface SweepMemory {
  hold: { reason: ImproveHold; why: string; at: number } | null;
  sweptAt: number | null;
}

/** The reviewer's state for the Improvements page (GET /api/improve/status). */
export function statusOf(db: Db, now: number, memory: SweepMemory): ImproveStatus {
  const s = getSettings(db);
  const f = gatherFacts(db, now, { spend: false });
  const running = runningRun(db);
  const caps: ImproveCaps = {
    model: reviewModel(db),
    batchMin: f.caps.batchMin,
    maxWaitDays: f.caps.maxWaitDays,
    waitMin: WAIT_MIN,
    minHours: f.caps.minHours,
    runsPerWeek: f.caps.runsPerWeek,
    runUsd: f.caps.runUsd,
    budgetWeekUsd: f.caps.budgetWeekUsd,
    runAt: f.caps.runAt === null ? null : hourText(f.caps.runAt),
    turns: RUN_TURNS,
    toolCalls: RUN_TOOL_CALLS,
    batchMax: BATCH_MAX,
  };
  return {
    improvements: improvementsOn(db),
    reviewer: s.improveReviewer === true,
    waiting: f.waiting,
    oldestWaitingAt: f.oldestWaitingAt,
    running: running ? runView(running) : null,
    runs: listRuns(db, STATUS_RUNS).map(runView),
    week: {
      from: weekStart(now),
      runs: f.weekRuns,
      runsCap: f.caps.runsPerWeek,
      usd: f.weekUsd,
      usdCap: f.caps.budgetWeekUsd,
    },
    caps,
    hold: memory.hold,
    lastSweepAt: memory.sweptAt,
    nextSweepAt: memory.sweptAt === null ? null : memory.sweptAt + SWEEP_MS,
    now,
  };
}
