// The rows behind a long-living session going on by itself (docs/long-living.md): what its owner set
// for it alone (`options` of its memory), how it stands (`state`, `stopped_why`, `stopped_at`), what
// happened to it (`long_events`) and its nudges, each an entry of kind `long` in `schedules` with its
// run in `schedule_runs`, whose spend is its own budget's. The rules are keep.ts.
import { createHash } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import { DEPLOY_MAX, isLongMay, isQuiet } from '../../shared/long-keep.ts';
import type { AppSettings, LongMay, LongWord } from '../../shared/types.ts';
import { atomic, type Db, newId } from '../db.ts';
import { hostedIdsOf } from '../hosted.ts';
import { redact } from '../redact.ts';
import { addRun, LONG_KIND, type RunRow, type ScheduleRow, updateRun } from '../schedule-store.ts';
import * as t from '../schema.ts';
import { getSettings } from '../settings.ts';
import { spentByItself } from './keep.ts';
import { getMemory, LongError, type MemoryRow } from './memory.ts';

const DAY = 86_400_000;

// ------------------------------------------------------------------ what the owner set

export interface LongOptions {
  dayUsd: number | null;
  may: LongMay[];
  deploy: string[];
  unwatched: boolean;
}

const parsed = (text: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

/** Read tolerantly: what is not understood is not ticked. */
export function optionsOf(memory: Pick<MemoryRow, 'options'>): LongOptions {
  const raw = parsed(memory.options);
  return {
    dayUsd: typeof raw.dayUsd === 'number' && raw.dayUsd >= 0 ? raw.dayUsd : null,
    may: Array.isArray(raw.may) ? raw.may.filter(isLongMay) : [],
    deploy: Array.isArray(raw.deploy)
      ? raw.deploy.filter((x): x is string => typeof x === 'string')
      : [],
    unwatched: raw.unwatched === true,
  };
}

/** The most one long-living session may spend in a day, whatever is typed. */
const DAY_USD_MAX = 1000;

/** The owner's changes of the bounds; called for the owner alone. */
export function setOptions(
  db: Db,
  memory: MemoryRow,
  given: Partial<LongOptions>,
  now = Date.now(),
): MemoryRow {
  const next = { ...optionsOf(memory), ...given };
  if (next.dayUsd !== null && !(next.dayUsd >= 0 && next.dayUsd <= DAY_USD_MAX)) {
    throw new LongError(`The budget is a number of dollars up to ${DAY_USD_MAX}.`);
  }
  next.may = [...new Set(next.may)];
  next.deploy = [...new Set(next.deploy.map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean))];
  if (next.deploy.length > DEPLOY_MAX || next.deploy.some((x) => x.length > 100)) {
    throw new LongError(`At most ${DEPLOY_MAX} commands, each of at most 100 characters.`);
  }
  const options = JSON.stringify({ ...parsed(memory.options), ...next });
  db.update(t.longMemories)
    .set({ options, updatedAt: now })
    .where(eq(t.longMemories.id, memory.id))
    .run();
  return { ...memory, options, updatedAt: now };
}

export interface LongLimits {
  dayUsd: number;
  allDayUsd: number;
  weekAhead: number;
  fiveHourMax: number;
  quiet: string;
  nudgesPerDay: number;
  wakesPerDay: number;
  pausedAll: boolean;
}

/** The bounds as the settings say (the registry's defaults where unset). */
export const longLimits = (s: Partial<AppSettings>): LongLimits => ({
  dayUsd: s.longDayUsd ?? 40,
  allDayUsd: s.longAllDayUsd ?? 80,
  weekAhead: s.longWeekAhead ?? 10,
  fiveHourMax: s.longFiveHourMax ?? 80,
  quiet: s.longQuiet ?? '',
  nudgesPerDay: s.longNudgesPerDay ?? 40,
  wakesPerDay: s.longWakesPerDay ?? 40,
  pausedAll: s.longPaused === true,
});

// ------------------------------------------------------------------ how it stands

/** The long-living sessions, those most recently changed first. */
export const longMemories = (db: Db): MemoryRow[] =>
  db
    .select()
    .from(t.longMemories)
    .where(eq(t.longMemories.mode, 'long'))
    .orderBy(asc(t.longMemories.createdAt))
    .all();

