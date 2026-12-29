// The routines' runner (docs/scheduling.md, "Routines"), driven by the scheduler's tick: it takes a
// routine's entries as they come due and starts the run, and follows each run under way to its end.
//
// - A session routine (action start) starts a hosted session with its prompt through the daemon's
//   `create`, as New session does (fresh), or prompts the routine's one hosted session again
//   (continued). Its run ends when the turn ends (idle after working); a question or a permission
//   prompt makes it wait on the owner, which stops its time and, after an hour, tells the Inbox;
//   past its time or spend it is interrupted, told to write down where it is and stop, and put to
//   sleep once that turn ends. Its last reply is kept on the run, and is what the Inbox is told.
//   One that could not start is tried again after 5 and 30 minutes.
// - A script routine (action run) runs its command line in its folder through runCommand: /bin/sh
//   with no profile, a clean environment, a deadline that stops it and its process group; its exit
//   code and its output's last lines (redacted) stay on the run. No agent, no spend.
// - Every start meets the caps first (startRefusal): the switch (scheduled times only), its own runs
//   a day, all routines' runs a day, the day's scheduled spend shared with wake-ups, and the
//   scheduled sessions running at once (a time waits its turn; Run now is refused). Three failed or
//   limited runs in a row pause the routine and tell the Inbox.
//
// The clock, the daemon, the spend and the command runner are injected: the tests move the clock
// and use a fake daemon, never waiting.

import { and, asc, eq, lte } from 'drizzle-orm';
import type { Db } from '../core/db.ts';
import { getHosted, hasTerminal, liveRecordOf } from '../core/hosted.ts';
import { type AboutRef, raiseNotification } from '../core/inbox.ts';
import { markSlept } from '../core/lifecycle.ts';
import { heldWhy } from '../core/plan-share.ts';
import { timePrefs } from '../core/reminders.ts';
import { hostedReplies } from '../core/replies.ts';
import {
  addRoutineRun,
  dayStart,
  entryPayload,
  FAILURES_TO_PAUSE,
  fillPrompt,
  getRoutine,
  getRoutineRun,
  LIMIT_TEXT,
  limitsOf,
  markKept,
  nextTimes,
  notifyOf,
  openRoutineRuns,
  outputTail,
  ownStart,
  pauseRoutine,
  RETRY_AFTER_MS,
  type RoutineRow,
  type RoutineRunRow,
  replyKept,
  replyNotice,
  routineLimits,
  routineSessionPrompt,
  runSpend,
  runsOf,
  runsStartedSince,
  runTitle,
  type StartRefusal,
  scheduleNext,
  scheduleRetry,
  scriptArgv,
  scriptEnv,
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
import { mayStartByItself, type PlanAsk } from '../core/start-gate.ts';
import { tellHeld } from '../core/start-held.ts';
import { getSession } from '../core/store.ts';
import { withLifecycle } from '../daemon/archive.ts';
import { DaemonUnavailable } from '../daemon/client.ts';
import { defaultsRefusal, startOptionsRefusal } from '../daemon/protocol.ts';
import { isDefaultStart, startDefaults } from '../shared/start-options.ts';
import { clockText } from '../shared/time-format.ts';
import type { AppSettings, HostedSession, PlanHeld } from '../shared/types.ts';
import { resetClock } from './limits.ts';
import { storedPlan } from './plan-gate.ts';
import { tidyRuns } from './routine-tidy.ts';
import type { SchedulerDaemon } from './scheduler.ts';
import { startKind } from './start-kind.ts';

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
  /** Runs a command (runCommand; tests may wrap it). */
  run?: typeof runCommand;
  /** The environment a command run's clean one is taken from (the server's). */
  env?: Record<string, string | undefined>;
  /** How long a minute of a script's deadline is (tests shorten it). */
  minuteMs?: number;
  /** After the deadline's SIGTERM, how long before SIGKILL. */
  graceMs?: number;
  /** The rest of scheduled work: woken sessions working now, and their spend today. */
  others?: {
    working: (byId: Map<string, HostedSession>) => number;
    daySpent: (now: number) => number;
  };
}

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
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const money = (usd: number) => `$${usd.toFixed(2)}`;

export class RoutineRunner {
  readonly #db: Db;
  readonly #daemon: SchedulerDaemon;
  readonly #now: () => number;
  readonly #spend: (sessionId: string) => number;
  readonly #live: typeof readLive;
  readonly #plan: PlanAsk;
  readonly #run: typeof runCommand;
  readonly #env: Record<string, string | undefined>;
  readonly #minuteMs: number;
  readonly #graceMs: number;
  readonly #others: NonNullable<RoutineRunnerOptions['others']>;
  readonly #inflight = new Map<string, Promise<void>>();
  /** Routines a run of ended since the last look at their older ones (tidyRuns). */
  readonly #ended = new Set<string>();

