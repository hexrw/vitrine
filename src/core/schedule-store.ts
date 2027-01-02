// The scheduler's rows (docs/scheduling.md): entries (`schedules`), what happened each time one
// came due (`schedule_runs`) and the clock's gaps (`clock_gaps`). Written by `vitrine wake` (the
// command writes its row itself, as `vitrine notify` does), by the server's clock
// (src/server/scheduler.ts) and by the prompt hook; every change of state goes through one
// conditional update, so a tick and a hook never both deliver a note.
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  notInArray,
} from 'drizzle-orm';
import type { WakeForecast, WakeUpView } from '../shared/types.ts';
import { DEFAULT_LIFETIME } from './cache.ts';
import { atomic, type Db, newId } from './db.ts';
import type { HostedRow } from './hosted.ts';
import { longHosted } from './long/memory.ts';
import {
  coldCost,
  type Gap,
  isWakeAs,
  NOTE_MAX,
  type ScheduleState,
  type ScheduleWhy,
  WAKE_LATE_MS,
  type WakePayload,
  warmCost,
} from './schedule.ts';
import * as t from './schema.ts';
import { readWait, type WakeWait, waitView } from './wake-when.ts';

export type ScheduleRow = typeof t.schedules.$inferSelect;
export type RunRow = typeof t.scheduleRuns.$inferSelect;

/** Pending, due or held: what still shows and counts toward a session's pending cap. */
export const OPEN_STATES: readonly ScheduleState[] = ['active', 'queued', 'held'];
/** The outcome of a run that woke a branch of the session: the run's hosted session is the branch. */
export const BRANCHED = 'branch';

/** The note as kept: one paragraph of plain text, control characters out, capped. */
export function cleanNote(text: string): string {
  return (
    text
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what goes
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
      .replace(/\s*\n\s*/g, ' ')
      .replace(/ {2,}/g, ' ')
      .trim()
      .slice(0, NOTE_MAX)
  );
}

/** A wake-up's payload, read back; anything unusable reads as woken as it is. */
export function wakePayload(row: Pick<ScheduleRow, 'payload'>): WakePayload {
  let raw: unknown = null;
  try {
    raw = row.payload ? JSON.parse(row.payload) : null;
  } catch {
    raw = null;
  }
  const p = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  const limit =
    p.limit && typeof p.limit === 'object' ? (p.limit as Record<string, unknown>) : null;
  const start =
    p.start && typeof p.start === 'object' ? (p.start as Record<string, unknown>) : null;
  const cwd = str(start?.cwd);
  const ticket =
    start?.ticket && typeof start.ticket === 'object'
      ? (start.ticket as Record<string, unknown>)
      : null;
  const key = str(ticket?.key);
  return {
    as: isWakeAs(p.as) ? p.as : start && cwd ? 'start' : 'same',
    by: p.by === 'session' ? 'session' : 'rule',
    sleeps: p.sleeps === true,
    slept: num(p.slept),
    focus: str(p.focus),
    compactRequest: str(p.compactRequest),
    handoff: str(p.handoff),
    tokens: num(p.tokens),
    lifetimeMs: num(p.lifetimeMs),
    model: str(p.model),
    ...(limit && str(limit.key) !== null
      ? { limit: { key: str(limit.key) ?? '', at: num(limit.at) ?? 0, window: str(limit.window) } }
      : {}),
    ...(start && cwd
      ? {
          start: {
            cwd,
            title: str(start.title),
            prompt: str(start.prompt),
            resume: str(start.resume),
            model: str(start.model),
            backing: start.backing === 'chat' ? ('chat' as const) : ('terminal' as const),
            team: start.team === 'own' || start.team === 'none' ? start.team : null,
            ...(key ? { ticket: { key, title: str(ticket?.title), url: str(ticket?.url) } } : {}),
          },
        }
      : {}),
    ...(p.heldUntil === undefined ? {} : { heldUntil: num(p.heldUntil) }),
  };
}

export interface NewWake {
  id: string;
  /** wake (a hosted session) or notify (the owner, for a session Vitrine does not run). */
  action: 'wake' | 'notify';
  hostedId: string | null;
  sessionId: string;
  at: number;
  note: string;
  chain: number;
  payload: WakePayload | null;
  /** What it waits for in place of a time; `at` is then its last moment. */
  wait?: WakeWait | null;
  createdVia?: 'command' | 'page' | 'api';
}