export const wordOf = (memory: Pick<MemoryRow, 'state'>): LongWord | null =>
  memory.state === 'going' ||
  memory.state === 'waiting' ||
  memory.state === 'paused' ||
  memory.state === 'stopped'
    ? memory.state
    : null;

/**
 * Writes how a session stands, only when it stood as `memory` says: of two that decide at once, one
 * does. Returns whether it changed. `updated_at` is left alone: this is no change of its memory.
 */
export function setWord(
  db: Db,
  memory: Pick<MemoryRow, 'id' | 'state' | 'stoppedWhy'>,
  word: LongWord | null,
  why: string | null,
  now = Date.now(),
): boolean {
  if (memory.state === word && memory.stoppedWhy === why) return false;
  const m = t.longMemories;
  const done = db
    .update(m)
    .set({
      state: word,
      stoppedWhy: why,
      ...(memory.state === word && word === 'stopped' ? {} : { stoppedAt: now }),
    })
    .where(
      and(
        eq(m.id, memory.id),
        memory.state === null ? isNull(m.state) : eq(m.state, memory.state),
        memory.stoppedWhy === null ? isNull(m.stoppedWhy) : eq(m.stoppedWhy, memory.stoppedWhy),
      ),
    )
    .run();
  return done.changes > 0;
}

/** The owner pauses one session, or has it go on: from a stop too. */
export function setPaused(db: Db, id: string, paused: boolean, now = Date.now()): void {
  const memory = getMemory(db, id);
  if (memory?.mode !== 'long') return;
  if (paused) {
    if (setWord(db, memory, 'paused', 'paused', now)) addEvent(db, id, 'paused', { at: now });
  } else if (memory.state === 'paused' || memory.state === 'stopped') {
    if (setWord(db, memory, 'going', null, now))
      addEvent(db, id, 'went-on', { at: now, why: 'owner' });
  }
}

/** Hosted records whose long-living session is about to go on by itself: they stay up for it. */
export function goingHosted(db: Db): Set<string> {
  const found = new Set<string>();
  for (const memory of longMemories(db)) {
    if (memory.state !== 'going') continue;
    if (memory.sessionId) for (const id of hostedIdsOf(db, memory.sessionId)) found.add(id);
    else if (memory.hostedId) found.add(memory.hostedId);
  }
  return found;
}

/**
 * Hosted records whose long-living session is not to be woken now either, by a wake-up it set: it or
 * all of them are paused, its quiet hours, or a bound on what it spends was reached.
 */
export function heldWakes(db: Db, now: number): Map<string, 'paused' | 'bound'> {
  const held = new Map<string, 'paused' | 'bound'>();
  const memories = longMemories(db);
  if (memories.length === 0) return held;
  const { pausedAll, quiet } = longLimits(getSettings(db));
  const rest = pausedAll || isQuiet(quiet, now);
  for (const m of memories) {
    const spent = m.state === 'stopped' && SPENT.includes(m.stoppedWhy ?? '');
    const why = rest || m.state === 'paused' ? 'paused' : spent ? 'bound' : null;
    if (!why) continue;
    const ids = m.sessionId ? hostedIdsOf(db, m.sessionId) : m.hostedId ? [m.hostedId] : [];
    for (const id of ids) held.set(id, why);
  }
  return held;
}
const SPENT: readonly string[] = ['budget', 'budget-all', 'week', 'five-hour'];

// ------------------------------------------------------------------ what happened

export type EventRow = typeof t.longEvents.$inferSelect;
export type EventKind =
  | 'owner'
  | 'turn-end'
  | 'nudge'
  | 'check-in'
  | 'last-word'
  | 'compact'
  | 'failure'
  | 'fixed'
  | 'paused'
  | 'stopped'
  | 'went-on'
  | 'look-back'
  | 'digest'
  /** Counted for the score: calls read since the last such row, idle time with a step left, a merge. */
  | 'calls'
  | 'idle'
  | 'merged'
  | FactKind;

/** What a look back shows, each with a short name of its own (facts.ts). */
export type FactKind =
  | 'correction'
  | 'refused'
  | 'interrupted'
  | 'not-right'
  | 'check-failed'
  | 'passed-wrong'
  | 'failing'
  | 'blocked'
  | 'helpers-lost'
  | 'compact-failed'
  | 'held-up'
  | 'idle-nudge'
  | 'needless-question'
  | 'lesson-undone';

