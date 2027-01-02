// The routines' runner (docs/scheduling.md, "Routines"), driven by the scheduler's tick: it takes a
// routine's entries as they come due and starts the run, and follows each run under way to its end.
//
// - A session routine (action start) starts a hosted session with its prompt through the daemon's
//   `create`, as New session does (fresh), or prompts the routine's one hosted session again
//   (continued). Its run ends when the turn ends (idle after working); a question or a permission
//   prompt makes it wait on the owner, which stops its time and, after an hour, tells the Inbox;
//   past its time or spend it is interrupted, told to write down where it is and stop, and put to
//   sleep once that turn ends. Its last reply is kept on the run, and is what the Inbox is told.
//   What it said of itself (`vitrine routine result`) is how the run ends; a turn an API error
//   ended is a failure.
// - Its check, when it has one, runs first (src/core/routine-check.ts), with no model: exit 0 starts
//   the session, with what the check printed as data; under 100 there is nothing to do and nothing
//   starts; 100 and more, a deadline or a start that failed is a failed run. What bars a command from
//   being one is asked again before each run, and one a session proposed stays that session's own.
// - A script routine (action run) runs its command line in its folder through runCommand: /bin/sh
//   with no profile, a clean environment, a deadline that stops it and its process group; its exit
//   code and its output's last lines (redacted) stay on the run. No agent, no spend.
// - Every start meets the caps first (startRefusal): the switch (scheduled times only), its own runs
//   a day, all routines' runs a day, the day's scheduled spend shared with wake-ups, and the
//   scheduled sessions running at once (a time waits its turn; Run now is refused).
// - What follows a failure is src/core/routine-failure.ts: one that passes by itself is tried once
//   more and not counted, one that cannot pass pauses the routine at once, and three others (or
//   limited runs) in a row pause it. Each pause tells the Inbox.
// - A routine past its end date or its last run is finished, and told once.
//
// The clock, the daemon, the spend and the command runner are injected: the tests move the clock
// and use a fake daemon, never waiting.