export function createWake(db: Db, w: NewWake, now = Date.now()): ScheduleRow {
  const row = {
    id: w.id,
    kind: 'wake',
    action: w.action,
    payload: w.payload ? JSON.stringify(w.payload) : null,
    targetKind: w.action === 'wake' ? 'hosted' : 'owner',
    targetId: w.hostedId,
    sessionId: w.sessionId,
    ruleKind: 'once',
    rule: String(w.at),
    tz: null,
    followMacTz: 0,
    nextAt: w.at,
    lastAt: null,
    state: 'active',
    why: null,
    missed: 'late-once',
    lateMs: WAKE_LATE_MS,
    note: cleanNote(w.note),
    chain: w.chain,
    condition: w.wait ? JSON.stringify(w.wait) : null,
    machine: '',
    createdBy: 'session',
    createdByRef: w.sessionId,
    createdVia: w.createdVia ?? 'command',
    createdAt: now,
    updatedAt: now,
    cancelledAt: null,
    cancelledBy: null,
  } satisfies ScheduleRow;
  db.insert(t.schedules).values(row).run();
  return row;
}

export function getSchedule(db: Db, id: string): ScheduleRow | null {
  return db.select().from(t.schedules).where(eq(t.schedules.id, id)).get() ?? null;
}

/** Changes the payload (a wake-up's sleep, its compaction request). */
export function setPayload(db: Db, id: string, payload: WakePayload, now = Date.now()): void {
  db.update(t.schedules)
    .set({ payload: JSON.stringify(payload), updatedAt: now })
    .where(eq(t.schedules.id, id))
    .run();
}

/**
 * Keeps what a wait has seen, while its wake-up is still pending: false once it was cancelled or
 * delivered. One that happened (or never can) is due now; one whose last moment passed stays due then.
 */
export function saveWait(db: Db, id: string, wait: WakeWait, now = Date.now()): boolean {
  const { result } = wait;
  const due = result && result.how !== 'time' ? result.at : null;
  const saved = db
    .update(t.schedules)
    .set({
      condition: JSON.stringify(wait),
      updatedAt: now,
      ...(due === null ? {} : { nextAt: due, rule: String(due) }),
    })
    .where(and(eq(t.schedules.id, id), eq(t.schedules.state, 'active')))
    .run();
  return saved.changes > 0;
}

/** A hosted session's wake-ups that are pending, due or held, soonest first. */
export function openWakes(db: Db, hostedIds: readonly string[] | null): ScheduleRow[] {
  if (hostedIds !== null && hostedIds.length === 0) return [];
  return db
    .select()
    .from(t.schedules)
    .where(
      and(
        eq(t.schedules.kind, 'wake'),
        inArray(t.schedules.state, [...OPEN_STATES]),
        hostedIds === null ? undefined : inArray(t.schedules.targetId, [...hostedIds]),
      ),
    )
    .orderBy(asc(t.schedules.nextAt))
    .all();
}

/** A Claude session's own open wake-ups (those it set, hosted or not), soonest first. */
export function openWakesOf(db: Db, sessionId: string): ScheduleRow[] {
  return db
    .select()
    .from(t.schedules)
    .where(
      and(
        eq(t.schedules.kind, 'wake'),
        eq(t.schedules.createdByRef, sessionId),
        inArray(t.schedules.state, [...OPEN_STATES]),
      ),
    )
    .orderBy(asc(t.schedules.nextAt))
    .all();
}

/**
 * The hosted sessions whose wake-ups count as one session's: the first, which no wake-up made, and
 * every branch its wake-ups made, and theirs. Read from the runs that made the branches, which
 * name both by their records: a Claude session's id, which a link keeps, changes with /clear and a
 * rewind.
 */
export function wakeFamily(db: Db, hostedId: string): Set<string> {
  const made = db
    .select({ branch: t.scheduleRuns.hostedId, of: t.schedules.targetId })
    .from(t.scheduleRuns)
    .innerJoin(t.schedules, eq(t.schedules.id, t.scheduleRuns.scheduleId))
    .where(and(eq(t.scheduleRuns.outcome, BRANCHED), isNotNull(t.scheduleRuns.startedAt)))
    .all();
  const original = new Map(made.map((m) => [m.branch, m.of]));
  let first = hostedId;
  const passed = new Set([first]);
  for (let up = original.get(first); up && !passed.has(up); up = original.get(up)) {
    first = up;
    passed.add(up);
  }
  // The set grows while it is walked: a branch's own branches come after it.
  const family = new Set([first]);
  for (const at of family) {
    for (const m of made) if (m.of === at && m.branch) family.add(m.branch);
  }
  return family;
}