/** How long they are kept: the look back and the score of a session count weeks. */
export const EVENTS_KEPT_MS = 60 * DAY;

export function addEvent(
  db: Db,
  memoryId: string,
  kind: EventKind,
  e: {
    at?: number;
    item?: string | null;
    why?: string | null;
    data?: Record<string, unknown>;
  } = {},
): EventRow {
  const at = e.at ?? Date.now();
  const row: EventRow = {
    id: newId(),
    memoryId,
    kind,
    at,
    item: e.item ?? null,
    why: e.why ?? null,
    data: JSON.stringify(e.data ?? {}),
    n: null,
  };
  const x = t.longEvents;
  atomic(db, () => {
    db.insert(x).values(row).run();
    db.delete(x)
      .where(and(eq(x.memoryId, memoryId), eq(x.kind, kind), lt(x.at, at - EVENTS_KEPT_MS)))
      .run();
  });
  return row;
}

/** Those of these kinds since `since`, oldest first; `last`: only the newest so many. */
export function eventsOf(
  db: Db,
  memoryId: string,
  kinds: readonly EventKind[],
  { since = 0, last = 200 }: { since?: number; last?: number } = {},
): EventRow[] {
  const x = t.longEvents;
  return db
    .select()
    .from(x)
    .where(and(eq(x.memoryId, memoryId), inArray(x.kind, [...kinds]), gte(x.at, since)))
    .orderBy(desc(x.at), desc(x.id))
    .limit(last)
    .all()
    .reverse();
}

export const eventData = (row: Pick<EventRow, 'data'>): Record<string, unknown> => parsed(row.data);

/** Adds to what an event says: whether work followed a nudge is known only later. */
export function noteEvent(db: Db, row: EventRow, more: Record<string, unknown>): void {
  db.update(t.longEvents)
    .set({ data: JSON.stringify({ ...eventData(row), ...more }) })
    .where(eq(t.longEvents.id, row.id))
    .run();
}

/** The start of a last reply that is kept, to tell when three say the same. */
const SAID_MAX = 600;

/**
 * A turn ended, as Claude Code's Stop hook says it: what still runs, the last reply, and in which
 * Claude session, since a memory outlives one (`/clear`).
 */
export function turnEnd(
  db: Db,
  memoryId: string,
  { background, said, session }: { background: number; said: string | null; session?: string },
  now = Date.now(),
): void {
  const text = said ? redact(said.replace(/\s+/g, ' ').trim()).slice(0, SAID_MAX) : '';
  addEvent(db, memoryId, 'turn-end', {
    at: now,
    data: { background, said: text, ...(session ? { session } : {}) },
  });
}

export const commandKey = (command: string) =>
  createHash('sha256').update(command.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16);

/** A command failed, or went through after it had failed: counted by its text. */
export function noteFailure(db: Db, memoryId: string, command: string, now = Date.now()): void {
  addEvent(db, memoryId, 'failure', { at: now, why: commandKey(command) });
}
export function noteFixed(db: Db, memoryId: string, command: string, now = Date.now()): void {
  const key = commandKey(command);
  const x = t.longEvents;
  const last = db
    .select({ kind: x.kind })
    .from(x)
    .where(and(eq(x.memoryId, memoryId), inArray(x.kind, ['failure', 'fixed']), eq(x.why, key)))
    .orderBy(desc(x.at), desc(x.id))
    .get();
  if (last?.kind === 'failure') addEvent(db, memoryId, 'fixed', { at: now, why: key });
}

/** How often a command failed since it last went through. */
export function failuresOf(db: Db, memoryId: string, command: string): number {
  const x = t.longEvents;
  const rows = db
    .select({ kind: x.kind })
    .from(x)
    .where(
      and(
        eq(x.memoryId, memoryId),
        inArray(x.kind, ['failure', 'fixed']),
        eq(x.why, commandKey(command)),
      ),
    )
    .orderBy(desc(x.at), desc(x.id))
    .limit(50)
    .all();
  const fixed = rows.findIndex((r) => r.kind === 'fixed');
  return fixed < 0 ? rows.length : fixed;
}