import { and, asc, eq, lte } from 'drizzle-orm';
import { AFTER_GAP_MS } from '../core/after-sleep.ts';
import { asleepSince } from '../core/after-sleep-store.ts';
import type { Db } from '../core/db.ts';
import { getHosted, hasTerminal, hostedIdsOf, liveRecordOf } from '../core/hosted.ts';
import { type AboutRef, raiseNotification } from '../core/inbox.ts';
import { locateTranscript } from '../core/indexer.ts';
import { markSlept } from '../core/lifecycle.ts';
import { carriesOn } from '../core/limit-stop.ts';
import { limitSwitches } from '../core/limit-wake.ts';
import { ensureRoutineMemory } from '../core/long/memory.ts';
import { heldWhy } from '../core/plan-share.ts';
import { timePrefs } from '../core/reminders.ts';
import { hostedReplies } from '../core/replies.ts';
import { checkKept, checkProblem, runCheck } from '../core/routine-check.ts';
import {
  afterFailure,
  causeOf,
  type FailureFacts,
  failedTurn,
  failureKind,
} from '../core/routine-failure.ts';
import { checkOf, checkUnread, endOf, keepsMemory } from '../core/routine-options.ts';
import { scriptArgv, scriptEnv, sessionMarks } from '../core/routine-script.ts';
import {
  addRoutineRun,
  dayStart,
  entryPayload,
  FAILURES_TO_PAUSE,
  fillPrompt,
  finishRoutines,
  getRoutine,
  getRoutineRun,
  LIMIT_TEXT,
  limitsOf,
  markKept,
  nextTime,
  nextTimes,
  noteRunData,
  notifyOf,
  openRoutineRuns,
  outputTail,
  ownStart,
  passedOver,
  pauseRoutine,
  type RoutineRow,
  type RoutineRunRow,
  replyKept,
  replyNotice,
  routineLimits,
  routineSessionPrompt,
  runData,
  runSpend,
  runsOf,
  runsStartedSince,
  runTitle,
  type StartRefusal,
  scheduleNext,
  scheduleRetry,
  startRefusal,
  toldWhenDone,
  updateRoutineRun,
  WAITING_NOTE_MS,
} from '../core/routines.ts';
import { runCommand } from '../core/run.ts';
import { sayHere } from '../core/say.ts';
import { MINUTE, type ScheduleWhy } from '../core/schedule.ts';
import {
  gapAround,
  gapSince,
  moveEntry,
  noteWhy,
  type ScheduleRow,
} from '../core/schedule-store.ts';
import * as t from '../core/schema.ts';
import { capRefusal, runningNow, sessionCaps } from '../core/session-cap.ts';
import { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { folderProblem } from '../core/start.ts';
import { mayStartByItself, type PlanAsk } from '../core/start-gate.ts';
import { tellHeld } from '../core/start-held.ts';
import { getSession } from '../core/store.ts';
import { teamHolds } from '../core/teams.ts';
import { startedFor } from '../core/vault/caller.ts';
import { withLifecycle } from '../daemon/archive.ts';
import { DaemonUnavailable } from '../daemon/client.ts';
import { defaultsRefusal, startOptionsRefusal } from '../daemon/protocol.ts';
import { isDefaultStart, startDefaults } from '../shared/start-options.ts';
import { clockText, whenText } from '../shared/time-format.ts';
import type {
  AppSettings,
  HostedSession,
  PlanHeld,
  RoutineCheck,
  RoutineCheckTried,
} from '../shared/types.ts';
import { resetClock } from './limits.ts';
import { storedPlan } from './plan-gate.ts';
import { tidyRuns } from './routine-tidy.ts';
import type { SchedulerDaemon } from './scheduler.ts';
import { startKind } from './start-kind.ts';
import { transcriptEnd } from './transcript-end.ts';

/** A run that never started working within this is ended as failed. */
const NO_TURN_MS = 10 * MINUTE;
/** A turn shorter than a tick: idle, its status changed since the run began, and this long gone. */
const QUIET_TURN_MS = MINUTE;
/** A missed time is not run late when the next one is nearer than this. */
const TOO_LATE_MS = 60 * MINUTE;

export interface RoutineRunnerOptions {
  db: Db;
  daemon: SchedulerDaemon;
  now: () => number;
  /** A Claude session's spend so far at list price. */
  spend: (sessionId: string) => number;
  live?: typeof readLive;
  /** What the plan's limits say to the gate (src/server/plan-gate.ts). */
  plan?: PlanAsk;
  /** Where a Claude session's transcript is; default the indexer's lookup. */
  transcript?: typeof locateTranscript;
  /** Runs a command (runCommand; tests may wrap it). */
  run?: typeof runCommand;
  /** The environment a command run's clean one is taken from (the server's). */
  env?: Record<string, string | undefined>;
  /** How long a minute of a script's deadline, and of a check's, is (tests shorten it). */
  minuteMs?: number;
  /** After the deadline's SIGTERM, how long before SIGKILL. */
  graceMs?: number;
  /** The rest of scheduled work: woken sessions working now, and their spend today. */
  others?: {
    working: (byId: Map<string, HostedSession>) => number;
    daySpent: (now: number) => number;
  };
}

/** Whose a check is when a session proposed its routine. */
type CheckOwner = { sessionId: string; terminal: string | null };

/** Said of a run that waited for this machine to have room. */
const LATE_BY_LOAD = 'late: this machine was under load';

const WHY_OF: Record<StartRefusal['why'], ScheduleWhy> = {
  off: 'off',
  'routine-day': 'routine-runs',
  day: 'day-runs',
  spend: 'day-spend',
  'at-once': 'at-once',
  sessions: 'at-once',
};

const LATE_WORDS = {
  asleep: sayHere('the Mac was asleep'),
  down: 'Vitrine was not running',
} as const;
/** What follows a run's end: it counts, the routine pauses, or neither: told, left, or not yet told. */
type Next = 'count' | 'pause' | 'told' | 'left' | 'quiet';
const NEXT = { leave: 'left', pause: 'pause', count: 'count' } as const satisfies Record<
  string,
  Next
>;

/** Whether the newest run that failed did so at its check. */
const lastFailedAtCheck = (runs: readonly RoutineRunRow[]): boolean => {
  const failed = runs.find((run) => run.outcome === 'failed' || run.outcome === 'limit');
  return failed !== undefined && runData(failed).failure?.step === 'check';
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const money = (usd: number) => `$${usd.toFixed(2)}`;

export class RoutineRunner {
  readonly #db: Db;
  readonly #daemon: SchedulerDaemon;
  readonly #now: () => number;
  readonly #spend: (sessionId: string) => number;
  readonly #live: typeof readLive;
  readonly #plan: PlanAsk;
  readonly #transcript: typeof locateTranscript;
  readonly #run: typeof runCommand;
  readonly #env: Record<string, string | undefined>;
  readonly #minuteMs: number;
  readonly #graceMs: number;
  readonly #others: NonNullable<RoutineRunnerOptions['others']>;
  readonly #inflight = new Map<string, Promise<void>>();
  /** Routines a run of ended since the last look at their older ones (tidyRuns). */
  readonly #ended = new Set<string>();
  /** The form's Try it now is running a check: one at a time. */
  #trying = false;

  constructor(o: RoutineRunnerOptions) {
    this.#db = o.db;
    this.#daemon = o.daemon;
    this.#now = o.now;
    this.#spend = o.spend;
    this.#live = o.live ?? readLive;
    this.#plan = o.plan ?? storedPlan(o.db);
    this.#transcript = o.transcript ?? locateTranscript;
    this.#run = o.run ?? runCommand;
    this.#env = o.env ?? process.env;
    this.#minuteMs = o.minuteMs ?? MINUTE;
    this.#graceMs = o.graceMs ?? 2000;
    this.#others = o.others ?? { working: () => 0, daySpent: () => 0 };
  }

  /** Waits for the starts and command runs under way (tests, and stopping). */
  async settle(): Promise<void> {
    await Promise.allSettled([...this.#inflight.values()]);
  }

  #track(id: string, work: Promise<unknown>): Promise<void> {
    const done = work
      .then(() => undefined)
      .catch((error: unknown) => console.error(error))
      .finally(() => this.#inflight.delete(id));
    this.#inflight.set(id, done);
    return done;
  }

  // ---------------------------------------------------------------- the shared caps

  /** Runs working now (waiting on the owner does not count). */
  running(): number {
    return openRoutineRuns(this.#db).filter((r) => r.outcome === 'running').length;
  }

  #spendSafe(sessionId: string): number | null {
    try {
      return this.#spend(sessionId);
    } catch {
      return null;
    }
  }

  /** What the plan's limits hold back now, for the routines' pages; null when nothing. */
  heldNow(now: number): PlanHeld | null {
    return this.#plan('routine', now);
  }

  /** What a run has spent so far at list price (to its end once ended), or null when not known. */
  spendNow(run: RoutineRunRow): number | null {
    const total = run.endedAt === null && run.sessionId ? this.#spendSafe(run.sessionId) : null;
    return runSpend(run, total);
  }

  /** Routine runs' spend today at list price. */
  daySpent(now: number): number {
    let sum = 0;
    for (const run of runsStartedSince(this.#db, dayStart(now))) sum += this.spendNow(run) ?? 0;
    return sum;
  }

  #refusal(r: RoutineRow, scheduled: boolean, byId: Map<string, HostedSession>, now: number) {
    const limits = routineLimits(getSettings(this.#db));
    const today = dayStart(now);
    return startRefusal({
      name: r.name,
      scheduled,
      limits,
      routineMax: limitsOf(r, limits).maxRunsPerDay,
      routineToday: runsStartedSince(this.#db, today, r.id).length,
      allToday: runsStartedSince(this.#db, today).length,
      daySpent: this.daySpent(now) + this.#others.daySpent(now),
      runningNow: this.running() + this.#others.working(byId),
    });
  }

  /** A run that would start a session over the cap on running sessions (src/core/session-cap.ts). */
  #overCap(r: RoutineRow, byId: Map<string, HostedSession>): StartRefusal | null {
    if (r.action !== 'start') return null;
    const goesOn = r.sessionMode === 'continued' && byId.get(r.continueHostedId ?? '');
    if (goesOn && goesOn.state === 'running') return null;
    const caps = sessionCaps(getSettings(this.#db));
    const words = capRefusal(caps, runningNow(this.#db, [...byId.values()]), `routine:${r.id}`);
    return words ? { why: 'sessions', words, setting: 'startedSessionsAtOnce', wait: false } : null;
  }

  // ---------------------------------------------------------------- the tick

  #dueEntries(now: number): ScheduleRow[] {
    return this.#db
      .select()
      .from(t.schedules)
      .where(
        and(
          eq(t.schedules.kind, 'routine'),
          eq(t.schedules.state, 'active'),
          lte(t.schedules.nextAt, now),
        ),
      )
      .orderBy(asc(t.schedules.nextAt))
      .all();
  }

  /**
   * One tick: the routines that reached their end, the runs under way, the times that came due,
   * then the old runs of the routines one of which ended. Returns whether anything changed.
   */
  async tick(now: number, settled: boolean): Promise<boolean> {
    let changed = this.#finish(now);
    const due = this.#dueEntries(now);
    // A start or a command under way is followed by its own promise. It may end while the list is
    // awaited, which knows nothing of its session yet: that run is the next tick's.
    const open = openRoutineRuns(this.#db).filter((run) => !this.#inflight.has(run.id));
    if (due.length === 0 && open.length === 0 && this.#ended.size === 0) return changed;
    let views: HostedSession[] | null = null;
    try {
      views = withLifecycle(this.#db, await this.#daemon.list());
    } catch (error) {
      if (!(error instanceof DaemonUnavailable)) throw error;
    }
    const byId = new Map((views ?? []).map((v) => [v.id, v]));
    for (const run of open)
      changed = (await this.#watch(run, byId, views !== null, settled, now)) || changed;
    changed = (await this.#due(due, byId, views !== null, settled, now)) || changed;
    if (views !== null) changed = (await this.#tidy(byId, now)) || changed;
    return changed;
  }

  /** The routines whose end date or last run has gone by: finished, and told once. */
  #finish(now: number): boolean {
    const over = finishRoutines(this.#db, now);
    for (const { routine: r, why } of over) {
      if (notifyOf(r) === 'never') continue;
      const { until, maxRuns } = endOf(r);
      this.#raise(
        'routine-finished',
        `${r.name} is finished`,
        why === 'runs'
          ? `It had its ${maxRuns} ${maxRuns === 1 ? 'run' : 'runs'}. Nothing more runs unless you give it more, with Edit on its page.`
          : `Its end, ${whenText(until ?? now, timePrefs(getSettings(this.#db)), now)}, has passed. Nothing more runs unless you give it a later one, with Edit on its page.`,
        `routine-over:${r.id}:${now}`,
        { routineId: r.id },
      );
    }
    return over.length > 0;
  }

  /** Archives the sessions of runs past what a routine keeps, once a run of it ended. */
  async #tidy(byId: Map<string, HostedSession>, now: number): Promise<boolean> {
    let changed = false;
    for (const id of [...this.#ended]) {
      this.#ended.delete(id);
      const r = getRoutine(this.#db, id);
      if (!r || r.state === 'deleted') continue;
      const tidying = { db: this.#db, daemon: this.#daemon, byId, now };
      changed = (await tidyRuns(tidying, r)) || changed;
    }
    return changed;
  }

  // ---------------------------------------------------------------- what came due

  async #due(
    due: ScheduleRow[],
    byId: Map<string, HostedSession>,
    daemonUp: boolean,
    settled: boolean,
    now: number,
  ): Promise<boolean> {
    let changed = false;
    for (const entry of due) {
      const r = entry.targetId ? getRoutine(this.#db, entry.targetId) : null;
      if (!r || r.state === 'deleted' || r.state === 'dismissed' || r.state !== 'active') {
        const why: ScheduleWhy = r && r.state === 'paused' ? 'paused' : 'gone';
        changed =
          moveEntry(
            this.#db,
            entry.id,
            ['active'],
            'cancelled',
            { why, cancelledAt: now, cancelledBy: 'vitrine' },
            now,
          ) || changed;
        continue;
      }
      // Nothing starts on the tick that saw a gap: the Mac may sleep again within seconds.
      if (!settled) continue;
      const p = entryPayload(entry);
      const dueAt = entry.nextAt ?? now;
      if (r.action === 'start' && !daemonUp) {
        if (entry.why !== 'starting') noteWhy(this.#db, entry.id, 'starting', now);
        continue;
      }
      const behind = p.trigger === 'schedule' && now - dueAt > entry.lateMs;
      // A run that was held did not miss its time: it runs once it may, whatever `missed` says. One
      // this machine's load, or its session's paused team, held did when the clock stopped meanwhile.
      const kept = p.kept === true;
      const held = entry.why === 'load' || entry.why === 'team-paused';
      const waited = kept || (held && !gapSince(this.#db, dueAt));
      const late = behind && !waited;
      const gap = late ? gapAround(this.#db, dueAt) : null;
      const lateWhy = late
        ? `late: ${LATE_WORDS[gap?.why === 'asleep' ? 'asleep' : 'down']}`
        : null;
      const close = (why: ScheduleWhy | null) =>
        moveEntry(this.#db, entry.id, ['active'], 'done', { why, lastAt: now }, now);
      const next = () => {
        if (p.trigger === 'schedule') scheduleNext(this.#db, r, dueAt, now);
      };
      // A late run just before the regular one would only do its work twice.
      const [regular] = late ? nextTimes(this.#db, r, now, now, 1) : [];
      const soon = regular !== undefined && regular - now < TOO_LATE_MS ? regular : null;
      if (late && (r.missed !== 'late-once' || soon !== null)) {
        if (!close('missed')) continue;
        const ask = r.missed === 'ask';
        addRoutineRun(this.#db, {
          routineId: r.id,
          scheduleId: entry.id,
          trigger: p.trigger,
          dueAt,
          outcome: ask ? 'missed' : 'skipped',
          why:
            r.missed === 'late-once' && soon !== null
              ? `its next run is at ${this.#clock(soon)}`
              : `missed its time (${LATE_WORDS[gap?.why === 'asleep' ? 'asleep' : 'down']})`,
          late: 1,
          endedAt: now,
        });
        if (ask) {
          this.#raise(
            'routine-missed',
            `${r.name} missed its ${this.#clock(dueAt)} run`,
            `It came due while ${LATE_WORDS[gap?.why === 'asleep' ? 'asleep' : 'down']} and was not started late. Run it now from its page, or leave it for its next time.`,
            `routine-missed:${entry.id}`,
            { routineId: r.id },
          );
        }
        next();
        changed = true;
        continue;
      }
      if (openRoutineRuns(this.#db, r.id).length > 0) {
        if (!close('previous')) continue;
        addRoutineRun(this.#db, {
          routineId: r.id,
          scheduleId: entry.id,
          trigger: p.trigger,
          dueAt,
          outcome: 'skipped',
          why: 'its previous run was still working',
          endedAt: now,
        });
        next();
        changed = true;
        continue;
      }
      // This machine under load, or the plan's share kept for the owner, holds what came due
      // (src/core/start-gate.ts), never a Run now. A command asks nothing of the plan.
      const gate =
        p.trigger === 'now'
          ? null
          : mayStartByItself(
              r.action === 'run' ? 'script' : 'routine',
              now,
              this.#plan,
              // One that types into a session of a paused team waits with it.
              r.sessionMode === 'continued' && r.continueHostedId
                ? teamHolds(this.#db).get(r.continueHostedId)
                : null,
            );
      if (gate) {
        if (entry.why !== gate.why) {
          noteWhy(this.#db, entry.id, gate.why, now);
          changed = true;
        }
        if (gate.why === 'load') tellHeld(this.#db, gate, `the routine ${r.name}`);
        else if (gate.why === 'plan-share' && !kept) this.#keepBack(entry, r, gate.plan, now);
        continue;
      }
      const refused =
        this.#refusal(r, p.trigger !== 'now', byId, now) ??
        (p.trigger === 'now' ? null : this.#overCap(r, byId));
      if (refused?.wait) {
        if (entry.why !== 'at-once' && (kept || !waited))
          noteWhy(this.#db, entry.id, 'at-once', now);
        continue;
      }
      if (refused) {
        if (!close(WHY_OF[refused.why])) continue;
        const run = addRoutineRun(this.#db, {
          routineId: r.id,
          scheduleId: entry.id,
          trigger: p.trigger,
          dueAt,
          outcome: 'refused',
          why: refused.words,
          endedAt: now,
        });
        this.#raise(
          'routine-failed',
          `${r.name} did not run at ${this.#clock(dueAt)}`,
          refused.words,
          `routine-refused:${run.id}`,
          { setting: refused.setting, routineId: r.id },
        );
        next();
        changed = true;
        continue;
      }
      if (!close(null)) continue;
      const run = addRoutineRun(this.#db, {
        routineId: r.id,
        scheduleId: entry.id,
        trigger: p.trigger,
        dueAt,
        startedAt: now,
        countedAt: now,
        outcome: 'running',
        attempt: p.attempt,
        late: behind && !kept ? 1 : 0,
        why: kept ? 'waited for the plan’s limits' : (lateWhy ?? (behind ? LATE_BY_LOAD : null)),
      });
      // After its own run is there, so that a routine with a last run gives no time past it.
      next();
      changed = true;
      void this.#begin(r, run, byId);
    }
    return changed;
  }

  /** A run held back by the plan's kept share: marked, so that it is told once and is not missed. */
  #keepBack(entry: ScheduleRow, r: RoutineRow, held: PlanHeld, now: number): void {
    markKept(this.#db, entry, now);
    this.#raise(
      'plan-held',
      `${r.name} waits for your plan’s limits`,
      `Its ${this.#clock(entry.nextAt ?? now)} run waits: ${heldWhy(held)}. ${
        held.until === null
          ? 'It runs by itself once the plan has room again.'
          : `It runs by itself at ${resetClock(held.until, now, timePrefs(getSettings(this.#db)))}.`
      }\n\nRun now, on its page, does not wait. How much is kept is in Settings, Scheduling (planKeepFrom).`,
      `plan-held:${entry.id}`,
      { routineId: r.id },
    );
  }

  #begin(r: RoutineRow, run: RoutineRunRow, byId: Map<string, HostedSession>): Promise<void> {
    return this.#track(
      run.id,
      r.action === 'run' ? this.#script(r, run) : this.#start(r, run, byId),
    );
  }

  // ---------------------------------------------------------------- the check before a session

  /** A session run: its check, when it has one, then its session unless there is nothing to do. */
  async #start(r: RoutineRow, run: RoutineRunRow, byId: Map<string, HostedSession>): Promise<void> {
    const check = checkOf(r);
    // Never without the check it was given: what this build cannot read may have said no.
    if (checkUnread(r)) {
      this.#fail(r, run, {
        step: 'check',
        code: 'unread',
        words: 'its check cannot be read by this version of Vitrine',
      });
      return;
    }
    const goesOn = r.sessionMode === 'continued' && r.continueHostedId !== null;
    const folder = check || !goesOn ? folderProblem(r.cwd) : null;
    if (folder) {
      this.#fail(r, run, { step: 'start', code: 'folder', words: `could not start: ${folder}` });
      return;
    }
    if (!check) return this.#session(r, run, byId, null);
    // As when it was saved: its owner may have barred the command since.
    const barred = checkProblem(check, r.cwd, getSettings(this.#db).autoAcceptNever);
    if (barred) {
      this.#fail(r, run, { step: 'check', code: 'barred', words: barred.replace(/\.$/, '') });
      return;
    }
    const did = await this.#check(check, r.cwd, r.id, run.id, { by: this.#proposer(r) });
    noteRunData(this.#db, run.id, { check: checkKept(did) });
    const fresh = getRoutineRun(this.#db, run.id) ?? run;
    if (did.verdict === 'failed') {
      this.#fail(r, fresh, {
        step: 'check',
        words: did.why ?? 'its check failed',
        exit: did.exit,
        printed: did.output,
      });
      return;
    }
    if (did.verdict === 'nothing') {
      // No session, no spend, and no run against the day's caps or its own last one.
      this.#end(r, fresh, 'nothing', run.why, { startedAt: null });
      return;
    }
    // Minutes may have gone by: the owner may have paused it, and its one session may work.
    if (getRoutine(this.#db, r.id)?.state !== r.state) {
      this.#end(r, fresh, 'skipped', 'it was paused or changed while its check ran', {
        startedAt: null,
      });
      return;
    }
    const views = goesOn ? await this.#daemon.list().catch(() => null) : null;
    const now = views
      ? new Map(withLifecycle(this.#db, views).map((v): [string, HostedSession] => [v.id, v]))
      : byId;
    return this.#session(r, fresh, now, did.output);
  }

  /**
   * The session that proposed a routine, whose own its check then stays; null for the owner's. The
   * owner read the command line and not what the files it names will hold, so nothing it asks of
   * Vitrine is their asking.
   */
  #proposer(r: RoutineRow): CheckOwner | null {
    if (r.createdBy !== 'session') return null;
    const sessionId = r.createdByRef ?? r.id;
    return { sessionId, terminal: hostedIdsOf(this.#db, sessionId)[0] ?? null };
  }

  #check(
    check: RoutineCheck & { seconds: number },
    cwd: string,
    routineId: string,
    runId: string,
    { by = null, signal }: { by?: CheckOwner | null; signal?: AbortSignal | undefined } = {},
  ): Promise<RoutineCheckTried> {
    return runCheck(check, {
      run: this.#run,
      cwd,
      env: { ...scriptEnv(this.#env, routineId, runId), ...(by ? sessionMarks(by) : {}) },
      now: this.#now,
      secondMs: this.#minuteMs / 60,
      graceMs: this.#graceMs,
      ...(signal ? { signal } : {}),
      ...(by ? { started: (pid) => startedFor(pid, { sessionId: by.sessionId, cwd }) } : {}),
    });
  }

  /**
   * The form's Try it now: the check alone, in a folder, kept nowhere. One at a time; null while
   * another runs. `signal`: the page that asked is gone.
   */
  async tryCheck(
    check: RoutineCheck & { seconds: number },
    cwd: string,
    signal?: AbortSignal,
  ): Promise<RoutineCheckTried | null> {
    if (this.#trying) return null;
    this.#trying = true;
    try {
      return await this.#check(check, cwd, 'try', 'try', { signal });
    } finally {
      this.#trying = false;
    }
  }

  // ---------------------------------------------------------------- starting a session run

  async #session(
    r: RoutineRow,
    run: RoutineRunRow,
    byId: Map<string, HostedSession>,
    /** What its check printed. */
    printed: string | null,
  ): Promise<void> {
    const prefs = timePrefs(getSettings(this.#db));
    const last =
      runsOf(this.#db, r.id, 20).find((x) => x.id !== run.id && x.startedAt !== null) ?? null;
    // Its hooks give the memory as the session starts (src/hooks/long.ts), so it is there before.
    const memory = keepsMemory(r);
    if (memory) ensureRoutineMemory(this.#db, r.id, this.#now());
    const text = routineSessionPrompt(
      fillPrompt(r.prompt ?? '', this.#now(), last, prefs),
      notifyOf(r),
      printed,
      memory,
    );
    try {
      if (r.sessionMode === 'continued' && r.continueHostedId) {
        const row = getHosted(this.#db, r.continueHostedId);
        if (row && row.archivedAt === null) {
          const view = byId.get(row.id);
          if (view?.state === 'running' && (view.status === 'busy' || view.status === 'waiting')) {
            this.#end(r, run, 'skipped', 'its session was in use (working, or waiting on you)', {
              startedAt: null,
            });
            return;
          }
          const sid = view?.claudeSessionId ?? row.claudeSessionId;
          updateRoutineRun(this.#db, run.id, {
            hostedId: row.id,
            sessionId: sid,
            spendBase: sid ? this.#spendSafe(sid) : null,
          });
          await this.#daemon.prompt(row.id, text);
          return;
        }
      }
      // It starts with the defaults and what the routine names over them: never through a daemon
      // that would start claude without them.
      const settings = getSettings(this.#db);
      const ask = async () => (this.#daemon.hello ? this.#daemon.hello() : null);
      const own = ownStart(r);
      const named = !isDefaultStart(own);
      const options = { ...startDefaults(settings), ...own };
      const refused = named
        ? startOptionsRefusal(options, await ask())
        : await defaultsRefusal(settings, ask);
      if (refused) throw new Error(refused);
      const { backing } = await startKind({
        cwd: r.cwd,
        options,
        settings,
        hello: ask,
      });
      const made = await this.#daemon.create({
        cwd: r.cwd,
        title: runTitle(r, run.dueAt, prefs, this.#now()),
        prompt: text,
        ...(r.model ? { model: r.model } : {}),
        ...(named ? { startOptions: options } : {}),
        ...(backing === 'chat' ? { backing } : {}),
      });
      updateRoutineRun(this.#db, run.id, {
        hostedId: made.id,
        sessionId: made.claudeSessionId,
        spendBase: 0,
      });
      if (r.sessionMode === 'continued') {
        this.#db
          .update(t.routines)
          .set({ continueHostedId: made.id })
          .where(eq(t.routines.id, r.id))
          .run();
      }
    } catch (error) {
      this.#fail(r, getRoutineRun(this.#db, run.id) ?? run, {
        step: 'start',
        code: error instanceof DaemonUnavailable ? 'daemon' : null,
        words: `could not start: ${message(error).slice(0, 200)}`,
      });
    }
  }

  // ---------------------------------------------------------------- a script run

  async #script(r: RoutineRow, run: RoutineRunRow): Promise<void> {
    const own = limitsOf(r, routineLimits(getSettings(this.#db)));
    const folder = folderProblem(r.cwd);
    if (folder) {
      this.#fail(r, run, { step: 'command', code: 'folder', words: `could not start: ${folder}` });
      return;
    }
    const started = this.#now();
    const ran = await this.#run(scriptArgv(r.command ?? ''), {
      cwd: r.cwd,
      env: scriptEnv(this.#env, r.id, run.id),
      timeoutMs: own.timeoutMinutes * this.#minuteMs,
      graceMs: this.#graceMs,
      maxBytes: 1 << 20,
    });
    const output = outputTail(`${ran.out}${ran.err}`) || null;
    const done = { exitCode: ran.code, output, workMs: Math.max(0, this.#now() - started) };
    const fresh = getRoutineRun(this.#db, run.id) ?? run;
    if (ran.failed)
      this.#fail(
        r,
        fresh,
        { step: 'command', words: `could not start: ${ran.failed}`, printed: ran.failed },
        done,
      );
    else if (ran.timedOut)
      this.#end(
        r,
        fresh,
        'limit',
        `stopped at its deadline of ${own.timeoutMinutes} min, with everything it started (Settings, Scheduling: Longest script run)`,
        done,
      );
    else if (ran.code === 0) this.#end(r, fresh, 'done', null, done);
    else
      this.#fail(
        r,
        fresh,
        {
          step: 'command',
          words:
            ran.code !== null ? `exited with ${ran.code}` : `ended by ${ran.signal ?? 'a signal'}`,
          exit: ran.code,
          printed: output,
        },
        done,
      );
  }

  // ---------------------------------------------------------------- following a run

  async #watch(
    run: RoutineRunRow,
    byId: Map<string, HostedSession>,
    daemonUp: boolean,
    settled: boolean,
    now: number,
  ): Promise<boolean> {
    const r = getRoutine(this.#db, run.routineId);
    if (!r) return false;
    // None is under way here (tick): one this server did not start was cut off by a restart.
    if (r.action === 'run' || run.hostedId === null) {
      this.#end(r, run, 'failed', 'Vitrine restarted while it ran');
      return true;
    }
    if (!daemonUp) return false;
    const row = getHosted(this.#db, run.hostedId);
    const view = byId.get(run.hostedId);
    if (!row || !view) {
      this.#end(r, run, 'failed', 'its session is gone');
      return true;
    }
    const patch: Partial<RoutineRunRow> = {};
    const sid = run.sessionId ?? view.claudeSessionId;
    if (!run.sessionId && view.claudeSessionId) {
      patch.sessionId = view.claudeSessionId;
      if (run.spendBase === null) patch.spendBase = 0;
    }
    const base = patch.spendBase ?? run.spendBase;
    const spent = sid && base !== null ? Math.max(0, (this.#spendSafe(sid) ?? base) - base) : 0;
    const turnFrom = run.limitedAt ?? run.startedAt ?? now;
    if (view.state !== 'running') {
      if (run.limitedAt !== null) this.#end(r, run, 'limit', run.why, patch);
      else if (view.state === 'exited')
        this.#end(
          r,
          run,
          'failed',
          `its session ended (${view.exitReason ?? 'exited'}${view.exitCode !== null ? `, code ${view.exitCode}` : ''})`,
          patch,
        );
      else if (run.busyAt !== null) this.#turnEnded(r, run, sid, view.cwd, patch);
      else this.#end(r, run, 'failed', 'its session was put to sleep before its turn ended', patch);
      return true;
    }
    const status = view.status;
    const waiting = status === 'waiting' || (status === null && !!view.dialog);
    // The time since the last look counts as work when it was working then; never across a gap
    // (the Mac asleep, Vitrine down).
    let workMs = run.workMs;
    if (settled && run.outcome !== 'waiting') {
      workMs += Math.max(0, now - (run.countedAt ?? turnFrom));
      patch.workMs = workMs;
    }
    if (waiting) {
      patch.outcome = 'waiting';
      patch.waitingSince = run.waitingSince ?? now;
      if (now - (run.waitingSince ?? now) >= WAITING_NOTE_MS && run.waitingNotedAt === null) {
        patch.waitingNotedAt = now;
        this.#raise(
          'routine-waiting',
          `${r.name} waits for you`,
          `Its run of ${this.#clock(run.dueAt)} has waited an hour on a question or a permission prompt. Its time stops while it waits.`,
          `routine-waiting:${run.id}`,
          { sessionId: sid },
        );
      }
    } else {
      if (run.outcome === 'waiting') {
        patch.outcome = 'running';
        patch.waitingSince = null;
      }
    }
    patch.countedAt = now;
    let busyAt = run.busyAt;
    if (status === 'busy') busyAt = patch.busyAt = now;
    const own = limitsOf(r, routineLimits(getSettings(this.#db)));
    if (
      run.limitedAt === null &&
      (workMs >= own.maxWorkMinutes * MINUTE || spent >= own.maxSpendUsd)
    ) {
      const byTime = workMs >= own.maxWorkMinutes * MINUTE;
      const why = byTime
        ? `reached its time limit of ${own.maxWorkMinutes} min of work (Settings, Scheduling: Longest routine run, or the routine’s own)`
        : `reached its spend limit of ${money(own.maxSpendUsd)} at list price (Settings, Scheduling: Spend per routine run, or the routine’s own)`;
      Object.assign(patch, { limitedAt: now, why, busyAt: null });
      updateRoutineRun(this.#db, run.id, patch);
      // Interrupted (Escape), then told to write down where it is and stop.
      await this.#daemon.send(row.id, '\x1b').catch(() => undefined);
      await this.#daemon.prompt(row.id, LIMIT_TEXT).catch((error: unknown) => console.error(error));
      if (notifyOf(r) !== 'never') {
        this.#raise(
          'routine-failed',
          `${r.name} ${byTime ? 'reached its time limit' : 'reached its spend limit'}`,
          `Its run of ${this.#clock(run.dueAt)} ${why}. It was told to write down where it is and stop, and sleeps once that turn ends.`,
          `routine-limit:${run.id}`,
          { sessionId: sid, routineId: r.id },
        );
      }
      return true;
    }
    const rec = liveRecordOf(row, this.#live());
    // Through the Agent SDK a turn runs from the prompt on, and the daemon says so at once: idle a
    // minute later, it ended between two ticks, whatever a live file says of it.
    const changedSince = !hasTerminal(row) || (rec?.statusAt ?? 0) > turnFrom;
    const idle = status === 'idle';
    const ended = idle && (busyAt !== null || (changedSince && now - turnFrom >= QUIET_TURN_MS));
    if (ended) {
      if (run.limitedAt !== null) {
        try {
          await this.#daemon.stop(row.id);
          markSlept(this.#db, row.id, 'idle', now);
        } catch (error) {
          console.error(error);
        }
        this.#end(r, run, 'limit', run.why, patch);
      } else {
        this.#turnEnded(r, run, sid, view.cwd, patch);
      }
      return true;
    }
    if (idle && busyAt === null && now - turnFrom >= NO_TURN_MS) {
      this.#end(
        r,
        run,
        'failed',
        'it never started working (its prompt may wait in its box)',
        patch,
      );
      return true;
    }
    updateRoutineRun(this.#db, run.id, patch);
    return patch.outcome !== undefined || patch.sessionId !== undefined;
  }

  // ---------------------------------------------------------------- a run's end

  /**
   * Its session's turn ended: as the session said it did (`vitrine routine result`), failed when an
   * API error ended it, else done.
   */
  #turnEnded(
    r: RoutineRow,
    run: RoutineRunRow,
    sid: string | null,
    cwd: string,
    patch: Partial<RoutineRunRow>,
  ): void {
    const { said } = runData(getRoutineRun(this.#db, run.id) ?? run);
    if (said?.result === 'failed') {
      const words = `its session said it failed${said.why ? `: ${said.why}` : ''}`;
      this.#fail(r, run, { step: 'said', words }, patch);
      return;
    }
    if (said?.result === 'nothing') {
      this.#end(r, run, 'nothing', said.why ?? run.why, patch);
      return;
    }
    const failed = said ? null : this.#failedTurn(run, sid, cwd);
    if (failed) this.#fail(r, run, failed, patch);
    else this.#end(r, run, 'done', said?.why ?? run.why, patch);
  }

  #failedTurn(run: RoutineRunRow, sid: string | null, cwd: string): FailureFacts | null {
    try {
      const path = sid ? this.#transcript(sid, cwd) : null;
      if (!path) return null;
      const since = run.startedAt ?? 0;
      const row = run.hostedId ? getHosted(this.#db, run.hostedId) : null;
      const gaps = asleepSince(this.#db, since - AFTER_GAP_MS);
      return failedTurn(transcriptEnd(path), since, gaps, row !== null && !hasTerminal(row));
    } catch (error) {
      console.error(error);
      return null;
    }
  }

  /**
   * A run that failed, and what follows (src/core/routine-failure.ts): once more after a wait, a
   * pause at once, a count toward the three, or nothing more.
   */
  #fail(
    r: RoutineRow,
    run: RoutineRunRow,
    failure: FailureFacts,
    patch: Partial<RoutineRunRow> = {},
  ): void {
    const now = this.#now();
    const { until } = endOf(r);
    const next = nextTime(r, now);
    noteRunData(this.#db, run.id, {
      failure: { step: failure.step, cause: causeOf(failure), kind: failureKind(failure) },
    });
    const then = afterFailure({
      failure,
      trigger: run.trigger === 'now' || run.trigger === 'retry' ? run.trigger : 'schedule',
      attempt: run.attempt,
      passedOver: passedOver(this.#db, run),
      now,
      before: next ?? (until === null ? null : until + 1),
      goesOn: this.#goesOn(run, failure),
    });
    if (then.do === 'retry') {
      scheduleRetry(this.#db, r, then.at, run.attempt + 1, now);
      this.#end(
        r,
        run,
        'failed',
        `${failure.words}; tried again at ${this.#clock(then.at)}`,
        patch,
        then.tell ? 'told' : 'quiet',
      );
    } else this.#end(r, run, 'failed', failure.words, patch, NEXT[then.do]);
  }

  /**
   * Whether its session itself goes on after the plan limit that stopped it (limit-carry-on.ts): a
   * second run would do the same work beside it.
   */
  #goesOn(run: RoutineRunRow, failure: FailureFacts): boolean {
    if (failure.step !== 'session' || !run.hostedId || causeOf(failure) !== 'limit') return false;
    return carriesOn(
      limitSwitches(this.#db)[run.hostedId] ?? null,
      getSettings(this.#db).limitCarryOn === true,
    );
  }

  /**
   * What a run's session said last, as it is kept; null when it said nothing since the run began
   * (a continued session's older reply is not this run's) or its transcript cannot be read.
   */
  #said(run: RoutineRunRow): string | null {
    if (!run.hostedId || run.startedAt === null) return null;
    try {
      const reply = hostedReplies(this.#db, run.hostedId, 1).replies[0];
      return reply && reply.at !== null && reply.at >= run.startedAt ? replyKept(reply.text) : null;
    } catch (error) {
      console.error(error);
      return null;
    }
  }

  /**
   * Ends a run: its outcome, why, spend, and what its session said. A done one clears the routine's
   * failures; a failed or limited one counts, and three in a row pause it, unless `next` says that
   * something else follows.
   */
  #end(
    r: RoutineRow,
    run: RoutineRunRow,
    outcome: 'done' | 'failed' | 'limit' | 'skipped' | 'nothing',
    why: string | null,
    patch: Partial<RoutineRunRow> = {},
    next: Next = 'count',
  ): void {
    const now = this.#now();
    const sid = patch.sessionId ?? run.sessionId;
    const base = patch.spendBase ?? run.spendBase;
    const spendEnd = sid && base !== null ? this.#spendSafe(sid) : null;
    const kept = getRoutineRun(this.#db, run.id) ?? run;
    const said =
      r.action === 'start' && (outcome !== 'failed' || runData(kept).said)
        ? this.#said(kept)
        : null;
    updateRoutineRun(this.#db, run.id, {
      ...patch,
      ...(said !== null ? { output: said } : {}),
      outcome,
      why,
      endedAt: now,
      spendEnd,
    });
    const ended = getRoutineRun(this.#db, run.id) ?? run;
    // A run that counted for nothing gives back the time a routine with a last run held back.
    if (ended.startedAt === null) {
      const still = getRoutine(this.#db, r.id);
      if (still) scheduleNext(this.#db, still, now, now);
    }
    if (outcome === 'skipped') return;
    if (outcome === 'nothing' && !ended.hostedId) {
      // The check works again: failures that were its own are over, a session's are not.
      if (lastFailedAtCheck(runsOf(this.#db, r.id, 20))) this.#clearFailures(r.id);
      return;
    }
    this.#ended.add(r.id);
    const minutes = Math.max(
      1,
      Math.round((ended.workMs || now - (ended.startedAt ?? now)) / MINUTE),
    );
    const spend = runSpend(ended, null);
    const cost = spend !== null && r.action === 'start' ? `, ${money(spend)}` : '';
    if (outcome === 'nothing') {
      this.#clearFailures(r.id);
      if (notifyOf(r) === 'always')
        this.#raise(
          'routine-finished',
          `${r.name} had nothing to do, ${minutes} min${cost}`,
          why ?? `Its run of ${this.#clock(ended.dueAt)} ended.`,
          `routine-finished:${run.id}`,
          { sessionId: sid, routineId: r.id },
        );
      return;
    }
    if (outcome === 'done') {
      this.#clearFailures(r.id);
      if (toldWhenDone(r, ended)) {
        const tail = ended.output ? `\n\n${ended.output.split('\n').slice(-5).join('\n')}` : '';
        this.#raise(
          'routine-finished',
          `${r.name} finished, ${minutes} min${cost}`,
          said !== null
            ? replyNotice(said)
            : `Its run of ${this.#clock(ended.dueAt)} ended${ended.exitCode !== null ? ` with exit code ${ended.exitCode}` : ''}.${tail}`,
          `routine-finished:${run.id}`,
          { sessionId: sid, routineId: r.id },
        );
      }
      return;
    }
    if (next === 'pause') {
      this.#pause(r, 'blocked', `${why ?? 'It failed'}. That does not pass by itself, so`, now);
      return;
    }
    if (next !== 'count') {
      if (next !== 'quiet' && notifyOf(r) !== 'never')
        this.#raise(
          'routine-failed',
          `${r.name} ${next === 'told' ? 'could not start' : 'failed'}`,
          why ?? '',
          `routine-failed:${run.id}`,
          { sessionId: sid, routineId: r.id },
        );
      return;
    }
    const failures = (getRoutine(this.#db, r.id)?.failures ?? r.failures) + 1;
    this.#db.update(t.routines).set({ failures }).where(eq(t.routines.id, r.id)).run();
    if (notifyOf(r) !== 'never' && !(outcome === 'limit' && ended.limitedAt !== null)) {
      const tail = ended.output ? `\n\n${ended.output.split('\n').slice(-10).join('\n')}` : '';
      this.#raise(
        'routine-failed',
        `${r.name} ${outcome === 'limit' ? 'was stopped' : 'failed'}`,
        `Its run of ${this.#clock(ended.dueAt)}: ${why ?? outcome}.${tail}`,
        `routine-failed:${run.id}`,
        { sessionId: sid, routineId: r.id },
      );
    }
    if (failures >= FAILURES_TO_PAUSE)
      this.#pause(
        r,
        'failures',
        `Its last ${failures} runs failed or reached a limit, the last one: ${why ?? outcome}.`,
        now,
      );
  }

  #clearFailures(id: string): void {
    this.#db.update(t.routines).set({ failures: 0 }).where(eq(t.routines.id, id)).run();
  }

  /** The routine pauses itself, and says so; one the owner paused or changed meanwhile is left. */
  #pause(r: RoutineRow, why: 'failures' | 'blocked', because: string, now: number): void {
    const paused = pauseRoutine(this.#db, r.id, why, now);
    if ('error' in paused) return;
    this.#raise(
      'routine-paused',
      `${r.name} paused itself`,
      `${because.charAt(0).toUpperCase()}${because.slice(1)} ${why === 'blocked' ? 'nothing' : 'Nothing'} runs until you resume it on its page.`,
      `routine-paused:${r.id}:${now}`,
      { routineId: r.id },
    );
  }

  // ---------------------------------------------------------------- the owner's Run now

  /** The owner's Run now: started at once, within the day's caps (the switch does not apply). */
  async runNow(
    id: string,
  ): Promise<{ refused: string; status: 404 | 409 } | { run: RoutineRunRow }> {
    const r = getRoutine(this.#db, id);
    if (!r || r.state === 'deleted' || r.state === 'dismissed')
      return { refused: 'No such routine.', status: 404 };
    if (r.state === 'proposed') return { refused: 'Accept the proposal first.', status: 409 };
    if (openRoutineRuns(this.#db, r.id).length > 0)
      return {
        refused: 'Its previous run still works: wait for it to end, or stop its session.',
        status: 409,
      };
    let byId = new Map<string, HostedSession>();
    if (r.action === 'start') {
      try {
        byId = new Map(withLifecycle(this.#db, await this.#daemon.list()).map((v) => [v.id, v]));
      } catch (error) {
        if (error instanceof DaemonUnavailable)
          return { refused: 'The session daemon is not running.', status: 409 };
        throw error;
      }
    }
    const now = this.#now();
    const refused = this.#refusal(r, false, byId, now);
    if (refused) return { refused: refused.words, status: 409 };
    const run = addRoutineRun(this.#db, {
      routineId: r.id,
      trigger: 'now',
      dueAt: now,
      startedAt: now,
      countedAt: now,
      outcome: 'running',
    });
    const work = this.#begin(r, run, byId);
    // A check may take its minutes: the page follows the run from its list.
    if (r.action === 'start' && !checkOf(r)) await work;
    return { run: getRoutineRun(this.#db, run.id) ?? run };
  }

  // ---------------------------------------------------------------- telling the owner

  #clock(at: number): string {
    return clockText(at, timePrefs(getSettings(this.#db)));
  }

  /** Where a notice leads: the run's session, else the setting that refused it, else the routine. */
  #raise(
    kind: string,
    title: string,
    body: string,
    key: string,
    to: {
      sessionId?: string | null;
      setting?: keyof AppSettings | null;
      routineId?: string;
    },
  ): void {
    try {
      const about: AboutRef | null =
        to.sessionId && getSession(this.#db, to.sessionId)
          ? { type: 'session', id: to.sessionId }
          : to.setting
            ? { type: 'setting', id: to.setting }
            : to.routineId
              ? { type: 'routine', id: to.routineId }
              : null;
      raiseNotification(this.#db, { kind, title, body, key, about });
    } catch (error) {
      console.error(error);
    }
  }
}