/**
 * Wake-ups pending for a session as the cap counts them (`pendingPerSession`): with those of every
 * session its wake-ups joined to it as branches (wakeFamily), so a chain of branches shares one cap.
 * A session Vitrine does not run: those it set for the owner to pass on.
 */
export function pendingInFamily(
  db: Db,
  mine: { hostedId: string | null; sessionId: string },
): number {
  return mine.hostedId
    ? openWakes(db, [...wakeFamily(db, mine.hostedId)]).length
    : openWakesOf(db, mine.sessionId).length;
}

/**
 * Wake-ups set since `since`: by this hosted session (or Claude session), with those its wake-ups
 * joined to it as branches (`shared`: there are such), and by all.
 */
export function setSince(
  db: Db,
  since: number,
  mine: { hostedId: string | null; sessionId: string },
): { mine: number; all: number; shared: boolean } {
  const family = mine.hostedId ? wakeFamily(db, mine.hostedId) : null;
  // Those of long-living sessions count for themselves alone.
  const long = longHosted(db);
  const rows = db
    .select({ targetId: t.schedules.targetId, ref: t.schedules.createdByRef })
    .from(t.schedules)
    .where(and(eq(t.schedules.kind, 'wake'), gte(t.schedules.createdAt, since)))
    .all();
  return {
    mine: rows.filter((r) =>
      family ? r.targetId !== null && family.has(r.targetId) : r.ref === mine.sessionId,
    ).length,
    all: rows.filter((r) => !long.has(r.targetId ?? '')).length,
    shared: (family?.size ?? 0) > 1,
  };
}

/** A prompt this soon after a compaction Vitrine typed is that compaction, not the owner. */
const AUTOMATED_SLACK_MS = 10_000;

/**
 * When the owner last touched the session after `since` (a prompt of theirs, opening it, typing in
 * its terminal: `typedAt`, which only the daemon knows), or null.
 */
export function ownerTouch(
  db: Db,
  row: Pick<HostedRow, 'lastAttachedAt' | 'promptedAt' | 'claudeSessionId'>,
  since: number,
  typedAt = 0,
): number | null {
  let prompted = row.promptedAt ?? 0;
  // A /compact Vitrine typed for the session (vitrine compact, a compacted wake-up) is not the owner.
  if (prompted > since && row.claudeSessionId) {
    const sent = db
      .select({ sentAt: t.compactRequests.sentAt })
      .from(t.compactRequests)
      .where(
        and(
          eq(t.compactRequests.sessionId, row.claudeSessionId),
          isNotNull(t.compactRequests.sentAt),
        ),
      )
      .orderBy(desc(t.compactRequests.sentAt))
      .get()?.sentAt;
    if (sent && Math.abs(prompted - sent) < AUTOMATED_SLACK_MS) prompted = 0;
  }
  const at = Math.max(row.lastAttachedAt ?? 0, typedAt, prompted);
  return at > since ? at : null;
}

/**
 * The last link of the chain among the branches a session's wake-ups made since the owner last
 * touched it: each counts as a wake-up of the session that asked, though its run is the branch's.
 */
function branchChain(db: Db, hostedId: string): number {
  const row = db.select().from(t.hostedSessions).where(eq(t.hostedSessions.id, hostedId)).get();
  if (!row) return 0;
  return db
    .select({ chain: t.scheduleRuns.chain, startedAt: t.scheduleRuns.startedAt })
    .from(t.scheduleRuns)
    .innerJoin(t.schedules, eq(t.schedules.id, t.scheduleRuns.scheduleId))
    .where(
      and(
        eq(t.schedules.targetId, hostedId),
        eq(t.scheduleRuns.outcome, BRANCHED),
        isNotNull(t.scheduleRuns.startedAt),
      ),
    )
    .all()
    .filter((run) => ownerTouch(db, row, run.startedAt ?? 0) === null)
    .reduce((most, run) => Math.max(most, run.chain), 0);
}

/**
 * The chain number a new wake-up of this hosted session has: one more than the last wake-up
 * delivered to it, while the owner has not touched it since (its run still open), or than a branch
 * one of its wake-ups made meanwhile; else 1. A branch carries its original's chain on: the run
 * that made it is its own.
 */