/** One command failed in this many turns since `since` and has not gone through after it. */
export function failedTurns(db: Db, memoryId: string, since: number): number {
  const turns = new Map<string, Set<number>>();
  let turn = 0;
  for (const e of eventsOf(db, memoryId, ['turn-end', 'failure', 'fixed'], { since, last: 500 })) {
    if (e.kind === 'turn-end') turn++;
    else if (e.kind === 'fixed') turns.delete(e.why ?? '');
    else {
      const seen = turns.get(e.why ?? '') ?? new Set<number>();
      turns.set(e.why ?? '', seen.add(turn));
    }
  }
  return Math.max(0, ...[...turns.values()].map((seen) => seen.size));
}

// ------------------------------------------------------------------ its nudges and their spend

/** One nudge's entry: made from the turn it follows, so that a restart never types it twice. */
export const nudgeId = (memoryId: string, after: string): string =>
  `l-${createHash('sha256').update(`${memoryId}\n${after}`).digest('hex').slice(0, 16)}`;

/** Writes a nudge about to be typed; null when it was written before. */
export function createNudge(
  db: Db,
  n: { memoryId: string; hostedId: string; sessionId: string | null; after: string; note: string },
  now: number,
): ScheduleRow | null {
  const row = {
    id: nudgeId(n.memoryId, n.after),
    kind: LONG_KIND,
    action: 'wake',
    payload: JSON.stringify({ memory: n.memoryId }),
    targetKind: 'hosted',
    targetId: n.hostedId,
    sessionId: n.sessionId,
    ruleKind: 'once',
    rule: String(now),
    tz: null,
    followMacTz: 0,
    nextAt: null,
    lastAt: null,
    state: 'active',
    why: null,
    missed: 'skip',
    lateMs: 0,
    note: n.note.slice(0, 300),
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

/** The run of a long-living session's nudge that is still open: its turns are not the owner's. */
export const openNudge = (db: Db, hostedIds: readonly string[]): RunRow | null =>
  hostedIds.length === 0
    ? null
    : (db
        .select({ run: t.scheduleRuns })
        .from(t.scheduleRuns)
        .innerJoin(t.schedules, eq(t.schedules.id, t.scheduleRuns.scheduleId))
        .where(
          and(
            eq(t.schedules.kind, LONG_KIND),
            inArray(t.scheduleRuns.hostedId, [...hostedIds]),
            isNotNull(t.scheduleRuns.startedAt),
            isNull(t.scheduleRuns.endedAt),
          ),
        )
        .orderBy(desc(t.scheduleRuns.startedAt))
        .get()?.run ?? null);

/** A run of any kind is still open for these: a nudge's, or a wake-up's the session set itself. */
export const hasOpenRun = (db: Db, hostedIds: readonly string[]): boolean =>
  hostedIds.length > 0 &&
  db
    .select({ id: t.scheduleRuns.id })
    .from(t.scheduleRuns)
    .where(
      and(
        inArray(t.scheduleRuns.hostedId, [...hostedIds]),
        isNotNull(t.scheduleRuns.startedAt),
        isNull(t.scheduleRuns.endedAt),
      ),
    )
    .get() !== undefined;

/**
 * Ends an open nudge's run at `total` and has another of the same nudge begin there: what it goes on
 * to spend after midnight is the new day's.
 */
export function rollRun(db: Db, run: RunRow, total: number, now: number): void {
  atomic(db, () => {
    updateRun(db, run.id, { endedAt: now, why: 'next day', spendEnd: total });
    addRun(db, {
      scheduleId: run.scheduleId,
      dueAt: now,
      outcome: 'fired',
      why: 'next day',
      hostedId: run.hostedId,
      sessionId: run.sessionId,
      firedAt: now,
      startedAt: now,
      spendBase: total,
    });
  });
}

/**
 * What a session spent since `since` in turns its owner did not start: nudges, and the wake-ups it
 * set itself. `total`: its whole spend now.
 */
export function ownSpend(
  db: Db,
  hostedIds: readonly string[],
  since: number,
  total: number | null,
): number {
  if (hostedIds.length === 0) return 0;
  const r = t.scheduleRuns;
  const runs = db
    .select({ base: r.spendBase, end: r.spendEnd, endedAt: r.endedAt, startedAt: r.startedAt })
    .from(r)
    .where(
      and(inArray(r.hostedId, [...hostedIds]), isNotNull(r.spendBase), gte(r.startedAt, since)),
    )
    .all();
  return spentByItself(
    runs.flatMap(({ base, end, endedAt }) =>
      base === null ? [] : [{ base, end: endedAt === null ? total : (end ?? base) }],
    ),
    total ?? 0,
  );
}
