// The rows of carrying on after a plan limit (docs/scheduling.md, "After a plan limit"): an ordinary
// wake-up in `schedules`, made by Vitrine in place of the session, its id drawn from the session and
// the stop, so a restart never makes a second; and each session's own switch, kept in one row of
// `settings` (not a setting, as src/server/limits.ts keeps its readings). No migration.
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { atomic, type Db } from './db.ts';
import { LIMIT_NOTE, type LimitStop } from './limit-stop.ts';
import { type ScheduleWhy, WAKE_LATE_MS } from './schedule.ts';
import { OPEN_STATES, type ScheduleRow, wakePayload } from './schedule-store.ts';
import * as t from './schema.ts';

/** Who made a wake-up that carries a session on after a limit: no session, and not the owner. */
const MADE_BY = 'vitrine';

/** One stop's wake-up: w- and eight hex digits of the hosted session and the stop's key. */
export const limitWakeId = (hostedId: string, stopKey: string): string =>
  `w-${createHash('sha256').update(`limit\n${hostedId}\n${stopKey}`).digest('hex').slice(0, 8)}`;

/** A stop's wake-up; null when it has one already, whatever became of it. */
export function createLimitWake(
  db: Db,
  w: {
    hostedId: string;
    sessionId: string | null;
    stop: LimitStop;
    /** When it wakes; null for one held for the owner, with why. */
    at: number | null;
    why: ScheduleWhy | null;
    tokens: number | null;
    model: string | null;
    lifetimeMs: number | null;
  },
  now: number,
): ScheduleRow | null {
  const payload = {
    as: 'same',
    by: 'rule',
    sleeps: false,
    tokens: w.tokens,
    model: w.model,
    lifetimeMs: w.lifetimeMs,
    limit: { key: w.stop.key, at: w.stop.at, window: w.stop.window },
  };
  const at = w.at ?? now;
  const row = {
    id: limitWakeId(w.hostedId, w.stop.key),
    kind: 'wake',
    action: 'wake',
    payload: JSON.stringify(payload),
    targetKind: 'hosted',
    targetId: w.hostedId,
    sessionId: w.sessionId,
    ruleKind: 'once',
    rule: String(at),
    tz: null,
    followMacTz: 0,
    nextAt: at,
    lastAt: null,
    state: w.at === null ? 'held' : 'active',
    why: w.why,
    missed: 'late-once',
    lateMs: WAKE_LATE_MS,
    note: LIMIT_NOTE,
    chain: 0,
    condition: null,
    machine: '',
    createdBy: MADE_BY,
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

/** Whether a stop has its wake-up already. */
export const hasLimitWake = (db: Db, hostedId: string, stopKey: string): boolean =>
  db
    .select({ id: t.schedules.id })
    .from(t.schedules)
    .where(eq(t.schedules.id, limitWakeId(hostedId, stopKey)))
    .get() !== undefined;

const made = and(eq(t.schedules.kind, 'wake'), eq(t.schedules.createdBy, MADE_BY));

/** Every such wake-up still to come, due or held. */
export const openLimitWakes = (db: Db): ScheduleRow[] =>
  db
    .select()
    .from(t.schedules)
    .where(and(made, inArray(t.schedules.state, [...OPEN_STATES])))
    .all()
    .filter((row) => !!wakePayload(row).limit);

/** When one last went on in this hosted session; null when none did. */
export const lastCarried = (db: Db, hostedId: string): number | null =>
  db
    .select({ at: t.scheduleRuns.firedAt })
    .from(t.scheduleRuns)
    .innerJoin(t.schedules, eq(t.schedules.id, t.scheduleRuns.scheduleId))
    .where(and(made, eq(t.schedules.targetId, hostedId)))
    .orderBy(desc(t.scheduleRuns.firedAt))
    .get()?.at ?? null;

// ------------------------------------------------------------ each session's own switch

/** The row of `settings` that keeps the switches the owner set, by hosted session. */
const SWITCHES = 'limitCarryOnSessions';

/** The switches set; a session not in it follows the setting. */
export function limitSwitches(db: Db): Record<string, boolean> {
  const row = db
    .select({ value: t.settings.value })
    .from(t.settings)
    .where(eq(t.settings.key, SWITCHES))
    .get();
  try {
    const v: unknown = JSON.parse(row?.value ?? '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(
      Object.entries(v).filter((e): e is [string, boolean] => typeof e[1] === 'boolean'),
    );
  } catch {
    return {};
  }
}

/** Sets one session's switch; those of sessions that are gone are dropped with it. */
export function setLimitSwitch(db: Db, hostedId: string, on: boolean, now = Date.now()): void {
  atomic(db, () => {
    const ids = new Set(
      db
        .select({ id: t.hostedSessions.id })
        .from(t.hostedSessions)
        .all()
        .map((r) => r.id),
    );
    const kept = Object.entries(limitSwitches(db)).filter(([id]) => ids.has(id));
    const value = JSON.stringify({ ...Object.fromEntries(kept), [hostedId]: on });
    db.insert(t.settings)
      .values({ key: SWITCHES, value, updatedAt: now })
      .onConflictDoUpdate({ target: t.settings.key, set: { value, updatedAt: now } })
      .run();
  });
}