export function chainFor(db: Db, hostedId: string | null): number {
  if (!hostedId) return 1;
  const branched = branchChain(db, hostedId);
  const last = db
    .select({
      chain: t.scheduleRuns.chain,
      endedAt: t.scheduleRuns.endedAt,
      kind: t.schedules.kind,
    })
    .from(t.scheduleRuns)
    .innerJoin(t.schedules, eq(t.schedules.id, t.scheduleRuns.scheduleId))
    .where(and(eq(t.scheduleRuns.hostedId, hostedId), isNotNull(t.scheduleRuns.startedAt)))
    .orderBy(desc(t.scheduleRuns.startedAt))
    .get();
  // A teammate's message is no wake-up: it carries the number of the last one on.
  const least = last?.kind === TEAM_KIND ? 0 : 1;
  const own = !last || last.endedAt !== null ? 0 : Math.max(least, last.chain);
  return Math.max(own, branched) + 1;
}

/**
 * Moves an entry from one of `from` to `to`, only if it is still in one of them: the one way a
 * state changes, so two deliverers never both win. Returns whether it moved.
 */
export function moveEntry(
  db: Db,
  id: string,
  from: readonly ScheduleState[],
  to: ScheduleState,
  fields: Partial<
    Pick<ScheduleRow, 'why' | 'lastAt' | 'nextAt' | 'cancelledAt' | 'cancelledBy'>
  > = {},
  now = Date.now(),
): boolean {
  const done = to === 'done' || to === 'cancelled';
  const result = db
    .update(t.schedules)
    .set({ state: to, updatedAt: now, ...(done ? { nextAt: null } : {}), ...fields })
    .where(and(eq(t.schedules.id, id), inArray(t.schedules.state, [...from])))
    .run();
  return result.changes > 0;
}

/** Sets why an active entry waits, without changing its state. */
export function noteWhy(db: Db, id: string, why: ScheduleWhy | null, now = Date.now()): void {
  db.update(t.schedules)
    .set({ why, updatedAt: now })
    .where(and(eq(t.schedules.id, id), inArray(t.schedules.state, ['active', 'queued'])))
    .run();
}

/** Cancels an open entry; false when it was not open. */
export function cancelEntry(
  db: Db,
  id: string,
  by: 'session' | 'owner' | 'vitrine',
  why: ScheduleWhy,
  now = Date.now(),
): boolean {
  return moveEntry(
    db,
    id,
    OPEN_STATES,
    'cancelled',
    {
      why,
      cancelledAt: now,
      cancelledBy: by,
    },
    now,
  );
}

/** Cancels every open wake-up of these hosted sessions (archived, removed); returns them. */
export function cancelForHosted(
  db: Db,
  hostedIds: readonly string[],
  why: ScheduleWhy,
  now = Date.now(),
): ScheduleRow[] {
  const open = openWakes(db, hostedIds);
  return open.filter((row) => cancelEntry(db, row.id, 'vitrine', why, now));
}

/** Entries whose time has come and that are still to deliver, oldest due first. */
export function dueEntries(db: Db, now: number): ScheduleRow[] {
  return db
    .select()
    .from(t.schedules)
    .where(
      and(
        inArray(t.schedules.state, ['active', 'queued']),
        isNotNull(t.schedules.nextAt),
        lte(t.schedules.nextAt, now),
      ),
    )
    .orderBy(asc(t.schedules.nextAt))
    .all();
}

/** What starts or wakes a session by itself at its time; a long-living session's nudges are apart. */
const STARTS: readonly string[] = ['wake', 'after-sleep', 'routine'];

/**
 * When the next wake-up or routine is due, if that is within `around` ms of now, before or after: one
 * overdue for longer is held back by something else.
 */
export function startDueAt(db: Db, now: number, around: number): number | null {
  const row = db
    .select({ at: t.schedules.nextAt })
    .from(t.schedules)
    .where(
      and(
        eq(t.schedules.state, 'active'),
        inArray(t.schedules.kind, [...STARTS]),
        gt(t.schedules.nextAt, now - around),
        lte(t.schedules.nextAt, now + around),
      ),
    )
    .orderBy(asc(t.schedules.nextAt))
    .get();
  return row?.at ?? null;
}