  constructor(o: RoutineRunnerOptions) {
    this.#db = o.db;
    this.#daemon = o.daemon;
    this.#now = o.now;
    this.#spend = o.spend;
    this.#live = o.live ?? readLive;
    this.#plan = o.plan ?? storedPlan(o.db);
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
   * One tick: the runs under way, then the times that came due, then the old runs of the routines
   * one of which ended. Returns whether anything changed.
   */
  async tick(now: number, settled: boolean): Promise<boolean> {
    const due = this.#dueEntries(now);
    // A start or a command under way is followed by its own promise. It may end while the list is
    // awaited, which knows nothing of its session yet: that run is the next tick's.
    const open = openRoutineRuns(this.#db).filter((run) => !this.#inflight.has(run.id));
    if (due.length === 0 && open.length === 0 && this.#ended.size === 0) return false;
    let views: HostedSession[] | null = null;
    try {
      views = withLifecycle(this.#db, await this.#daemon.list());
    } catch (error) {
      if (!(error instanceof DaemonUnavailable)) throw error;
    }
    const byId = new Map((views ?? []).map((v) => [v.id, v]));
    let changed = false;
    for (const run of open)
      changed = (await this.#watch(run, byId, views !== null, settled, now)) || changed;
    changed = (await this.#due(due, byId, views !== null, settled, now)) || changed;
    if (views !== null) changed = (await this.#tidy(byId, now)) || changed;
    return changed;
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
      // this machine's load held did when the clock stopped meanwhile.
      const kept = p.kept === true;
      const waited = kept || (entry.why === 'load' && !gapSince(this.#db, dueAt));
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
          : mayStartByItself(r.action === 'run' ? 'script' : 'routine', now, this.#plan);
      if (gate) {
        if (entry.why !== gate.why) {
          noteWhy(this.#db, entry.id, gate.why, now);
          changed = true;
        }
        if (gate.why === 'load') tellHeld(this.#db, gate, `the routine ${r.name}`);
        else if (!kept) this.#keepBack(entry, r, gate.plan, now);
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
      next();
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
      r.action === 'run' ? this.#script(r, run) : this.#session(r, run, byId),
    );
  }

  // ---------------------------------------------------------------- starting a session run

  async #session(
    r: RoutineRow,
    run: RoutineRunRow,
    byId: Map<string, HostedSession>,
  ): Promise<void> {
    const prefs = timePrefs(getSettings(this.#db));
    const last =
      runsOf(this.#db, r.id, 20).find((x) => x.id !== run.id && x.startedAt !== null) ?? null;
    const text = routineSessionPrompt(
      fillPrompt(r.prompt ?? '', this.#now(), last, prefs),
      notifyOf(r),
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
        title: runTitle(r, run.dueAt, prefs),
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
      const fresh = getRoutineRun(this.#db, run.id) ?? run;
      const attempt = fresh.attempt;
      const wait = RETRY_AFTER_MS[attempt - 1];
      if (wait !== undefined && fresh.trigger !== 'now') {
        const at = this.#now() + wait;
        scheduleRetry(this.#db, r, at, attempt + 1, this.#now());
        this.#end(
          r,
          fresh,
          'failed',
          `could not start: ${message(error).slice(0, 200)}; tried again at ${this.#clock(at)}`,
          {},
          false,
        );
      } else {
        this.#end(r, fresh, 'failed', `could not start: ${message(error).slice(0, 200)}`);
      }
    }
  }

  // ---------------------------------------------------------------- a script run

  async #script(r: RoutineRow, run: RoutineRunRow): Promise<void> {
    const own = limitsOf(r, routineLimits(getSettings(this.#db)));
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
    if (ran.failed) this.#end(r, fresh, 'failed', `could not start: ${ran.failed}`, done);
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
      this.#end(
        r,
        fresh,
        'failed',
        ran.code !== null ? `exited with ${ran.code}` : `ended by ${ran.signal ?? 'a signal'}`,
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
      else if (run.busyAt !== null) this.#end(r, run, 'done', null, patch);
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
        this.#end(r, run, 'done', run.why, patch);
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
   * Ends a run: its outcome, why, spend, and what its session said; a done one clears the
   * routine's failures, a failed or limited one counts (unless `count` is false: a retry follows),
   * and three in a row pause it.
   */
  #end(
    r: RoutineRow,
    run: RoutineRunRow,
    outcome: 'done' | 'failed' | 'limit' | 'skipped',
    why: string | null,
    patch: Partial<RoutineRunRow> = {},
    count = true,
  ): void {
    const now = this.#now();
    const sid = patch.sessionId ?? run.sessionId;
    const base = patch.spendBase ?? run.spendBase;
    const spendEnd = sid && base !== null ? this.#spendSafe(sid) : null;
    const said =
      r.action === 'start' && (outcome === 'done' || outcome === 'limit') ? this.#said(run) : null;
    updateRoutineRun(this.#db, run.id, {
      ...patch,
      ...(said !== null ? { output: said } : {}),
      outcome,
      why,
      endedAt: now,
      spendEnd,
    });
    const ended = getRoutineRun(this.#db, run.id) ?? run;
    if (outcome === 'skipped') return;
    this.#ended.add(r.id);
    const minutes = Math.max(
      1,
      Math.round((ended.workMs || now - (ended.startedAt ?? now)) / MINUTE),
    );
    const spend = runSpend(ended, null);
    const cost = spend !== null && r.action === 'start' ? `, ${money(spend)}` : '';
    if (outcome === 'done') {
      this.#db.update(t.routines).set({ failures: 0 }).where(eq(t.routines.id, r.id)).run();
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
    if (!count) {
      if (notifyOf(r) !== 'never')
        this.#raise(
          'routine-failed',
          `${r.name} could not start`,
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
    if (failures >= FAILURES_TO_PAUSE) {
      const paused = pauseRoutine(this.#db, r.id, 'failures', now);
      if ('routine' in paused) {
        this.#raise(
          'routine-paused',
          `${r.name} paused itself`,
          `Its last ${failures} runs failed or reached a limit, the last one: ${why ?? outcome}. Nothing runs until you resume it on its page.`,
          `routine-paused:${r.id}:${now}`,
          { routineId: r.id },
        );
      }
    }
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
    if (r.action === 'start') await work;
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
