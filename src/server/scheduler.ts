// The scheduler's clock in the web server (docs/scheduling.md). Every 15 seconds and once at start
// it reads what came due and acts on it through the session daemon's existing calls (list, read,
// prompt, stop, create): no daemon change. It sets no long timers, which would not run while the
// Mac sleeps; two ticks more than two minutes apart record a gap (the Mac asleep, or this server
// down), and nothing is delivered until the clock has run steadily for one more tick.
//
// Besides delivering, each tick:
//   - puts to sleep a session that asked for a wake-up past its cache's life, once the turn that
//     asked has ended (and the compaction it asked for, if any): `putToSleep`, as the idle rule;
//   - ends a delivered wake-up's run when the owner touches the session (a prompt of theirs,
//     opening it, typing in it), which also starts the chain of wake-ups over;
//   - follows each open run's spend at list price: 80% of the per-wake cap is noted for the hooks
//     to tell the session, the whole of it ends the run, tells the Inbox and puts the session to
//     sleep once its turn ends.
//
// A session a plan limit stopped gets its wake-up here first (src/server/limit-carry-on.ts); and
// nothing starts by itself while the plan's share is kept for the owner: every due entry asks the
// gate (src/core/start-gate.ts), waits while it says why, and is told once.
//
// A wake-up asked for with `--as branch` types nothing into its session: at the time the session's
// conversation is copied into a branch (branchSession), which starts with the note.
//
// The decisions are plain functions (src/core/schedule.ts); the clock, the daemon and the spend are
// injected, so the tests drive ticks with a moved clock and a fake daemon, never by waiting.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { runWord } from '../core/after-sleep-store.ts';
import { DEFAULT_LIFETIME, transcriptCache } from '../core/cache.ts';
import { readContext } from '../core/compact.ts';
import { getRequest } from '../core/compact-store.ts';
import type { Db } from '../core/db.ts';
import { freshLines } from '../core/fresh.ts';
import {
  getHosted,
  type HostedRow,
  hasTerminal,
  listHosted,
  liveRecordOf,
  toHosted,
  withSdkStatus,
} from '../core/hosted.ts';
import { withBoardFacts } from '../core/hosted-rows.ts';
import { raiseNotification } from '../core/inbox.ts';
import { locateTranscript } from '../core/indexer.ts';
import { markSlept } from '../core/lifecycle.ts';
import { heldWakes } from '../core/long/keep-store.ts';
import { underWay } from '../core/moves.ts';
import { homeDir } from '../core/paths.ts';
import { heldWhy } from '../core/plan-share.ts';
import { fireReminders, type Raised, timePrefs } from '../core/reminders.ts';
import {
  clock,
  clockGap,
  coldCost,
  decide,
  MINUTE,
  type ScheduleState,
  type ScheduleWhy,
  type WakePayload,
  WHY_SETTING,
  wakeHeldWords,
  wakeLimits,
  wakeMarker,
} from '../core/schedule.ts';
import {
  addGap,
  BRANCHED,
  cancelEntry,
  deliver,
  endRuns,
  gapAround,
  getSchedule,
  moveEntry,
  noteWhy,
  openRuns,
  openWakes,
  ownerTouch,
  type RunRow,
  runsSince,
  type ScheduleRow,
  setPayload,
  updateRun,
  wakePayload,
} from '../core/schedule-store.ts';
import * as t from '../core/schema.ts';
import { recordSend } from '../core/session-sends.ts';
import { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { readSessionSpend } from '../core/spend.ts';
import { mayStartByItself, type PlanAsk } from '../core/start-gate.ts';
import { tellHeld } from '../core/start-held.ts';
import { ensureSession, getSession } from '../core/store.ts';
import { startedByTeam } from '../core/team-money.ts';
import { joinStarter, teamHolds, teamRules } from '../core/teams.ts';
import { keepStartTicket } from '../core/tickets/start-ticket.ts';
import { timed } from '../core/timed.ts';
import { copiedSpendUsd, freshSpend } from '../core/usage-tail.ts';
import { openWait, resultWords, waitWords, wakeWords } from '../core/wake-when.ts';
import { withLifecycle } from '../daemon/archive.ts';
import { call, DaemonUnavailable, hello } from '../daemon/client.ts';
import {
  type CreateParams,
  defaultsRefusal,
  type Hello,
  type ReadResult,
} from '../daemon/protocol.ts';
import { type CacheVerdict, coldSend } from '../shared/cold-send.ts';
import { startDefaults } from '../shared/start-options.ts';
import { clockText } from '../shared/time-format.ts';
import type { HostedBranchResponse, HostedSession, PlanHeld } from '../shared/types.ts';
import type { AfterSleep } from './after-sleep.ts';
import type { MacSlept } from './awake/slept.ts';
import { type BranchAsked, branchSession } from './branch.ts';
import type { DaemonRestart } from './daemon-restart.ts';
import type { LimitCarryOn } from './limit-carry-on.ts';
import { resetClock } from './limits.ts';
import type { LongKeeper } from './long/keeper.ts';
import { storedPlan } from './plan-gate.ts';
import { RoutineRunner, type RoutineRunnerOptions } from './routine-runner.ts';
import type { SelfControl } from './self-control.ts';
import { startKind } from './start-kind.ts';
import type { TeamPost } from './team-post.ts';
import { WakeWaits, type WakeWaitsOptions } from './wake-waits.ts';

/** What the scheduler asks of the session daemon: calls every daemon has. */
export interface SchedulerDaemon {
  list(): Promise<HostedSession[]>;
  prompt(id: string, text: string): Promise<HostedSession>;
  stop(id: string): Promise<unknown>;
  read(id: string): Promise<Pick<ReadResult, 'draft'>>;
  create(params: CreateParams): Promise<HostedSession>;
  /** Raw keys into a running session: Enter, when a note stayed unsent in its box. */
  send(id: string, data: string): Promise<unknown>;
  /** What the daemon does beyond protocol 1; null or absent: unknown. */
  hello?(): Promise<Pick<Hello, 'features'> | null>;
}

export function daemonCalls(socket?: string): SchedulerDaemon {
  const opts = socket ? { socket } : {};
  return {
    list: async () => (await call('list', {}, { ...opts, timeoutMs: 10_000 })).map(withSdkStatus),
    // A sleeping session wakes first, in its turn in the wake queue.
    prompt: (id, text) => call('prompt', { id, text }, { ...opts, timeoutMs: 300_000 }),
    stop: (id) => call('stop', { id }, opts),
    read: (id) => call('read', { id, lines: 1 }, opts),
    create: (params) => call('create', params, { ...opts, timeoutMs: 120_000 }),
    send: (id, data) => call('send', { id, data }, opts),
    hello: () => hello(socket),
  };
}

export interface SchedulerOptions {
  db: Db;
  /** Tells the pages something changed (the hub). */
  notify: (sessions?: readonly string[]) => void;
  daemon?: SchedulerDaemon;
  /** The clock; tests move it. Default: Date.now plus the test clock's offset (VITRINE_TEST_CLOCK). */
  now?: () => number;
  /** A Claude session's spend so far at list price; default from the usage history and the transcript's unread end. */
  spend?: (sessionId: string) => number;
  /** Claude Code's live session files. */
  live?: typeof readLive;
  /** Where the last tick is kept between runs of the server. */
  stateFile?: string;
  /** VITRINE_SCHEDULER_TICK_MS, else 15 s. */
  tickMs?: number;
  /** How long to look again whether a typed note was submitted (1 s; tests shorten it). */
  settleMs?: number;
  /**
   * Has the indexer read a session's transcript now (Indexer.request): it reads on its own only
   * while a page listens, and a woken session's spend and context must be known at night too.
   */
  index?: (sessionId: string, cwd: string | null) => void;
  /** Copies a session into a branch and starts it (branchSession); tests hand their own daemon's. */
  branch?: (asked: BranchAsked) => Promise<HostedBranchResponse>;
  /** Looks once at what a wake-up waits for (lookAt); tests hand their own. */
  look?: WakeWaitsOptions['look'];
  /** Whether a page shows a Claude session now (on-screen.ts); default: none does. */
  onScreen?: (sessionId: string, now: number) => boolean;
  /** How routines run their commands (tests shorten the deadline's minute). */
  routines?: Pick<RoutineRunnerOptions, 'run' | 'env' | 'minuteMs' | 'graceMs'>;
  /** Carrying on a session the Mac's sleep stopped mid-response (src/server/after-sleep.ts). */
  afterSleep?: Pick<AfterSleep, 'tick'>;
  /** Carrying on a session a plan limit stopped (src/server/limit-carry-on.ts). */
  limitCarryOn?: Pick<LimitCarryOn, 'tick'>;
  /** What the plan's limits say to the gate; default from those the store keeps. */
  plan?: PlanAsk;
  /** Long-living sessions going on by themselves (src/server/long/keeper.ts). */
  longKeeper?: Pick<LongKeeper, 'tick'>;
  /** The messages of teams, and what their sessions spend by themselves (src/server/team-post.ts). */
  teamPost?: Pick<TeamPost, 'tick'>;
  /** Sessions that asked to sleep or be archived once their turn ends (src/server/self-control.ts). */
  selfControl?: Pick<SelfControl, 'tick'>;
  /** The restart of the session daemon that waits for a quiet moment (src/server/daemon-restart.ts). */
  daemonRestart?: Pick<DaemonRestart, 'tick'>;
  /**
   * The master's check-ins on the same clock (Master.checkInTick): true when one was decided.
   * Called on every tick with whether it is settled; it starts a turn and never waits for it.
   */
  checkIns?: (now: number, settled: boolean) => Promise<boolean>;
  /**
   * Also on every tick, first, never waited for: Keep this Mac awake evaluates again
   * (src/server/awake/keeper.ts).
   */
  everyTick?: () => void;
  /** Says once when this Mac slept while sessions were working (src/server/awake/slept.ts). */
  slept?: Pick<MacSlept, 'tick'>;
}

/** How long a session must have been idle before it is put to sleep for its wake-up. */
const SETTLE_MS = 10_000;

/**
 * The test clock: a file holding milliseconds to add to the real time, read at each tick, so an
 * end-to-end test moves the server's clock without waiting. Unset in every real install.
 */
export function testClock(): () => number {
  const file = process.env.VITRINE_TEST_CLOCK;
  if (!file) return Date.now;
  return () => {
    let skew = 0;
    try {
      skew = Number(readFileSync(file, 'utf8').trim()) || 0;
    } catch {
      skew = 0;
    }
    return Date.now() + skew;
  };
}

/** A Claude session's spend at list price: the history plus the transcript's unread end. */
export function sessionSpendUsd(db: Db, sessionId: string, now = Date.now()): number {
  return readSessionSpend(db, sessionId, freshSpend(db, [sessionId], now)).total.cost;
}

/**
 * The session's context and cache from its transcript's own end when the board has not read it
 * (the indexer reads while a page listens): what the wake will read again is known either way.
 */
function withTranscript(view: HostedSession): HostedSession {
  if ((view.context && view.cache) || !view.claudeSessionId) return view;
  const path = locateTranscript(view.claudeSessionId, view.cwd);
  const found = view.context ? null : readContext(path);
  return {
    ...view,
    context: view.context ?? (found ? { tokens: found.tokens, window: null, at: null } : null),
    cache: view.cache ?? transcriptCache(path),
  };
}

/**
 * The cache a wake-up reads then. A session that sleeps counts as cold (coldSend); a branch reads
 * its original's living cache whether that one sleeps or not, so there only the clock counts.
 */
const cacheAt = (view: HostedSession, now: number, branch: boolean): CacheVerdict =>
  coldSend(branch ? { ...view, state: null } : view, now).cache;

const startOfDay = (now: number) => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
export interface TickReport {
  gap: boolean;
  fired: string[];
  held: string[];
  queued: string[];
  slept: string[];
}

export class Scheduler {
  readonly #db: Db;
  readonly #notify: SchedulerOptions['notify'];
  readonly #daemon: SchedulerDaemon;
  readonly #now: () => number;
  readonly #spend: (sessionId: string) => number;
  readonly #live: typeof readLive;
  readonly #onScreen: (sessionId: string, now: number) => boolean;
  readonly #stateFile: string;
  readonly #tickMs: number;
  readonly #startedAt: number;
  readonly #index: (sessionId: string, cwd: string | null) => void;
  readonly #settleMs: number;
  readonly #branch: (asked: BranchAsked) => Promise<HostedBranchResponse>;
  #timer: ReturnType<typeof setInterval> | null = null;
  #ticking = false;
  #inflight = new Map<string, Promise<void>>();
  readonly #routines: RoutineRunner;
  readonly #waits: WakeWaits;
  readonly #afterSleep: SchedulerOptions['afterSleep'];
  readonly #longKeeper: SchedulerOptions['longKeeper'];
  readonly #selfControl: SchedulerOptions['selfControl'];
  readonly #teamPost: SchedulerOptions['teamPost'];
  readonly #limitCarryOn: SchedulerOptions['limitCarryOn'];
  readonly #daemonRestart: SchedulerOptions['daemonRestart'];
  readonly #plan: PlanAsk;
  readonly #everyTick: () => void;
  readonly #slept: SchedulerOptions['slept'];
  readonly #checkIns: SchedulerOptions['checkIns'];

  constructor(options: SchedulerOptions) {
    this.#afterSleep = options.afterSleep;
    this.#longKeeper = options.longKeeper;
    this.#selfControl = options.selfControl;
    this.#teamPost = options.teamPost;
    this.#limitCarryOn = options.limitCarryOn;
    this.#daemonRestart = options.daemonRestart;
    this.#plan = options.plan ?? storedPlan(options.db);
    this.#everyTick = options.everyTick ?? (() => {});
    this.#slept = options.slept;
    this.#db = options.db;
    this.#notify = options.notify;
    this.#daemon = options.daemon ?? daemonCalls();
    this.#now = options.now ?? testClock();
    this.#spend = options.spend ?? ((sid) => sessionSpendUsd(options.db, sid, this.#now()));
    this.#live = options.live ?? readLive;
    this.#onScreen = options.onScreen ?? (() => false);
    this.#stateFile = options.stateFile ?? join(homeDir(), 'scheduler.json');
    this.#tickMs = options.tickMs ?? (Number(process.env.VITRINE_SCHEDULER_TICK_MS) || 15_000);
    this.#startedAt = this.#now();
    this.#index = options.index ?? (() => {});
    this.#settleMs = options.settleMs ?? 1000;
    this.#branch = options.branch ?? ((asked) => branchSession({ db: options.db }, asked));
    this.#checkIns = options.checkIns;
    this.#waits = new WakeWaits({
      db: this.#db,
      now: this.#now,
      live: this.#live,
      notify: () => this.#notify(),
      nothing: (entry, wait) => {
        const row = entry.targetId ? getHosted(this.#db, entry.targetId) : null;
        this.#raise({
          kind: 'wake-nothing',
          title: `Waited for nothing: ${row?.title ?? 'a session'}`,
          body: `It waited for ${waitWords(wait.on)}. ${resultWords(wait, (at) => this.#clockText(at))}\n\nIt is woken with its note all the same: ${entry.note ?? ''}`,
          sessionId: entry.sessionId,
          key: `wake-nothing:${entry.id}`,
        });
      },
      ...(options.look ? { look: options.look } : {}),
    });
    // Routines share the clock, the daemon, the spend and the caps of scheduled work.
    this.#routines = new RoutineRunner({
      db: this.#db,
      daemon: this.#daemon,
      now: this.#now,
      spend: this.#spend,
      live: this.#live,
      plan: this.#plan,
      ...options.routines,
      others: {
        working: (byId) => this.#wakesWorking(byId),
        daySpent: (now) => this.#daySpent(now),
      },
    });
  }

  /** The scheduler's clock, for the routes that write times. */
  get clock(): () => number {
    return this.#now;
  }

  /** The routines' runner: Run now from the routes. */
  get routines(): RoutineRunner {
    return this.#routines;
  }

  /** All scheduled work's spend today at list price: wake-ups and routine runs. */
  scheduledSpentToday(now = this.#now()): number {
    return this.#daySpent(now) + this.#routines.daySpent(now);
  }

  /** Woken sessions working now. */
  #wakesWorking(byId: Map<string, HostedSession>): number {
    return openRuns(this.#db).filter((r) => r.hostedId && byId.get(r.hostedId)?.status === 'busy')
      .length;
  }

  start(): void {
    void this.tick().catch((error: unknown) => console.error(error));
    this.#timer = setInterval(() => {
      void timed('scheduler clock', () => this.tick()).catch((error: unknown) =>
        console.error(error),
      );
    }, this.#tickMs);
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#waits.stop();
    await this.settle();
  }

  /** Waits for the notes being typed now (tests, and stopping). */
  async settle(): Promise<void> {
    await Promise.allSettled([
      ...this.#inflight.values(),
      this.#routines.settle(),
      this.#waits.settle(),
    ]);
  }

  #lastTick(): number | null {
    try {
      if (!existsSync(this.#stateFile)) return null;
      const raw = JSON.parse(readFileSync(this.#stateFile, 'utf8')) as { lastTickAt?: unknown };
      return typeof raw.lastTickAt === 'number' ? raw.lastTickAt : null;
    } catch {
      return null;
    }
  }

  #saveTick(at: number): void {
    try {
      writeFileSync(this.#stateFile, `${JSON.stringify({ lastTickAt: at })}\n`, { mode: 0o600 });
    } catch (error) {
      console.error(error);
    }
  }

  /** One tick: the clock, the sleeps, the owner's touches, the spend, then what came due. */
  async tick(): Promise<TickReport> {
    const report: TickReport = { gap: false, fired: [], held: [], queued: [], slept: [] };
    try {
      this.#everyTick();
    } catch (error) {
      console.error(error);
    }
    if (this.#ticking) return report;
    this.#ticking = true;
    try {
      const now = this.#now();
      const gap = clockGap(this.#lastTick(), now, this.#startedAt);
      this.#saveTick(now);
      if (gap) {
        addGap(this.#db, gap);
        report.gap = true;
      }
      try {
        this.#slept?.tick(now, gap);
      } catch (error) {
        console.error(error);
      }
      // Nothing is delivered on the tick that saw a gap: after a dark wake the Mac may sleep again
      // within seconds (docs/scheduling.md); the next tick, a normal interval on, delivers.
      const settled = !gap;
      // Reminders and events: fired by the same clock, whatever the daemon is doing.
      const fired = fireReminders(
        this.#db,
        now,
        settled,
        (n) => this.#raiseAbout(n),
        timePrefs(getSettings(this.#db)),
      );
      if (fired > 0) this.#notify();
      // Routines: their times and the runs under way (src/server/routine-runner.ts).
      if (await this.#routines.tick(now, settled)) this.#notify();
      // Sessions the Mac's sleep stopped mid-response, by the same rule (src/server/after-sleep.ts).
      const carried = await this.#afterSleep?.tick(now, settled).catch((error: unknown) => {
        console.error(error);
        return false;
      });
      if (carried) this.#notify();
      // Sessions that asked to end themselves, before the wake-ups: one due now wakes what sleeps.
      const ended = await this.#selfControl?.tick(now).catch((error: unknown) => {
        console.error(error);
        return false;
      });
      if (ended) this.#notify();
      // Long-living sessions, after those that asked to end: one that goes to sleep is not nudged.
      const kept = await this.#longKeeper?.tick(now, settled).catch((error: unknown) => {
        console.error(error);
        return false;
      });
      if (kept) this.#notify();
      // Messages between the sessions of a team: one that was just given its next prompt is busy.
      const posted = await this.#teamPost?.tick(now, settled).catch((error: unknown) => {
        console.error(error);
        return false;
      });
      if (posted) this.#notify();
      // The master's check-ins (src/server/master/service.ts): a failure never stops the clock.
      if (this.#checkIns) {
        try {
          if (await this.#checkIns(now, settled)) this.#notify();
        } catch (error) {
          console.error('vitrine: master check-in:', error);
        }
      }
      // Sessions a plan limit stopped get their wake-up, before what came due is looked at.
      try {
        if (this.#limitCarryOn?.tick(now, settled)) this.#notify();
      } catch (error) {
        console.error('vitrine: carrying on after a plan limit:', error);
      }
      // The session daemon's restart, once what starts by itself on this tick has started. Waited for:
      // nothing below is delivered to a daemon that is going.
      const restarted = await this.#daemonRestart?.tick(now, settled).catch((error: unknown) => {
        console.error('vitrine: the session daemon’s restart:', error);
        return false;
      });
      if (restarted) this.#notify();
      const all = openWakes(this.#db, null);
      if (all.length === 0 && openRuns(this.#db).length === 0) return report;
      let views: HostedSession[];
      let daemon = true;
      try {
        views = withLifecycle(this.#db, await this.#daemon.list());
      } catch (error) {
        if (!(error instanceof DaemonUnavailable)) throw error;
        daemon = false;
        views = listHosted(this.#db).map((r) => toHosted(r));
      }
      const byId = new Map(views.map((v) => [v.id, v]));
      let changed = false;
      // Entries whose session is gone are cancelled at once.
      for (const entry of all) {
        if (entry.action === 'wake' && entry.targetId && !getHosted(this.#db, entry.targetId)) {
          changed = cancelEntry(this.#db, entry.id, 'vitrine', 'gone', now) || changed;
        }
      }
      // What wake-ups wait for (src/server/wake-waits.ts): one that has happened is due below.
      const waited = await this.#waits
        .tick(all, {
          now,
          settled,
          on: wakeLimits(getSettings(this.#db)).on,
          byId: daemon ? byId : null,
          moving: underWay(this.#db),
        })
        .catch((error: unknown) => {
          console.error(error);
          return false;
        });
      changed = waited || changed;
      const open = waited ? openWakes(this.#db, null) : all;
      // The sessions woken and not touched since, and those due: read now, page or not.
      for (const run of openRuns(this.#db)) {
        if (run.sessionId)
          this.#indexSafe(
            run.sessionId,
            run.hostedId ? (byId.get(run.hostedId)?.cwd ?? null) : null,
          );
      }
      for (const entry of open) {
        if ((entry.nextAt ?? Infinity) > now || !entry.targetId) continue;
        const v = byId.get(entry.targetId);
        if (v?.claudeSessionId) this.#indexSafe(v.claudeSessionId, v.cwd);
      }
      if (daemon) {
        changed = (await this.#sleeps(open, byId, now, report)) || changed;
        changed = this.#touches(byId, now) || changed;
        changed = (await this.#spends(byId, now, report)) || changed;
      }
      changed = (await this.#due(now, settled, daemon, byId, report)) || changed;
      if (changed) this.#notify();
      return report;
    } finally {
      this.#ticking = false;
    }
  }

  // ---------------------------------------------------------------- sleeping for a wake-up

  /** Puts to sleep the sessions that asked for a wake-up past their cache's life, once idle. */
  async #sleeps(
    open: ScheduleRow[],
    byId: Map<string, HostedSession>,
    now: number,
    report: TickReport,
  ): Promise<boolean> {
    let changed = false;
    const live = this.#live();
    for (const entry of open) {
      if (entry.state !== 'active' || entry.action !== 'wake' || !entry.targetId) continue;
      const p = wakePayload(entry);
      if (!p.sleeps || p.slept) continue;
      if ((entry.nextAt ?? 0) <= now) continue;
      const view = byId.get(entry.targetId);
      const row = getHosted(this.#db, entry.targetId);
      if (!view || !row || view.state !== 'running' || view.status !== 'idle') continue;
      const rec = liveRecordOf(row, live);
      if (rec?.statusAt && now - rec.statusAt < SETTLE_MS) continue;
      if (row.keepAwake === 1 || (view.viewers ?? 0) > 0) continue;
      // Without a terminal nothing attaches, so who reads it is known from the pages alone.
      if (!hasTerminal(row) && row.claudeSessionId && this.#onScreen(row.claudeSessionId, now))
        continue;
      // The owner came back since it asked: they use it, it stays up.
      if (Math.max(row.lastAttachedAt ?? 0, view.inputAt ?? 0) > entry.createdAt) continue;
      // What it waits for may happen any moment: it stays up while its cache lives, and the wake is
      // cheap till then.
      if (
        openWait(entry) &&
        (p.as === 'same' || p.as === 'compacted') &&
        (withTranscript(view).cache?.expiresAt ?? 0) > now
      )
        continue;
      if (p.compactRequest) {
        const request = getRequest(this.#db, p.compactRequest);
        if (request && (request.state === 'waiting' || request.state === 'compacting')) continue;
      }
      const read = hasTerminal(row)
        ? await this.#daemon.read(row.id).catch(() => ({ draft: undefined }))
        : null;
      if (read?.draft) continue;
      try {
        await this.#daemon.stop(row.id);
      } catch (error) {
        console.error(error);
        continue;
      }
      // A branch is woken in its place: nothing wakes the session itself then.
      markSlept(this.#db, row.id, p.as === 'branch' ? 'asked' : 'wake-up', now);
      setPayload(this.#db, entry.id, { ...p, slept: now }, now);
      report.slept.push(row.id);
      changed = true;
    }
    return changed;
  }

  // ---------------------------------------------------------------- the owner's touches

  /** Ends a delivered run when the owner prompts, opens or types into its session. */
  #touches(byId: Map<string, HostedSession>, now: number): boolean {
    let changed = false;
    for (const run of openRuns(this.#db)) {
      if (!run.hostedId || run.startedAt === null) continue;
      const row = getHosted(this.#db, run.hostedId);
      if (!row) {
        updateRun(this.#db, run.id, { endedAt: now, why: run.why ?? 'gone' });
        changed = true;
        continue;
      }
      const at = ownerTouch(this.#db, row, run.startedAt, byId.get(row.id)?.inputAt ?? 0);
      if (at === null) continue;
      endRuns(this.#db, row.id, at, 'owner', this.#spendOf(run));
      changed = true;
    }
    return changed;
  }

  // ---------------------------------------------------------------- spend

  #spendOf(run: RunRow): number | null {
    if (!run.sessionId || run.spendBase === null) return null;
    try {
      return this.#spend(run.sessionId);
    } catch {
      return null;
    }
  }

  /** What an open run has spent so far, at list price. */
  #spent(run: RunRow): number {
    const total = this.#spendOf(run);
    return total === null || run.spendBase === null ? 0 : Math.max(0, total - run.spendBase);
  }

  /** The per-wake cap: noted at 80%, the run ended and the session put to sleep at all of it. */
  async #spends(
    byId: Map<string, HostedSession>,
    now: number,
    report: TickReport,
  ): Promise<boolean> {
    const limits = wakeLimits(getSettings(this.#db));
    let changed = false;
    for (const run of openRuns(this.#db)) {
      const spent = this.#spent(run);
      if (run.warnedAt === null && spent >= limits.spendUsd * 0.8) {
        updateRun(this.#db, run.id, { warnedAt: now });
        changed = true;
      }
      if (run.limitedAt === null && spent >= limits.spendUsd) {
        updateRun(this.#db, run.id, { limitedAt: now });
        const entry = getSchedule(this.#db, run.scheduleId);
        const title = run.hostedId
          ? (getHosted(this.#db, run.hostedId)?.title ?? 'A session')
          : 'A session';
        // A carry-on's run after the Mac slept is named so; the cap is the wake-ups' own.
        const word = runWord(entry?.kind);
        const Word = `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
        this.#raise({
          kind: 'wake-limit',
          title: `${Word} limit reached: ${title}`,
          body: `Since its ${word} at ${this.#clockText(run.startedAt ?? now)} it spent $${spent.toFixed(2)} at list price, the most a ${word} may (Settings, Scheduling: Spend per wake-up). It was asked to stop and is put to sleep once its turn ends.${entry?.note ? `\n\nIts note: ${entry.note}` : ''}`,
          sessionId: run.sessionId,
          key: `wake-limit:${run.id}`,
        });
        changed = true;
      }
      // Limited: once its turn has ended, it sleeps and the run ends.
      if ((run.limitedAt !== null || spent >= limits.spendUsd) && run.hostedId) {
        const view = byId.get(run.hostedId);
        if (view?.state === 'running' && view.status === 'idle') {
          try {
            await this.#daemon.stop(run.hostedId);
            markSlept(this.#db, run.hostedId, 'wake-up', now);
            report.slept.push(run.hostedId);
          } catch (error) {
            console.error(error);
          }
          updateRun(this.#db, run.id, { endedAt: now, why: 'limit', spendEnd: this.#spendOf(run) });
          changed = true;
        }
      }
    }
    return changed;
  }

  /** Scheduled spend today at list price: every run delivered since midnight. */
  #daySpent(now: number): number {
    let sum = 0;
    for (const run of runsSince(this.#db, startOfDay(now))) {
      if (run.spendBase === null) continue;
      const end = run.endedAt !== null ? run.spendEnd : this.#spendOf(run);
      if (end !== null) sum += Math.max(0, end - run.spendBase);
    }
    return sum;
  }

  // ---------------------------------------------------------------- what came due

  async #due(
    now: number,
    settled: boolean,
    daemon: boolean,
    byId: Map<string, HostedSession>,
    report: TickReport,
  ): Promise<boolean> {
    const due = openWakes(this.#db, null).filter(
      (e) =>
        (e.state === 'active' || e.state === 'queued') &&
        (e.nextAt ?? Infinity) <= now &&
        // Past its last moment, but the last look is still to come.
        !openWait(e),
    );
    if (due.length === 0) return false;
    // Those of a session on its way to another computer wait: they fire where it then is.
    const moving = underWay(this.#db);
    // A long-living session that is paused, or reached a bound, is not woken until that is over.
    const resting = heldWakes(this.#db, now);
    const pausedTeams = teamHolds(this.#db);
    const settings = getSettings(this.#db);
    const limits = wakeLimits(settings);
    let changed = false;
    // The facts the caps need, read once.
    const recent = runsSince(this.#db, now - 10 * MINUTE).length;
    let started = 0;
    const daySpent = this.#daySpent(now) + this.#routines.daySpent(now);
    const working = new Set(
      openRuns(this.#db)
        .filter((r) => r.hostedId && byId.get(r.hostedId)?.status === 'busy')
        .map((r) => r.hostedId),
    );
    const wanted = due.flatMap((e) =>
      e.targetId && byId.get(e.targetId) ? [byId.get(e.targetId) as HostedSession] : [],
    );
    const facts = new Map(withBoardFacts(this.#db, wanted, now, this.#live).map((v) => [v.id, v]));
    // This machine under load, or the plan's share kept for the owner, holds them all and lets them
    // go by itself (src/core/start-gate.ts).
    const gate = mayStartByItself('wake', now, this.#plan);
    for (const entry of due) {
      if (this.#inflight.has(entry.id)) continue;
      if (entry.sessionId && moving.has(entry.sessionId)) continue;
      const ofTeam = pausedTeams.get(entry.targetId ?? '');
      const rests =
        resting.get(entry.targetId ?? '') ??
        (ofTeam && mayStartByItself('wake', now, this.#plan, ofTeam)?.why);
      if (rests) {
        if (entry.why !== rests) {
          noteWhy(this.#db, entry.id, rests, now);
          changed = true;
        }
        continue;
      }
      if (entry.action === 'notify') {
        changed = this.#notifyOwner(entry, now, settled) || changed;
        continue;
      }
      if (!daemon) {
        noteWhy(this.#db, entry.id, 'starting', now);
        continue;
      }
      const row = entry.targetId ? getHosted(this.#db, entry.targetId) : null;
      const seen = row ? (facts.get(row.id) ?? byId.get(row.id) ?? toHosted(row)) : null;
      const view = seen ? withTranscript(seen) : null;
      const p = wakePayload(entry);
      // A branch interrupts nothing: it is copied up to the last finished reply, whatever the
      // session does now and wherever it runs.
      // Nor does a session it wanted started: that one is new.
      const branch = p.as === 'branch' || p.as === 'start';
      const running = view?.state === 'running' && !branch;
      const status = view?.status ?? null;
      let draft: boolean | null = null;
      if (running && view?.status === 'idle' && !hasTerminal(view)) draft = false;
      else if (running && view?.status === 'idle') {
        draft = !!(await this.#daemon.read(view.id).catch(() => ({ draft: null }))).draft;
      }
      const cold =
        p.as === 'fresh' ||
        p.as === 'start' ||
        !view ||
        cacheAt(view, now, branch) === 'warm' ||
        !view.context
          ? null
          : coldCost(
              view.context.tokens,
              p.model ?? null,
              view.cache?.lifetimeMs || p.lifetimeMs || DEFAULT_LIFETIME,
            );
      const verdict = decide({
        dueAt: entry.nextAt ?? now,
        now,
        lateMs: entry.lateMs,
        limits,
        session: {
          gone: !row,
          archived: row ? row.archivedAt !== null : false,
          elsewhere: view?.liveElsewhere === true && !branch,
          running,
          status: running && status && status !== 'ended' ? status : null,
          draft,
        },
        settled,
        daySpent,
        runningNow: working.size + this.#routines.running(),
        startedLast10: recent + started,
        coldUsd: cold,
        gate: gate?.why ?? null,
      });
      if (verdict.do === 'wait' && gate?.why === 'plan-share' && verdict.why === gate.why) {
        changed = this.#keepBack(entry, p, gate.plan, now) || changed;
      } else if (verdict.do === 'wait') {
        if (gate?.why === 'load' && verdict.why === gate.why) {
          tellHeld(this.#db, gate, `a wake-up of “${row?.title || 'a session'}”`);
        }
        if (entry.why !== verdict.why) {
          noteWhy(this.#db, entry.id, verdict.why, now);
          changed = true;
        }
      } else if (verdict.do === 'queue') {
        if (entry.state !== 'queued' || entry.why !== verdict.why) {
          moveEntry(this.#db, entry.id, ['active', 'queued'], 'queued', { why: verdict.why }, now);
          report.queued.push(entry.id);
          changed = true;
        }
      } else if (verdict.do === 'hold') {
        this.#hold(entry, verdict.why, now);
        report.held.push(entry.id);
        changed = true;
      } else if (verdict.do === 'cancel') {
        cancelEntry(this.#db, entry.id, 'vitrine', verdict.why, now);
        changed = true;
      } else if (row && view) {
        started++;
        report.fired.push(entry.id);
        changed = true;
        this.#track(
          entry.id,
          this.#deliver(entry, row, view, now, verdict.late, ['active', 'queued']),
        );
      }
    }
    return changed;
  }

  /**
   * A due entry held back by the plan's kept share: why and until when are kept with it, for its
   * row, and the Inbox is told once per entry. It is asked again at each tick, and runs by itself.
   */
  #keepBack(entry: ScheduleRow, p: WakePayload, held: PlanHeld, now: number): boolean {
    const first = p.heldUntil === undefined;
    if (!first && entry.why === held.why && p.heldUntil === held.until) return false;
    setPayload(this.#db, entry.id, { ...p, heldUntil: held.until }, now);
    noteWhy(this.#db, entry.id, held.why, now);
    if (!first) return true;
    const title = entry.targetId ? (getHosted(this.#db, entry.targetId)?.title ?? null) : null;
    const runs =
      held.until === null
        ? 'It runs by itself once the plan has room again.'
        : `It runs by itself at ${resetClock(held.until, now, timePrefs(getSettings(this.#db)))}.`;
    const what = p.start
      ? `The session “${p.start.title ?? p.start.cwd}” that “${title ?? 'a session'}” wanted to start`
      : `The wake-up of “${title ?? 'a session'}”, due ${this.#clockText(entry.nextAt ?? now)},`;
    this.#raise({
      kind: 'plan-held',
      title: p.start
        ? `Not started yet, for your plan’s limits: ${p.start.title ?? p.start.cwd}`
        : `Wake-up waits for your plan’s limits: ${title ?? 'a session'}`,
      body: `${what} waits: ${heldWhy(held)}. ${runs}\n\n${p.start ? '' : `Its note: ${entry.note ?? ''}\n\n`}Do it now, or cancel it, from the session’s menu. How much is kept is in Settings, Scheduling (planKeepFrom).`,
      sessionId: entry.sessionId,
      key: `plan-held:${entry.id}`,
    });
    return true;
  }

  #track(id: string, work: Promise<unknown>): void {
    const done = work
      .then(() => undefined)
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        this.#inflight.delete(id);
        this.#notify();
      });
    this.#inflight.set(id, done);
  }

  /** A clock time in a notification's text, by the Clock setting. */
  #clockText(at: number): string {
    return clockText(at, timePrefs(getSettings(this.#db)));
  }

  /** An entry's note for a notification, with what it waited for and how that ended. */
  #itsNote(entry: ScheduleRow): string {
    return wakeWords(entry, (at) => this.#clockText(at), 'owner');
  }

  #hold(entry: ScheduleRow, why: ScheduleWhy, now: number): void {
    if (!moveEntry(this.#db, entry.id, ['active', 'queued'], 'held', { why }, now)) return;
    const title = entry.targetId
      ? (getHosted(this.#db, entry.targetId)?.title ?? 'a session')
      : 'a session';
    const setting = WHY_SETTING[why];
    this.#raise({
      kind: 'wake-held',
      title: `Wake-up held: ${title}`,
      body: `${wakeHeldWords(why)} Due ${this.#clockText(entry.nextAt ?? now)}.${setting ? ` (${setting})` : ''}\n\n${this.#itsNote(entry)}\n\nWake now or Cancel from the session’s menu.`,
      sessionId: entry.sessionId,
      key: `wake-held:${entry.id}`,
    });
  }

  #raise(n: { kind: string; title: string; body: string; sessionId: string | null; key: string }) {
    try {
      const about =
        n.sessionId && getSession(this.#db, n.sessionId)
          ? { type: 'session' as const, id: n.sessionId }
          : null;
      raiseNotification(this.#db, {
        kind: n.kind,
        title: n.title,
        body: n.body,
        key: n.key,
        about,
      });
    } catch (error) {
      console.error(error);
    }
  }

  /** A reminder's or event's notification, about the page or session it names. */
  #raiseAbout(n: Raised) {
    try {
      const about =
        n.about?.type === 'session' && !getSession(this.#db, n.about.id) ? null : n.about;
      raiseNotification(this.#db, {
        kind: n.kind,
        title: n.title,
        body: n.body,
        key: n.key,
        about,
      });
    } catch (error) {
      console.error(error);
    }
  }

  /** A session Vitrine does not run asked to be woken: its note goes to the owner's Inbox. */
  #notifyOwner(entry: ScheduleRow, now: number, settled: boolean): boolean {
    if (!settled) return false;
    const run = deliver(
      this.#db,
      entry,
      { firedAt: now, outcome: 'fired', chain: entry.chain },
      ['active', 'queued'],
      now,
    );
    if (!run) return false;
    if (entry.sessionId) ensureSession(this.#db, entry.sessionId, {});
    const title = entry.sessionId ? (getSession(this.#db, entry.sessionId)?.name ?? null) : null;
    this.#raise({
      kind: 'wake-owner',
      title: `${title ? `Session ${title}` : 'A session'} asked to be woken now`,
      body: `It does not run in Vitrine, so nothing can wake it: pass its note on, or open it and type.\n\n${this.#itsNote(entry)}\n\nAsked at ${this.#clockText(entry.createdAt)}, due ${this.#clockText(entry.nextAt ?? now)}.`,
      sessionId: entry.sessionId,
      key: `wake-owner:${entry.id}`,
    });
    return true;
  }

  /**
   * Types the note (or starts the fresh session) once the entry is claimed; a failure holds it for
   * the owner. Records the run: what it read again, the cache then, the spend baseline.
   */
  async #deliver(
    entry: ScheduleRow,
    row: HostedRow,
    seen: HostedSession,
    now: number,
    late: boolean,
    from: readonly ScheduleState[],
    by: 'clock' | 'owner' = 'clock',
  ): Promise<HostedSession | null> {
    const p: WakePayload = wakePayload(entry);
    const view = withTranscript(seen);
    const sid = view.claudeSessionId ?? row.claudeSessionId;
    const gap = late ? gapAround(this.#db, entry.nextAt ?? now) : null;
    const fresh = p.as === 'fresh' || p.as === 'start';
    const branch = p.as === 'branch';
    // It waited for the plan's kept share: that, and no sleep of the Mac, is why it is late.
    const kept = p.heldUntil !== undefined;
    const run = deliver(
      this.#db,
      entry,
      {
        firedAt: now,
        outcome: fresh ? 'fresh' : branch ? BRANCHED : late ? 'late' : 'fired',
        why: by === 'owner' ? 'owner' : kept ? 'plan-share' : gap ? gap.why : null,
        chain: entry.chain,
        hostedId: row.id,
        // A branch's own are known once it is made.
        sessionId: fresh || branch ? null : sid,
        tokens: fresh ? 0 : (view.context?.tokens ?? null),
        cache: fresh ? null : cacheAt(view, now, branch),
        spendBase: !fresh && !branch && sid ? this.#spendSafe(sid) : null,
      },
      from,
      now,
    );
    if (!run) return null;
    const marker = wakeMarker(
      {
        id: entry.id,
        createdAt: entry.createdAt,
        dueAt: entry.nextAt ?? now,
        ...(p.limit ? { limitAt: p.limit.at } : {}),
      },
      p.as,
    );
    const words = wakeWords(entry, clock);
    try {
      if (p.start) {
        const made = await this.#startHeld(entry, p.start);
        // A session of its own from here on: neither its spend nor its work is a wake-up's.
        const at = this.#now();
        updateRun(this.#db, run.id, { hostedId: made.id, startedAt: at, endedAt: at });
        return made;
      }
      if (branch) {
        const { session: made } = await this.#branch({
          ref: row.id,
          prompt: `${marker} ${words}`,
          wake: entry.id,
        });
        const copy = made.claudeSessionId;
        updateRun(this.#db, run.id, {
          hostedId: made.id,
          sessionId: copy,
          spendBase: copy ? this.#copiedSafe(copy, made.cwd) : null,
          startedAt: this.#now(),
        });
        return made;
      }
      if (fresh) {
        // It starts with the defaults: never through a daemon that would start claude without them.
        const settings = getSettings(this.#db);
        const ask = async () => (this.#daemon.hello ? this.#daemon.hello() : null);
        const refused = await defaultsRefusal(settings, ask);
        if (refused) throw new Error(refused);
        const { backing } = await startKind({
          cwd: row.cwd,
          options: startDefaults(settings),
          settings,
          hello: ask,
        });
        const lines = [
          `${marker} ${words}`,
          ...freshLines({
            title: row.title ?? row.cwd,
            sessionId: sid,
            handoff: p.handoff ?? null,
            which: 'asked for this wake-up and ',
          }),
        ];
        const made = await this.#daemon.create({
          cwd: row.cwd,
          title: `${row.title ?? 'Session'} (woken fresh)`,
          prompt: lines.join(' '),
          ...(backing === 'chat' ? { backing } : {}),
        });
        updateRun(this.#db, run.id, { hostedId: made.id, startedAt: this.#now() });
        return made;
      }
      const after = await this.#daemon.prompt(row.id, `${marker} ${words}`);
      updateRun(this.#db, run.id, { startedAt: this.#now() });
      if (hasTerminal(row)) await this.#submitted(row.id, entry.id);
      return after;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      updateRun(this.#db, run.id, { outcome: 'failed', why: message.slice(0, 300) });
      moveEntry(this.#db, entry.id, ['done'], 'held', { why: 'failed', nextAt: entry.nextAt }, now);
      this.#raise({
        kind: 'wake-held',
        title: `Wake-up held: ${row.title ?? 'a session'}`,
        body: `${wakeHeldWords('failed', branch)} ${message.slice(0, branch ? 500 : 200)}\n\n${this.#itsNote(entry)}\n\nWake now or Cancel from the session’s menu.`,
        sessionId: sid,
        key: `wake-held:${entry.id}`,
      });
      if (by === 'owner') throw error;
      return null;
    }
  }

  /**
   * Starts the session another one asked for while the plan's share was kept, as `vitrine session
   * new` would have: with the owner's defaults, and recorded as started by the one that asked.
   */
  async #startHeld(
    entry: ScheduleRow,
    start: NonNullable<WakePayload['start']>,
  ): Promise<HostedSession> {
    const ask = async () => (this.#daemon.hello ? this.#daemon.hello() : null);
    const refused = await defaultsRefusal(getSettings(this.#db), ask);
    if (refused) throw new Error(refused);
    const made = await this.#daemon.create({
      cwd: start.cwd,
      title: start.title,
      prompt: start.prompt,
      resume: start.resume,
      ...(start.model ? { model: start.model } : {}),
      ...(start.backing === 'chat' ? { backing: start.backing } : {}),
    });
    keepStartTicket(this.#db, made.id, start.ticket, this.#now());
    const target = getHosted(this.#db, made.id);
    if (target) {
      const sender = {
        by: 'session' as const,
        sessionId: entry.createdByRef,
        hostedId: entry.targetId,
        title: entry.targetId ? (getHosted(this.#db, entry.targetId)?.title ?? null) : null,
      };
      const sending = start.prompt
        ? { via: 'new' as const, text: start.prompt }
        : { via: 'start' as const };
      recordSend(this.#db, target, sender, sending, this.#now());
      const rules = teamRules(getSettings(this.#db));
      const { team: ask = null, prompt } = start;
      const team = joinStarter(this.#db, sender, made.id, ask, prompt, rules, this.#now());
      if (team) startedByTeam(this.#db, team.id, made.id, this.#now());
    }
    return made;
  }

  #indexSafe(sid: string, cwd: string | null): void {
    try {
      this.#index(sid, cwd);
    } catch (error) {
      console.error(error);
    }
  }

  /**
   * Right after a resume Claude Code may take the prompt's Enter as part of the typed text: the
   * note then sits unsent in its box (seen with Claude Code 2.1.348 after a compacted session
   * woke). When the box still holds this wake-up's marker a moment later, Enter is pressed once.
   */
  async #submitted(id: string, wakeId: string): Promise<void> {
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(this.#settleMs);
      const draft = (await this.#daemon.read(id).catch(() => ({ draft: null }))).draft;
      if (!draft?.includes(wakeId)) return;
      if (i === 1) await this.#daemon.send(id, '\r').catch(() => undefined);
    }
  }

  #spendSafe(sid: string): number | null {
    try {
      return this.#spend(sid);
    } catch {
      return null;
    }
  }

  /**
   * The baseline of a branch's spend: its copied replies, which its history counts as its own. When
   * its transcript cannot be read its spend is not followed, as a fresh session's is not.
   */
  #copiedSafe(sid: string, cwd: string): number | null {
    try {
      const path = locateTranscript(sid, cwd);
      return path ? copiedSpendUsd(path) : null;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- the owner's actions

  /**
   * The owner's Wake now: the note is typed now, whatever the caps and the switch, unless the
   * session cannot take it (working, waiting on them, elsewhere, gone); one in a branch starts it
   * whatever the session does. Returns why not, or the session after it (the branch).
   */
  async wakeNow(
    id: string,
  ): Promise<{ refused: string } | { session: HostedSession | null; entry: ScheduleRow | null }> {
    const entry = getSchedule(this.#db, id);
    if (!entry || !['active', 'queued', 'held'].includes(entry.state))
      return { refused: 'no such wake-up pending' };
    if (entry.action !== 'wake' || !entry.targetId)
      return { refused: 'this wake-up is for a session Vitrine does not run' };
    const row = getHosted(this.#db, entry.targetId);
    if (!row) return { refused: 'its session is gone' };
    let view: HostedSession = toHosted(row);
    try {
      view =
        withLifecycle(this.#db, await this.#daemon.list()).find((v) => v.id === row.id) ?? view;
    } catch (error) {
      if (error instanceof DaemonUnavailable)
        return { refused: 'the session daemon is not running' };
      throw error;
    }
    const [faceted] = withBoardFacts(this.#db, [view], this.#now(), this.#live);
    const { as } = wakePayload(entry);
    if (as !== 'branch' && as !== 'start') {
      if (faceted?.liveElsewhere)
        return { refused: 'it runs in another terminal: close it there first' };
      if (view.state === 'running' && view.status === 'busy')
        return { refused: 'it is working: wake it once it is idle' };
      if (view.state === 'running' && view.status === 'waiting')
        return { refused: 'it waits on you: answer it first' };
    }
    const now = this.#now();
    const session = await this.#deliver(
      entry,
      row,
      faceted ?? view,
      now,
      false,
      ['active', 'queued', 'held'],
      'owner',
    );
    this.#notify();
    return { session, entry: getSchedule(this.#db, id) };
  }

  /** The owner's Cancel; its compaction, when not started, goes with it. */
  cancel(id: string): ScheduleRow | null {
    const entry = getSchedule(this.#db, id);
    if (!entry || !cancelEntry(this.#db, id, 'owner', 'owner', this.#now())) return null;
    const p = wakePayload(entry);
    if (p.compactRequest) {
      this.#db
        .update(t.compactRequests)
        .set({ state: 'cancelled', reason: 'cancelled', updatedAt: this.#now() })
        .where(
          and(eq(t.compactRequests.id, p.compactRequest), eq(t.compactRequests.state, 'waiting')),
        )
        .run();
    }
    this.#notify();
    return getSchedule(this.#db, id);
  }
}