/** Queued entries of a Claude session, for its next prompt. */
export function queuedFor(db: Db, sessionId: string, hostedId: string | null): ScheduleRow[] {
  return db
    .select()
    .from(t.schedules)
    .where(
      and(
        eq(t.schedules.state, 'queued'),
        hostedId ? eq(t.schedules.targetId, hostedId) : eq(t.schedules.createdByRef, sessionId),
      ),
    )
    .orderBy(asc(t.schedules.nextAt))
    .all();
}

// ------------------------------------------------------------------ runs

export type NewRun = Omit<Partial<RunRow>, 'id' | 'scheduleId' | 'dueAt' | 'outcome'> &
  Pick<RunRow, 'scheduleId' | 'dueAt' | 'outcome'>;

export function addRun(db: Db, run: NewRun): RunRow {
  const row = { id: newId(), ...run };
  db.insert(t.scheduleRuns).values(row).run();
  return db.select().from(t.scheduleRuns).where(eq(t.scheduleRuns.id, row.id)).get() as RunRow;
}

export function updateRun(db: Db, id: string, patch: Partial<Omit<RunRow, 'id'>>): void {
  db.update(t.scheduleRuns).set(patch).where(eq(t.scheduleRuns.id, id)).run();
}

/** A long-living session's nudges: they count in its own budget (src/core/long/keep-store.ts). */
export const LONG_KIND = 'long';

/** A teammate's message: it counts in its team's budget (src/server/team-post.ts). */
export const TEAM_KIND = 'team';

/**
 * Writes the entry of something Vitrine types by itself, whose run is counted in a budget of its own;
 * null when this one was written before.
 */
export function createTyped(
  db: Db,
  e: {
    id: string;
    kind: typeof LONG_KIND | typeof TEAM_KIND;
    payload: Record<string, unknown>;
    hostedId: string;
    sessionId: string | null;
    note: string;
  },
  now: number,
): ScheduleRow | null {
  const row = {
    id: e.id,
    kind: e.kind,
    action: 'wake',
    payload: JSON.stringify(e.payload),
    targetKind: 'hosted',
    targetId: e.hostedId,
    sessionId: e.sessionId,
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
    note: e.note.slice(0, 300),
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

/** The runs of scheduled work, a long-living session's nudges and a team's messages left out. */
const scheduled = (db: Db) =>
  notInArray(
    t.scheduleRuns.scheduleId,
    db
      .select({ id: t.schedules.id })
      .from(t.schedules)
      .where(inArray(t.schedules.kind, [LONG_KIND, TEAM_KIND])),
  );

/** Delivered runs the owner has not touched since: their spend still counts. */
export function openRuns(db: Db): RunRow[] {
  return db
    .select()
    .from(t.scheduleRuns)
    .where(and(isNotNull(t.scheduleRuns.startedAt), isNull(t.scheduleRuns.endedAt), scheduled(db)))
    .all();
}

/** The runs delivered since `since` (today's, for the day's spend and the starts per 10 minutes). */
export function runsSince(db: Db, since: number): RunRow[] {
  return db
    .select()
    .from(t.scheduleRuns)
    .where(and(gte(t.scheduleRuns.startedAt, since), scheduled(db)))
    .all();
}

/** Ends the open runs of a hosted session (the owner touched it, the next wake-up came). */
export function endRuns(
  db: Db,
  hostedId: string,
  at: number,
  why: string,
  spendEnd: number | null,
) {
  for (const run of db
    .select()
    .from(t.scheduleRuns)
    .where(
      and(
        eq(t.scheduleRuns.hostedId, hostedId),
        isNotNull(t.scheduleRuns.startedAt),
        isNull(t.scheduleRuns.endedAt),
      ),
    )
    .all()) {
    updateRun(db, run.id, { endedAt: at, why: run.why ?? why, spendEnd });
  }
}

/**
 * Delivers a due entry in one transaction: moves it to done, ends the session's open runs (not for
 * a branch, which leaves the session as it is) and writes the run. Null when something else
 * delivered or cancelled it first.
 */
export function deliver(
  db: Db,
  entry: ScheduleRow,
  run: Omit<NewRun, 'scheduleId' | 'dueAt'>,
  from: readonly ScheduleState[],
  now = Date.now(),
): RunRow | null {
  return atomic(db, () => {
    if (!moveEntry(db, entry.id, from, 'done', { lastAt: now, why: null }, now)) return null;
    if (entry.targetId && run.outcome !== BRANCHED) {
      endRuns(db, entry.targetId, now, 'next wake-up', run.spendBase ?? null);
    }
    return addRun(db, { ...run, scheduleId: entry.id, dueAt: entry.nextAt ?? now });
  });
}

// ------------------------------------------------------------------ the clock

export function addGap(db: Db, gap: Gap): void {
  db.insert(t.clockGaps)
    .values({ id: newId(), fromAt: gap.from, toAt: gap.to, why: gap.why })
    .run();
}

/** The gap that holds `at`, when the clock had stopped then. */
export function gapAround(db: Db, at: number): Gap | null {
  const row = db
    .select()
    .from(t.clockGaps)
    .where(and(lte(t.clockGaps.fromAt, at), gte(t.clockGaps.toAt, at)))
    .orderBy(desc(t.clockGaps.toAt))
    .get();
  return row
    ? { from: row.fromAt, to: row.toAt, why: row.why === 'down' ? 'down' : 'asleep' }
    : null;
}

/** Whether the clock stopped at any time after `at`. */
export const gapSince = (db: Db, at: number): boolean =>
  !!db.select({ id: t.clockGaps.id }).from(t.clockGaps).where(gt(t.clockGaps.toAt, at)).get();

// ------------------------------------------------------------------ views

/**
 * An open entry as the pages show it (the forecast is the server's). `title`: names the session one
 * waits for, where the owner reads it; the session that waits is told no title.
 */
export function wakeView(
  row: ScheduleRow,
  title: (hostedId: string) => string | null = () => null,
): WakeUpView {
  const p = wakePayload(row);
  const wait = readWait(row);
  const other = wait?.on.kind === 'session' ? title(wait.on.id) : null;
  return {
    id: row.id,
    at: row.nextAt ?? Number(row.rule),
    note: row.note ?? '',
    as: p.as,
    by: p.by,
    state: row.state === 'queued' || row.state === 'held' ? row.state : 'active',
    why: row.why,
    chain: row.chain,
    setAt: row.createdAt,
    setBy: row.createdBy,
    sleeps: p.sleeps,
    ...(p.limit ? { limit: { stoppedAt: p.limit.at, window: p.limit.window } } : {}),
    ...(row.why === 'plan-share' ? { heldUntil: p.heldUntil ?? null } : {}),
    ...(wait ? { waits: waitView(wait, other) } : {}),
  };
}

/** A wake-up named by its id or the start of it (four characters at least), among `rows`. */
export function findWake(rows: readonly ScheduleRow[], ref: string): ScheduleRow | 'none' | 'many' {
  const r = ref.trim().toLowerCase();
  const exact = rows.find((row) => row.id === r || row.id === `w-${r}`);
  if (exact) return exact;
  const bare = r.replace(/^w-/, '');
  if (bare.length < 4) return 'none';
  const found = rows.filter((row) => row.id.slice(2).startsWith(bare));
  if (found.length === 1 && found[0]) return found[0];
  return found.length === 0 ? 'none' : 'many';
}

/**
 * What a pending wake-up will read again, as things stand now: nothing for a fresh session; the
 * context cheaply while the cache will still be alive at the time and the session stays up; else
 * all of it at a cache write's price. A compaction not done yet leaves it unknown.
 */
export function wakeForecast(
  row: ScheduleRow,
  s: {
    state: string;
    cache?: { expiresAt: number; lifetimeMs: number } | null;
    context?: { tokens: number } | null;
  },
): WakeForecast | null {
  const p = wakePayload(row);
  if (p.as === 'fresh' || p.as === 'start') return { tokens: 0, warm: false, usd: 0 };
  const at = row.nextAt ?? Number(row.rule);
  const tokens = s.context?.tokens ?? null;
  // A branch reads the session's living cache whether the session itself sleeps or not.
  const staysUp = p.as === 'branch' || (s.state === 'running' && !(p.sleeps && !p.slept));
  const warm = staysUp && !!s.cache && s.cache.lifetimeMs > 0 && s.cache.expiresAt > at;
  if (p.as === 'compacted' && !p.slept) return { tokens: null, warm, usd: null };
  if (tokens === null) return null;
  if (warm) return { tokens: 0, warm: true, usd: warmCost(tokens, p.model ?? null) };
  const lifetime = s.cache?.lifetimeMs || p.lifetimeMs || DEFAULT_LIFETIME;
  return { tokens, warm: false, usd: coldCost(tokens, p.model ?? null, lifetime) };
}
