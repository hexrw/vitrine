// The clock that has a long-living session go on by itself (docs/long-living.md, "Going on by
// itself"), on the scheduler's tick (src/server/scheduler.ts). For each such session it gathers the
// facts, asks the rule (decideKeep in src/core/long/keep.ts) and does what it says: one prompt through
// the daemon's one-at-a-time queue, a compaction asked for again, or a stop with one Inbox notice.
// Everything it needs to know is in the store or the transcript, so a restart of the server loses
// nothing: a prompt is an entry of kind `long` in `schedules`, written before it is typed.
//
// Whatever it types, it asks mayNudge right before, which asks the gate that every start nobody pressed
// passes (src/core/start-gate.ts). The clock, the daemon, the transcripts, the spend
// and the plan's limits are injected, so tests drive it with a fake daemon.
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { cacheNow } from '../../core/after-sleep.ts';
import { asleepSince } from '../../core/after-sleep-store.ts';
import { transcriptCache } from '../../core/cache.ts';
import { type SessionDoings, sessionDoings } from '../../core/calls.ts';
import { refOf } from '../../core/card.ts';
import { notRunning, readContext, sessionWindow, shareOf } from '../../core/compact.ts';
import {
  type CompactRequest,
  createRequest,
  listRequests,
  updateRequest,
} from '../../core/compact-store.ts';
import { atomic, type Db } from '../../core/db.ts';
import {
  getHosted,
  type HostedRow,
  hasTerminal,
  hostedIdsOf,
  liveRecordOf,
} from '../../core/hosted.ts';
import { withBoardFacts } from '../../core/hosted-rows.ts';
import { raiseNotification } from '../../core/inbox.ts';
import { locateTranscript } from '../../core/indexer.ts';
import { markSlept } from '../../core/lifecycle.ts';
import { digestDue, digestOf, noteDigest, routineDigestOf } from '../../core/long/digest.ts';
import { addFact, countMoments, gatherFacts, raiseCovered } from '../../core/long/facts.ts';
import {
  checkInText,
  compactFocus,
  decideKeep,
  handOffText,
  heldBack,
  KEEP_MARK,
  type KeepFacts,
  type KeepVerdict,
  type Left,
  lastWordText,
  limitUntil,
  type NudgeNotes,
  nudgeText,
  paceOf,
  sameReplies,
  wordAfter,
  workLeft,
} from '../../core/long/keep.ts';
import {
  addEvent,
  createNudge,
  type EventRow,
  eventData,
  eventsOf,
  failedTurns,
  hasOpenRun,
  type LongLimits,
  longLimits,
  longMemories,
  noteEvent,
  openNudge,
  optionsOf,
  ownSpend,
  rollRun,
  setWord,
  wordOf,
} from '../../core/long/keep-store.ts';
import { closeLook, looksOf, lookText, newsOf, startLook } from '../../core/long/look.ts';
import { type LookWhy, lookDue, NO_LOOK } from '../../core/long/look-due.ts';
import {
  getMemory,
  type MemoryRow,
  memoryName,
  routineMemories,
  statesOf,
} from '../../core/long/memory.ts';
import { openItems, provenSince, queueChangedAt } from '../../core/long/queue.ts';
import { keepDays, scoreOf } from '../../core/long/score.ts';
import { asksNothing, stopTitle, stopWords } from '../../core/long/stop-words.ts';
import { underWay } from '../../core/moves.ts';
import { heldWhy } from '../../core/plan-share.ts';
import { openQuestionCounts, recordsOfKinds } from '../../core/records.ts';
import { timePrefs } from '../../core/reminders.ts';
import { deliver, endRuns, openWakes, updateRun } from '../../core/schedule-store.ts';
import * as t from '../../core/schema.ts';
import { selfCommand } from '../../core/self-command.ts';
import { pidAlive, readLive } from '../../core/sessions.ts';
import { getSettings } from '../../core/settings.ts';
import {
  mayStartByItself,
  type PausedTeam,
  type PlanAsk,
  type StartHold,
} from '../../core/start-gate.ts';
import { tellHeld } from '../../core/start-held.ts';
import { getSession } from '../../core/store.ts';
import { teamHolds } from '../../core/teams.ts';
import { endOfTurn, type TurnEnd, transcriptEnd } from '../../core/turn-end.ts';
import { withLifecycle } from '../../daemon/archive.ts';
import { DaemonUnavailable } from '../../daemon/client.ts';
import { unansweredReminder } from '../../hooks/compact.ts';
import { type GuardFile, guardFile, writeGuard } from '../../hooks/long-guard.ts';
import {
  FAILED_COMPACTIONS,
  isQuiet,
  type KeepWhy,
  NUDGE_AFTER_MS,
  SAME_FAILURES,
  SAME_REPLIES,
  type StopWhy,
} from '../../shared/long-keep.ts';
import { scoreLine } from '../../shared/long-score.ts';
import { STOP_WORDS } from '../../shared/long-words.ts';
import { clockText } from '../../shared/time-format.ts';
import type { HostedSession, PlanLimits, PowerSource } from '../../shared/types.ts';
import { resetClock } from '../limits.ts';
import { storedPlan } from '../plan-gate.ts';
import { daemonCalls, type SchedulerDaemon, sessionSpendUsd, testClock } from '../scheduler.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Why nothing is typed now; `hold`: what the shared gate answered, told in the Inbox. */
export interface NudgeHeld {
  why: KeepWhy;
  hold: StartHold | null;
}

/**
 * Asked before all the keeper starts: why nothing may be typed into this session by itself now, or
 * null. First the session's own reasons, then the one gate of whatever starts with nobody there; a
 * reason that is not this session's alone belongs in that one.
 */
export function mayNudge(
  facts: KeepFacts,
  plan: PlanAsk,
  kind: 'nudge' | 'look-back' = 'nudge',
  team: PausedTeam = null,
): NudgeHeld | null {
  const why = heldBack(facts);
  if (why) return { why, hold: null };
  const hold = mayStartByItself(kind, facts.now, plan, team);
  return hold && { why: hold.why, hold };
}

/**
 * Writes what each long-living session may do with nobody there, for the hook that holds it to that
 * (src/hooks/long-guard.ts): on every tick, and at once when its owner changed it. False: it could
 * not be written, so nothing holds.
 */
export function refreshGuard(db: Db): boolean {
  const sessions: GuardFile['sessions'] = {};
  for (const memory of longMemories(db)) {
    if (!memory.sessionId) continue;
    const { may, deploy } = optionsOf(memory);
    sessions[memory.sessionId] = { may, deploy };
  }
  try {
    // An install without such a session has no file.
    if (Object.keys(sessions).length > 0 || existsSync(guardFile())) writeGuard({ sessions });
    return true;
  } catch (error) {
    console.error('vitrine: the guard of long-living sessions:', error);
    return false;
  }
}

export interface KeeperOptions {
  db: Db;
  /** Tells the pages something changed (the hub). */
  notify: (sessions?: readonly string[]) => void;
  daemon?: SchedulerDaemon;
  now?: () => number;
  /** A Claude session's spend so far at list price; default the scheduler's reading. */
  spend?: (sessionId: string) => number;
  live?: typeof readLive;
  transcript?: (sessionId: string, cwd: string | null) => string | null;
  /** What a session did and what runs for it; default from its transcript. */
  doings?: (
    sessionId: string,
    cwd: string,
    live: { running: boolean; waitingFor: string | null },
  ) => SessionDoings | null;
  /** The active account's plan limits as read last. */
  limits?: () => PlanLimits | null;
  /** What the plan's limits say to the gate; default from those the store keeps. */
  plan?: PlanAsk;
  /** Has the plan's limits read again when their last reading is old: called while one goes on. */
  readLimits?: () => Promise<unknown>;
  power?: () => Promise<PowerSource>;
  /** Carries out a compaction request in a process of its own; default `vitrine compact --run`. */
  compact?: (request: CompactRequest, cwd: string) => void;
  /** Whether Claude Code calls the guard for a session's commands (src/hooks/long-guard.ts). */
  guarded?: () => boolean;
  /** Has the indexer read a transcript now: its spend must be known at night too. */
  index?: (sessionId: string, cwd: string | null) => void;
  settleMs?: number;
}

/** The same run as the session's own `vitrine compact` starts. */
function runCompaction(request: CompactRequest, cwd: string): void {
  const args = [...selfCommand(), 'compact', '--run', request.id];
  const child = spawn(args[0] ?? 'vitrine', args.slice(1), {
    detached: true,
    stdio: 'ignore',
    env: process.env,
    cwd,
  });
  child.on('error', (error) => console.error(error));
  child.unref();
}

/** Ticks further apart than this are no idling; a spell is written down this often. */
const IDLE_GAP_MS = 2 * MINUTE;
const IDLE_ROW_MS = 30 * MINUTE;
/** What a look back says of the score, at most. */
const SCORE_MAX = 500;

/**
 * Idle though a step is left: its turn ended and only Vitrine's own spacing holds the next one, or it
 * stopped because nothing came of its turns. Waiting for its owner, a limit, quiet hours, the budget
 * or its own background work is not that.
 */
function idles(f: KeepFacts, verdict: KeepVerdict): boolean {
  if (f.left.kind !== 'next') return false;
  if (f.was.word === 'stopped')
    return verdict.do === 'nothing' && (f.was.why === 'no-progress' || f.was.why === 'failure');
  return verdict.do === 'wait' && ['just-ended', 'spacing', 'day-nudges'].includes(verdict.why);
}

/** What its owner says on the card between two turns is read this often. */
const GATHER_EVERY_MS = 10 * MINUTE;
/** A failed compaction is asked for again while its handoff is younger than this. */
const HANDOFF_FRESH_MS = 12 * HOUR;
/** A request whose process is gone, or never came, is over after this. */
const RUN_LOST_MS = 2 * MINUTE;
/** Calls that change something: what counts as work after a nudge. */
const WORKS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Agent', 'Task']);
const WORK_COMMANDS =
  /\bgit\s+(?:-\S+\s+\S+\s+)*(?:commit|push|merge|rebase|cherry-pick)\b|\bgh\s+pr\s+(?:create|merge|ready)\b|\bvitrine\s+(?:verify|decision|untracked|criterion|shot|record|publish)\b/;

/** What puts words into a session: one a tick, and only past the gate. */
const TYPES: readonly KeepVerdict['do'][] = [
  'nudge',
  'check-in',
  'compact',
  'compact-now',
  'hand-off',
  'look',
];

const startOfDay = (now: number) => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** One session as a tick sees it: its memory, its record, and what is known of it. */
interface Seen {
  memory: MemoryRow;
  row: HostedRow;
  view: HostedSession;
  sessionId: string;
  hostedIds: string[];
  end: TurnEnd;
  facts: KeepFacts;
}

export class LongKeeper {
  readonly #db: Db;
  readonly #notify: KeeperOptions['notify'];
  readonly #daemon: SchedulerDaemon;
  readonly #now: () => number;
  readonly #spend: (sessionId: string) => number;
  readonly #live: typeof readLive;
  readonly #transcript: NonNullable<KeeperOptions['transcript']>;
  readonly #doings: NonNullable<KeeperOptions['doings']>;
  readonly #limits: () => PlanLimits | null;
  readonly #plan: PlanAsk;
  readonly #readLimits: () => Promise<unknown>;
  readonly #power: () => Promise<PowerSource>;
  readonly #compact: NonNullable<KeeperOptions['compact']>;
  readonly #guarded: () => boolean;
  readonly #index: NonNullable<KeeperOptions['index']>;
  readonly #settleMs: number;
  /** The end of each transcript as read last, until the file changes. */
  readonly #ends = new Map<string, { stamp: string; end: TurnEnd }>();
  /** Whether the guard is in place, as of this tick. */
  #holds = false;
  /** For which turn's end each session's events were gathered last. */
  readonly #gathered = new Map<string, string>();
  /** Since when each session is idle with a step left, as its ticks saw it. */
  readonly #idling = new Map<string, { from: number; upTo: number }>();
  /** The hour in which each session's finished days were kept last. */
  readonly #kept = new Map<string, number>();
  /** Prompts being typed now, by memory. */
  readonly #inflight = new Map<string, Promise<void>>();

  constructor(options: KeeperOptions) {
    this.#db = options.db;
    this.#notify = options.notify;
    this.#daemon = options.daemon ?? daemonCalls();
    this.#now = options.now ?? testClock();
    this.#spend = options.spend ?? ((sid) => sessionSpendUsd(options.db, sid, this.#now()));
    this.#live = options.live ?? readLive;
    this.#transcript = options.transcript ?? locateTranscript;
    this.#doings =
      options.doings ??
      ((sid, cwd, live) => sessionDoings(sid, () => this.#transcript(sid, cwd), { ...live, cwd }));
    this.#limits = options.limits ?? (() => null);
    this.#plan = options.plan ?? storedPlan(options.db);
    this.#readLimits = options.readLimits ?? (async () => false);
    this.#power = options.power ?? (async () => 'unknown');
    this.#compact = options.compact ?? runCompaction;
    this.#guarded = options.guarded ?? (() => true);
    this.#index = options.index ?? (() => {});
    this.#settleMs = options.settleMs ?? 1000;
  }

  /** Waits for the prompts being typed now (tests, and stopping). */
  async settle(): Promise<void> {
    await Promise.allSettled([...this.#inflight.values()]);
  }

  /** One tick of the scheduler's clock. Returns whether anything changed. */
  async tick(now: number, settled: boolean): Promise<boolean> {
    this.#holds = refreshGuard(this.#db) && this.#guarded();
    const told = this.#routineDigests(now);
    const memories = longMemories(this.#db).filter((m) => m.sessionId !== null);
    if (memories.length === 0) return told;
    let views: HostedSession[];
    try {
      views = withLifecycle(this.#db, await this.#daemon.list());
    } catch (error) {
      if (error instanceof DaemonUnavailable) return told;
      throw error;
    }
    const limits = longLimits(getSettings(this.#db));
    // Never waited for: the next tick knows what it read.
    if (!limits.pausedAll && memories.some((m) => m.state !== 'paused' && m.state !== 'stopped')) {
      void this.#readLimits().catch((error: unknown) => console.error(error));
    }
    const all = new Map<string, number>();
    for (const memory of memories) all.set(memory.id, this.#spentToday(memory, now));
    const rows = new Map(
      memories.map((m) => [m.id, this.#rowOf(m, hostedIdsOf(this.#db, m.sessionId ?? ''))]),
    );
    const wanted = new Set([...rows.values()].map((row) => row?.id));
    views = withBoardFacts(
      this.#db,
      views.filter((v) => wanted.has(v.id)),
      now,
      this.#live,
    );
    const allUsd = () => [...all.values()].reduce((sum, usd) => sum + usd, 0);
    const moving = underWay(this.#db);
    let changed = told;
    let typed = false;
    for (const memory of memories) {
      if (this.#inflight.has(memory.id)) continue;
      try {
        this.#keepDays(memory, now);
        changed =
          this.#digest(memory, rows.get(memory.id) ?? null, limits.digestAt, now) || changed;
        const seen = await this.#look(
          memory,
          rows.get(memory.id) ?? null,
          views,
          now,
          settled,
          limits,
          {
            usd: all.get(memory.id) ?? 0,
            allUsd: allUsd(),
            moving: moving.has(memory.sessionId ?? ''),
          },
        );
        if (!seen) continue;
        const did = await this.#act(seen, now, typed);
        typed = typed || did.typed;
        changed = changed || did.changed;
      } catch (error) {
        // One session's trouble is not the others'.
        console.error(`vitrine: long-living session ${memory.sessionId}:`, error);
      }
    }
    return changed;
  }

  // ---------------------------------------------------------------- the facts

  /** The hosted record a memory's session runs in: the one that runs, else the one it was last in. */
  #rowOf(memory: MemoryRow, ids: readonly string[]): HostedRow | null {
    const rows = ids.map((id) => getHosted(this.#db, id)).filter((r): r is HostedRow => r !== null);
    return (
      rows.find((r) => r.state === 'running') ??
      rows.find((r) => r.id === memory.hostedId) ??
      rows.at(-1) ??
      null
    );
  }

  #total(sessionId: string): number | null {
    try {
      return this.#spend(sessionId);
    } catch {
      return null;
    }
  }

  /**
   * What a session spent today in turns its owner did not start. A run still open from yesterday is
   * ended at midnight's figure first; one near its budget is marked for the hooks to tell it.
   */
  #spentToday(memory: MemoryRow, now: number): number {
    const sessionId = memory.sessionId ?? '';
    const ids = hostedIdsOf(this.#db, sessionId);
    const today = startOfDay(now);
    const run = openNudge(this.#db, ids);
    // A wake-up it set itself is its own spend as well.
    const total = hasOpenRun(this.#db, ids) ? this.#total(sessionId) : null;
    if (run && total !== null && (run.startedAt ?? now) < today) rollRun(this.#db, run, total, now);
    const usd = ownSpend(this.#db, ids, today, total);
    if (run) {
      this.#index(sessionId, null);
      const day = optionsOf(memory).dayUsd ?? longLimits(getSettings(this.#db)).dayUsd;
      if (run.warnedAt === null && usd >= 0.8 * day) updateRun(this.#db, run.id, { warnedAt: now });
      if (run.limitedAt === null && usd >= day) updateRun(this.#db, run.id, { limitedAt: now });
    }
    return usd;
  }

  #endOf(sessionId: string, cwd: string): TurnEnd {
    const none: TurnEnd = { over: false, at: null, error: null, interrupted: false };
    const path = this.#transcript(sessionId, cwd);
    if (!path) return none;
    let stamp: string;
    try {
      const st = statSync(path);
      stamp = `${path}:${st.size}:${st.mtimeMs}`;
    } catch {
      return none;
    }
    const kept = this.#ends.get(sessionId);
    if (kept?.stamp === stamp) return kept.end;
    const end = endOfTurn(transcriptEnd(path));
    this.#ends.set(sessionId, { stamp, end });
    return end;
  }

  async #look(
    memory: MemoryRow,
    row: HostedRow | null,
    views: readonly HostedSession[],
    now: number,
    settled: boolean,
    limits: LongLimits,
    known: { usd: number; allUsd: number; moving: boolean },
  ): Promise<Seen | null> {
    const db = this.#db;
    const sessionId = memory.sessionId ?? '';
    const hostedIds = hostedIdsOf(db, sessionId);
    // One Vitrine does not run is only given its memory back.
    if (!row) return null;
    const view = views.find((v) => v.id === row.id);
    if (!view) return null;
    const options = optionsOf(memory);
    const running = view.state === 'running';
    const end = this.#endOf(sessionId, row.cwd);
    const live = running && hasTerminal(row) ? liveRecordOf(row, this.#live()) : undefined;
    // With only a command of its own in the background its live file says `shell`: its turn is over.
    const status = !running
      ? null
      : live?.status === 'shell'
        ? end.over
          ? 'idle'
          : 'busy'
        : view.status === 'ended'
          ? null
          : (view.status ?? null);
    const [turn] = eventsOf(db, memory.id, ['turn-end'], { last: 1 });
    const [wrote] = eventsOf(db, memory.id, ['owner'], { last: 1 });
    const draftAt =
      db
        .select({ at: t.chatDrafts.textAt })
        .from(t.chatDrafts)
        .where(eq(t.chatDrafts.hostedId, row.id))
        .get()?.at ?? 0;
    const ownerAt = wrote?.at ?? 0;
    // Cut off in the middle with nobody there: by the computer's sleep, or with its process.
    const cut = end.error === 'cut' || (end.at !== null && !end.over && !end.interrupted);
    const endedAt = Math.max(
      turn?.at ?? 0,
      end.at ?? 0,
      live?.status === 'idle' ? (live.statusAt ?? 0) : 0,
    );
    const plan = this.#limits();
    const facts: KeepFacts = {
      now,
      settled,
      pausedAll: limits.pausedAll,
      quiet: isQuiet(limits.quiet, now),
      was: { word: wordOf(memory), why: memory.stoppedWhy, at: memory.stoppedAt ?? 0 },
      session: {
        gone: row.archivedAt !== null,
        moving: known.moving,
        elsewhere: view.liveElsewhere === true,
        running,
        sentToSleep: !running && !this.#mayWake(row),
        status,
        draft: false,
        goal: false,
        unwatched: false,
        unguarded: false,
        interrupted: end.interrupted && ownerAt <= (end.at ?? 0),
        wakeAt: null,
      },
      ownerAt,
      hereAt: Math.max(ownerAt, view.inputAt ?? 0, draftAt),
      endedAt: endedAt > 0 ? endedAt : null,
      promptedAt: row.promptedAt ?? 0,
      error: end.error === 'limit' ? null : (end.error ?? (cut ? 'cut' : null)),
      limitUntil: limitUntil(plan, end.error === 'limit' ? end.at : null, now),
      spend: {
        usd: known.usd,
        dayUsd: options.dayUsd ?? limits.dayUsd,
        allUsd: known.allUsd,
        allDayUsd: limits.allDayUsd,
      },
      pace: paceOf(plan, now),
      bounds: { weekAhead: limits.weekAhead },
      compaction: 'none',
      full: 'no',
      background: 0,
      nudges: {
        today: 0,
        max: limits.nudgesPerDay,
        lastAt: null,
        idle: 0,
        checkIns: 0,
        checkedAt: null,
        failed: 0,
      },
      failing: false,
      repeating: false,
      left: this.#left(memory, now),
      look: NO_LOOK,
      queueAt: queueChangedAt(db, memory.id),
    };
    const seen: Seen = { memory, row, view, sessionId, hostedIds, end, facts };
    // The rest is read only for a session something may be done for now.
    if (decideKeep(facts).do === 'nothing' && facts.was.word !== 'stopped') return seen;
    await this.#lookCloser(seen, live, limits, options.unwatched);
    return seen;
  }

  /** Put to sleep by the idle rule, a wake-up it set or the daemon's end: a prompt may wake it. */
  #mayWake(row: HostedRow): boolean {
    if (row.sleptWhy === 'idle' || row.sleptWhy === 'wake-up') return row.state === 'sleeping';
    return notRunning(row).wake;
  }

  async #lookCloser(
    seen: Seen,
    live: { startedAt: number | null; waitingFor: string | null } | undefined,
    limits: LongLimits,
    allowed: boolean,
  ): Promise<void> {
    const { memory, row, view, sessionId, facts: f } = seen;
    const db = this.#db;
    const { now, session: s } = f;
    const doings = this.#doings(sessionId, row.cwd, {
      running: s.running,
      waitingFor: live?.waitingFor ?? null,
    });
    if (s.running && s.status === 'idle' && hasTerminal(row)) {
      const read = await this.#daemon.read(row.id).catch(() => null);
      // A box that cannot be read may hold something.
      s.draft = read === null || !!read.draft;
    }
    s.goal = doings?.goal ?? false;
    s.unwatched = !allowed && asksNothing(doings?.mode ?? null, view.startOptions ?? null);
    s.unguarded = !this.#holds;
    const wakes = openWakes(db, seen.hostedIds)
      .filter((e) => e.state !== 'held' && e.sessionId === sessionId)
      .map((e) => e.nextAt ?? 0);
    const next = Math.min(
      ...wakes,
      (doings?.nextAt ?? 0) > now ? (doings?.nextAt ?? 0) : Number.POSITIVE_INFINITY,
    );
    // One that is due and not typed yet as well: both on one tick would be two prompts.
    s.wakeAt = Number.isFinite(next) ? next : null;
    // What ran in the process before this one ended with it.
    const since = live?.startedAt ?? row.startedAt ?? 0;
    const runs = (doings?.background ?? []).filter(
      (b) => b.state === 'running' && (b.startedAt ?? now) >= since,
    );
    f.background = s.running ? Math.max(runs.length, view.sdk?.background ?? 0) : 0;
    // Counted since the owner last wrote, or since it last stopped or went on.
    const marks = eventsOf(db, memory.id, ['stopped', 'went-on'], { last: 1 });
    const from = Math.max(f.ownerAt, marks[0]?.at ?? 0);
    f.compaction = this.#compaction(sessionId, now, from, f.was.at);
    const today = startOfDay(now);
    const typed = eventsOf(db, memory.id, ['nudge', 'check-in'], { since: Math.min(from, today) });
    this.#judge(memory, typed, doings, f);
    try {
      this.#gather(seen, doings);
      f.look = this.#lookFacts(seen);
    } catch (error) {
      // It costs the look back, never the going on.
      console.error(`vitrine: the look back of ${sessionId}:`, error);
    }
    const own = typed.filter((e) => e.at >= from);
    const trailing = (is: (e: EventRow) => boolean) => {
      let n = 0;
      for (const e of [...own].reverse()) {
        if (!is(e)) break;
        n++;
      }
      return n;
    };
    f.nudges = {
      today: typed.filter((e) => e.kind === 'nudge' && e.at >= today).length,
      max: limits.nudgesPerDay,
      lastAt: typed.at(-1)?.at ?? null,
      idle: trailing((e) => e.kind === 'nudge' && eventData(e).worked === false),
      checkIns: trailing((e) => e.kind === 'check-in' && eventData(e).worked !== true),
      checkedAt: own.filter((e) => e.kind === 'check-in').at(-1)?.at ?? null,
      failed: trailing((e) => typeof eventData(e).failed === 'string'),
    };
    f.failing = failedTurns(db, memory.id, from) >= SAME_FAILURES;
    f.repeating = sameReplies(
      eventsOf(db, memory.id, ['turn-end'], { since: from, last: SAME_REPLIES }).map((e) =>
        String(eventData(e).said ?? ''),
      ),
      SAME_REPLIES,
    );
    // Looked at only where its next step would be typed: the end of its transcript is read for it.
    if (decideKeep(f).do === 'nudge') f.full = this.#full(seen);
  }

  /**
   * Whether its context is past the owner's threshold though it was reminded (its hooks say so, by the
   * same count), and whether its handoff is there or was asked for since it last went on.
   */
  #full({ memory, row, sessionId, facts: f }: Seen): KeepFacts['full'] {
    const db = this.#db;
    if (unansweredReminder(db, sessionId) === null) return 'no';
    // The hooks count as they run: a compaction at the end of a turn is not in what they saved.
    const context = readContext(this.#transcript(sessionId, row.cwd));
    if (!context || context.compacted) return 'no';
    const point = sessionWindow(sessionId, context.model, row.cwd, f.now);
    if (shareOf(context.tokens, point) < (getSettings(db).compactRemindAt ?? 60)) return 'no';
    const [asked] = eventsOf(db, memory.id, ['hand-off'], { last: 1 });
    const [nudged] = eventsOf(db, memory.id, ['nudge', 'check-in'], { last: 1 });
    const state = statesOf(db, memory.id, 1)[0]?.at ?? 0;
    const since = Math.max(nudged?.at ?? 0, f.ownerAt);
    return Math.max(asked?.at ?? 0, state) > since ? 'saved' : 'reminded';
  }

  /**
   * Writes down what the last turn left to learn from (facts.ts), once a turn, and every ten minutes
   * for what its owner says on the card meanwhile; then counts the lessons it speaks of.
   */
  #gather({ memory, facts: f, sessionId, row }: Seen, doings: SessionDoings | null): void {
    if (f.endedAt === null || f.session.status === 'busy') return;
    const stamp = `${sessionId}:${f.endedAt}:${Math.floor(f.now / GATHER_EVERY_MS)}`;
    if (this.#gathered.get(memory.id) === stamp) return;
    this.#gathered.set(memory.id, stamp);
    closeLook(this.#db, memory.id, f.endedAt);
    const lost = this.#ended(doings, row);
    gatherFacts(this.#db, memory, { doings, lost, now: f.now });
    raiseCovered(this.#db, memory);
    countMoments(this.#db, memory, doings);
  }

  #lookFacts(seen: Seen): KeepFacts['look'] {
    const { memory, facts: f } = seen;
    const news = newsOf(this.#db, memory.id).map((fact) => fact.kind);
    if (news.length === 0) return NO_LOOK;
    const today = startOfDay(f.now);
    // One that could not be typed is tried again later, not on the next tick.
    const [last] = eventsOf(this.#db, memory.id, ['look-back'], { last: 1 });
    const look = {
      news,
      lastAt: last?.at ?? null,
      today: looksOf(this.#db, memory.id, today).length,
      warm: true,
    };
    // The end of its transcript is read only when nothing else speaks against one.
    const due = lookDue(look, f.now, f.left.kind === 'none') !== null;
    return { ...look, warm: due && this.#warm(seen) };
  }

  /** Whether its conversation is still in the prompt cache. */
  #warm({ sessionId, row, facts: f }: Seen): boolean {
    const cache = transcriptCache(this.#transcript(sessionId, row.cwd));
    return cacheNow({
      now: f.now,
      refreshedAt: cache?.refreshedAt ?? null,
      lifetimeMs: cache?.lifetimeMs ?? null,
      tokens: null,
      model: null,
    }).warm;
  }

  /** Notes with each prompt whose turn has ended whether work followed it. */
  #judge(
    memory: MemoryRow,
    typed: readonly EventRow[],
    doings: SessionDoings | null,
    f: KeepFacts,
  ): void {
    typed.forEach((event, i) => {
      const data = eventData(event);
      if (data.worked !== undefined || typeof data.failed === 'string') return;
      const until = typed[i + 1]?.at ?? Number.POSITIVE_INFINITY;
      if (until === Number.POSITIVE_INFINITY && (f.endedAt ?? 0) <= event.at) return;
      // One the computer or the server broke off says nothing about the session.
      const worked =
        until === Number.POSITIVE_INFINITY && f.error === 'cut'
          ? null
          : this.#worked(memory, doings, event.at, until);
      noteEvent(this.#db, event, { worked });
      event.data = JSON.stringify({ ...data, worked });
    });
  }

  /** An edit, a commit, a push, a helper started, a record on the card or a step done with its proof. */
  #worked(memory: MemoryRow, doings: SessionDoings | null, from: number, to: number): boolean {
    const during = (at: number | null) => at !== null && at >= from && at < to;
    const called = (doings?.calls ?? []).some(
      (c) =>
        during(c.at) &&
        !c.failed &&
        (WORKS.has(c.name) || (c.name === 'Bash' && WORK_COMMANDS.test(c.target ?? ''))),
    );
    if (called || provenSince(this.#db, memory.id, from)) return true;
    return this.#db
      .select({ at: t.workRecords.createdAt, by: t.workRecords.createdBy })
      .from(t.workRecords)
      .where(eq(t.workRecords.sessionId, memory.sessionId ?? ''))
      .all()
      .some((r) => r.by === 'agent' && during(r.at));
  }

  #left(memory: MemoryRow, now: number): Left {
    const db = this.#db;
    const sessionId = memory.sessionId ?? '';
    const criteria = (recordsOfKinds(db, [sessionId], ['criterion']).get(sessionId) ?? [])
      .filter((r) => r.closedAt === null)
      .map((r) => ({ ref: refOf(r), text: r.text }));
    // Asked once about its criteria, until its steps or its owner's words change.
    const since = Math.max(
      queueChangedAt(db, memory.id),
      eventsOf(db, memory.id, ['owner'], { last: 1 })[0]?.at ?? 0,
    );
    const asked = eventsOf(db, memory.id, ['nudge'], { since }).some(
      (e) => eventData(e).left === 'criterion',
    );
    return workLeft(openItems(db, memory, now), {
      criteria,
      questions: openQuestionCounts(db, [sessionId]).get(sessionId) ?? 0,
      asked,
    });
  }

  /**
   * How the session's own compactions went: the failed ones since `from`, and whether one happened
   * after `stood`. One whose process is gone counts as failed.
   */
  #compaction(
    sessionId: string,
    now: number,
    from: number,
    stood: number,
  ): KeepFacts['compaction'] {
    const requests = listRequests(this.#db, sessionId, 8).filter(
      (r) => r.state !== 'cancelled' && r.state !== 'asked',
    );
    const last = requests.at(-1);
    if (!last) return 'none';
    if (last.state === 'waiting' || last.state === 'compacting') {
      const runs = last.pid !== null && pidAlive(last.pid);
      if (runs || now - last.updatedAt < RUN_LOST_MS) return 'under-way';
      updateRequest(
        this.#db,
        last.id,
        { state: 'failed', reason: 'its run ended', pid: null },
        now,
      );
      last.state = 'failed';
    }
    if (last.state !== 'failed') return (last.compactedAt ?? 0) > stood ? 'done' : 'none';
    let failed = 0;
    for (const r of [...requests].reverse()) {
      if (r.state !== 'failed' || r.createdAt < from) break;
      failed++;
    }
    if (failed >= FAILED_COMPACTIONS) return 'failed';
    const fresh = now - last.createdAt < HANDOFF_FRESH_MS && last.handoff !== null;
    return failed > 0 && fresh ? 'again' : 'none';
  }

  // ---------------------------------------------------------------- what is done

  async #act(
    seen: Seen,
    now: number,
    typed: boolean,
  ): Promise<{ changed: boolean; typed: boolean }> {
    const { memory, facts: f } = seen;
    const db = this.#db;
    this.#ownerCame(seen, now);
    const verdict = decideKeep(f);
    const word = wordAfter(f, verdict);
    // Nothing is typed on the way of a session that starts another: one prompt a tick for all.
    const types = TYPES.includes(verdict.do);
    if (types && typed) return { changed: false, typed: false };
    const look = verdict.do === 'look';
    const team = types ? teamHolds(db).get(seen.row.id) : undefined;
    const held = types ? mayNudge(f, this.#plan, look ? 'look-back' : 'nudge', team) : null;
    if (held && look) {
      // It waits; what else there is to do for the session is decided without it.
      f.look = NO_LOOK;
      return this.#act(seen, now, typed);
    }
    this.#countIdle(memory, idles(f, verdict), now);
    if (held) {
      const changed = setWord(db, memory, 'waiting', held.why, now);
      if (held.hold) this.#tellHeld(seen, held.hold, changed, now);
      return { changed, typed: false };
    }
    let changed = word ? setWord(db, memory, word.word, word.why, now) : false;
    if (verdict.do === 'stop') {
      if (changed) await this.#stop(seen, verdict.why, now);
      return { changed, typed: false };
    }
    if (f.was.word === 'stopped' && verdict.do === 'nothing') {
      return { changed: (await this.#sleepOnceStopped(seen, now)) || changed, typed: false };
    }
    if (verdict.do === 'go') {
      if (changed) addEvent(db, memory.id, 'went-on', { at: now, why: f.was.why });
      return { changed, typed: false };
    }
    if (verdict.do === 'compact') {
      changed = this.#compactAgain(seen, now) || changed;
      return { changed, typed: true };
    }
    if (verdict.do === 'compact-now') {
      changed = this.#compactNow(seen, now) || changed;
      return { changed, typed: true };
    }
    if (verdict.do === 'hand-off') {
      const did = this.#type(seen, 'hand-off', handOffText(f.left), now, { item: null });
      return { changed: did || changed, typed: did };
    }
    if (verdict.do === 'look') {
      const did = this.#lookBack(seen, verdict.why, now);
      return { changed: did || changed, typed: did };
    }
    if (verdict.do === 'nudge' || verdict.do === 'check-in') {
      const lost = this.#lost(seen);
      const notes = await this.#notes(seen, now, lost);
      const text =
        verdict.do === 'check-in'
          ? checkInText(f.background, notes)
          : nudgeText(f.left, { n: f.nudges.today + 1, max: f.nudges.max }, notes);
      const item = f.left.kind === 'next' ? f.left.item.ref : null;
      const did = this.#type(seen, verdict.do, text, now, {
        item,
        left: f.left.kind,
        lost: lost.map((b) => b.id),
      });
      return { changed: did || changed, typed: did };
    }
    return { changed, typed: false };
  }

  /** Writes down how long it was idle with a step left, in one row a spell, for the score. */
  #countIdle(memory: MemoryRow, idle: boolean, now: number): void {
    const spell = this.#idling.get(memory.id);
    // A gap in the ticks (a sleep, a restart) was no idling of the session's.
    if (spell && now - spell.upTo <= IDLE_GAP_MS) {
      spell.upTo = now;
      if (idle && now - spell.from < IDLE_ROW_MS) return;
    }
    if (spell && spell.upTo > spell.from) {
      addEvent(this.#db, memory.id, 'idle', {
        at: spell.upTo,
        data: { ms: spell.upTo - spell.from },
      });
    }
    if (idle) this.#idling.set(memory.id, { from: now, upTo: now });
    else this.#idling.delete(memory.id);
  }

  /** Once an hour: the finished days of its score are kept, whatever becomes of their rows. */
  #keepDays(memory: MemoryRow, now: number): void {
    const hour = Math.floor(now / HOUR);
    if (this.#kept.get(memory.id) === hour) return;
    this.#kept.set(memory.id, hour);
    keepDays(this.#db, memory, now);
  }

  /** Once a day, also for one that is paused or asleep now: what it did since the last one. */
  #digest(memory: MemoryRow, row: HostedRow | null, hour: string, now: number): boolean {
    const db = this.#db;
    const from = digestDue(db, memory, hour, now);
    if (from === null) return false;
    const sessionId = memory.sessionId ?? '';
    const ids = hostedIdsOf(db, sessionId);
    const total = hasOpenRun(db, ids) ? this.#total(sessionId) : null;
    const digest = digestOf(db, memory, {
      title: row?.title ?? getSession(db, sessionId)?.name ?? 'A session',
      from,
      spentUsd: ownSpend(db, ids, from, total),
      now,
    });
    noteDigest(db, memory.id, { from, digest, now });
    if (!digest) return false;
    raiseNotification(
      db,
      {
        kind: 'long-digest',
        title: digest.title,
        body: digest.body,
        key: `long-digest:${memory.id}:${now}`,
        about: getSession(db, sessionId) ? { type: 'session', id: sessionId } : null,
      },
      { now },
    );
    return true;
  }

  /** The same of each routine whose runs share a memory: what they learned, each with Undo. */
  #routineDigests(now: number): boolean {
    const db = this.#db;
    const { digestAt } = longLimits(getSettings(db));
    let told = false;
    for (const memory of routineMemories(db)) {
      const from = digestDue(db, memory, digestAt, now);
      if (from === null || !memory.routineId) continue;
      const title = memoryName(db, memory.id) ?? 'A routine';
      const digest = routineDigestOf(db, memory, { title, from, now });
      noteDigest(db, memory.id, { from, digest, now });
      if (!digest) continue;
      raiseNotification(
        db,
        {
          kind: 'long-digest',
          title: digest.title,
          body: digest.body,
          key: `long-digest:${memory.id}:${now}`,
          about: { type: 'routine', id: memory.routineId },
        },
        { now },
      );
      told = true;
    }
    return told;
  }

  #title({ row, sessionId }: Seen): string {
    return row.title ?? getSession(this.#db, sessionId)?.name ?? 'a session';
  }

  /** What the gate holds is told once: a load for all that waits, the plan's share for each session. */
  #tellHeld(seen: Seen, hold: StartHold, changed: boolean, now: number): void {
    const { memory, sessionId } = seen;
    const db = this.#db;
    const title = this.#title(seen);
    if (hold.why === 'load') {
      tellHeld(db, hold, `the long-living session ${title}`);
      return;
    }
    if (!changed || hold.why === 'team-paused') return;
    const { until } = hold;
    try {
      raiseNotification(
        db,
        {
          kind: 'plan-held',
          title: `Waits for your plan’s limits: ${title}`,
          body: `This long-living session has work left and waits: ${heldWhy(hold.plan)}. ${
            until === null
              ? 'It goes on by itself once the plan has room again.'
              : `It goes on by itself at ${resetClock(until, now, timePrefs(getSettings(db)))}.`
          }\n\nA prompt of yours does not wait. How much is kept is in Settings, Scheduling (planKeepFrom).`,
          key: `plan-held:long:${memory.id}:${until === null ? 'open' : Math.round(until / HOUR)}`,
          about: getSession(db, sessionId) ? { type: 'session', id: sessionId } : null,
        },
        { once: true },
      );
    } catch (error) {
      console.error(error);
    }
  }

  /** The owner wrote to it: what it spends from here on is theirs. */
  #ownerCame({ sessionId, hostedIds, facts, row }: Seen, now: number): void {
    const run = openNudge(this.#db, hostedIds);
    if (!run || facts.ownerAt <= (run.startedAt ?? now)) return;
    endRuns(this.#db, run.hostedId ?? row.id, now, 'owner', this.#total(sessionId));
  }

  /** Asks for a look back on all that was recorded since the last one. */
  #lookBack(seen: Seen, why: LookWhy, now: number): boolean {
    const db = this.#db;
    const { memory } = seen;
    const facts = newsOf(db, memory.id);
    if (facts.length === 0) return false;
    const since = looksOf(db, memory.id, 0, 5).at(-1)?.row.at ?? memory.modeAt;
    // The day's last one shows the session how its weeks compare.
    const score = why === 'day' ? scoreLine(scoreOf(db, memory, now)).slice(0, SCORE_MAX) : null;
    const text = lookText(db, memory.id, facts, { since, now, score });
    return this.#type(
      seen,
      'look-back',
      text,
      now,
      { item: null },
      (run) => startLook(db, memory.id, why, facts, now, { run }).row,
    );
  }

  /** Its helpers that ended without finishing. */
  #ended(doings: SessionDoings | null, row: HostedRow): { id: string; label: string }[] {
    // What ran in the process before this one ended with it.
    const since = liveRecordOf(row, this.#live())?.startedAt ?? row.startedAt ?? 0;
    return (doings?.background ?? [])
      .filter((b) => b.kind === 'subagent' || b.kind === 'teammate' || b.kind === 'workflow')
      .filter(
        (b) =>
          b.state === 'failed' ||
          b.state === 'stopped' ||
          (b.state === 'running' && b.startedAt !== null && b.startedAt < since),
      )
      .map((b) => ({ id: b.id, label: b.label.slice(0, 80) }));
  }

  /** Those it was not told of yet. */
  #lost({ sessionId, row, facts, memory }: Seen): { id: string; label: string }[] {
    const doings = this.#doings(sessionId, row.cwd, {
      running: facts.session.running,
      waitingFor: null,
    });
    const told = new Set(
      eventsOf(this.#db, memory.id, ['nudge', 'check-in'], { last: 20 }).flatMap((e) => {
        const { lost } = eventData(e);
        return Array.isArray(lost) ? lost : [];
      }),
    );
    return this.#ended(doings, row)
      .filter((b) => !told.has(b.id))
      .slice(0, 5);
  }

  async #notes(seen: Seen, now: number, lost: readonly { label: string }[]): Promise<NudgeNotes> {
    const { facts: f } = seen;
    const prefs = timePrefs(getSettings(this.#db));
    const gap = asleepSince(this.#db, f.endedAt ?? now).at(-1);
    const power = await this.#power().catch(() => 'unknown' as const);
    return {
      cut: f.error === 'cut',
      slept: gap ? { from: clockText(gap.from, prefs), to: clockText(gap.to, prefs) } : null,
      lost: lost.map((b) => b.label),
      battery: power === 'battery',
      nearBudget: f.spend.usd >= 0.8 * f.spend.dayUsd,
    };
  }

  /** Asks for the compaction that did not happen again, from the handoff it left. */
  #compactAgain({ memory, sessionId, row }: Seen, now: number): boolean {
    const last = listRequests(this.#db, sessionId, 1).at(-1);
    if (!last) return false;
    const request = createRequest(
      this.#db,
      sessionId,
      {
        focus: last.focus,
        continueAfter: true,
        handoff: last.handoff,
        itemId: last.itemId,
        host: 'vitrine',
        target: row.id,
        tokens: last.tokens,
        cwd: row.cwd,
      },
      now,
    );
    if (!request) return false;
    addEvent(this.#db, memory.id, 'compact', { at: now, why: last.reason });
    this.#compact(request, row.cwd);
    return true;
  }

  /**
   * Compacts a session that was reminded and asked and did not, by the run `vitrine compact` starts:
   * it types /compact with the next step as the focus, and has it go on after. Its last handoff comes
   * back from the store then, whatever file it stands in.
   */
  #compactNow({ memory, sessionId, row, view, facts: f }: Seen, now: number): boolean {
    const request = createRequest(
      this.#db,
      sessionId,
      {
        focus: compactFocus(f.left),
        continueAfter: true,
        handoff: statesOf(this.#db, memory.id, 1)[0]?.path ?? null,
        itemId: null,
        host: 'vitrine',
        target: row.id,
        tokens: view.context?.tokens ?? null,
        cwd: row.cwd,
      },
      now,
    );
    if (!request) return false;
    addEvent(this.#db, memory.id, 'compact', { at: now, why: 'its context is full' });
    this.#compact(request, row.cwd);
    return true;
  }

  // ---------------------------------------------------------------- typing

  /** Types one of its prompts once its entry is claimed. False when it was typed before. */
  #type(
    seen: Seen,
    kind: 'nudge' | 'check-in' | 'hand-off' | 'last-word' | 'look-back',
    text: string,
    now: number,
    about: { item: string | null; left?: string; lost?: string[] },
    /** Writes its event in place of the usual one. */
    note?: (run: string) => EventRow,
  ): boolean {
    const { memory, row, sessionId, facts: f } = seen;
    const db = this.#db;
    const run = atomic(db, () => {
      const entry = createNudge(
        db,
        {
          memoryId: memory.id,
          hostedId: row.id,
          sessionId,
          after: `${f.endedAt ?? 0}:${f.nudges.lastAt ?? 0}:${kind}`,
          note: about.item ?? kind,
        },
        now,
      );
      if (!entry) return null;
      return deliver(
        db,
        entry,
        {
          firedAt: now,
          outcome: 'fired',
          chain: 0,
          hostedId: row.id,
          sessionId,
          tokens: seen.view.context?.tokens ?? null,
          spendBase: this.#total(sessionId),
          startedAt: now,
        },
        ['active'],
        now,
      );
    });
    if (!run) return false;
    const { item, left, lost = [] } = about;
    const event =
      note?.(run.id) ??
      addEvent(db, memory.id, kind, {
        at: now,
        item,
        data: { run: run.id, ...(left ? { left } : {}), ...(lost.length > 0 ? { lost } : {}) },
      });
    const typing = (async () => {
      try {
        await this.#daemon.prompt(row.id, text);
        if (hasTerminal(row)) await this.#submitted(row.id);
      } catch (error) {
        const failed = (error instanceof Error ? error.message : String(error)).slice(0, 300);
        updateRun(db, run.id, {
          outcome: 'failed',
          why: failed,
          endedAt: now,
          spendEnd: run.spendBase,
        });
        noteEvent(db, event, { failed });
      }
    })()
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        this.#inflight.delete(memory.id);
        this.#notify([sessionId]);
      });
    this.#inflight.set(memory.id, typing);
    return true;
  }

  /**
   * Right after a resume Claude Code may take a prompt's Enter as part of the text: when the box still
   * holds this prompt a moment later, Enter is pressed once. Several lines show as one mark there.
   */
  async #submitted(id: string): Promise<void> {
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(this.#settleMs);
      const draft = (await this.#daemon.read(id).catch(() => ({ draft: null }))).draft;
      if (!draft?.includes(KEEP_MARK) && !/^\[Pasted text\b/.test(draft ?? '')) return;
      if (i === 1) await this.#daemon.send(id, '\r').catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------- stopping

  /** Told once in the Inbox. With its cache warm and work since its last handoff, it writes that first. */
  async #stop(seen: Seen, why: StopWhy, now: number): Promise<void> {
    const { memory, sessionId, facts: f, end } = seen;
    const db = this.#db;
    const item = f.left.kind === 'owner' ? (f.left.items[0] ?? null) : null;
    addEvent(db, memory.id, 'stopped', { at: now, why, item: item?.ref ?? null });
    // Of its own making: what it has to learn from.
    if (why === 'no-progress' || why === 'failure' || why === 'compaction') {
      addFact(db, memory.id, 'held-up', {
        key: String(now),
        at: now,
        text: `Vitrine stopped you: ${STOP_WORDS[why]}`,
        about: '',
      });
    }
    const failed = eventsOf(db, memory.id, ['nudge', 'check-in'], { last: 1 })
      .map((e) => eventData(e).failed)
      .find((x): x is string => typeof x === 'string');
    const words = stopWords(why, {
      left: f.left,
      spend: f.spend,
      pace: f.pace,
      error: failed ?? null,
      terminal: hasTerminal(seen.row),
    });
    try {
      raiseNotification(db, {
        kind: 'long-stopped',
        title: stopTitle(this.#title(seen)),
        body: words,
        key: `long-stopped:${memory.id}`,
        about: getSession(db, sessionId) ? { type: 'session', id: sessionId } : null,
      });
    } catch (error) {
      console.error(error);
    }
    if (!['owner', 'week', 'no-progress', 'failure'].includes(why)) return;
    const state = statesOf(db, memory.id, 1)[0]?.at ?? 0;
    if (!f.session.running || end.error !== null || state >= (f.endedAt ?? 0)) return;
    if (!this.#warm(seen)) return;
    if (mayNudge(f, this.#plan, 'nudge', teamHolds(db).get(seen.row.id)) === null)
      this.#type(seen, 'last-word', lastWordText(words), now, { item: null });
  }

  /** A stopped session sleeps once its last turn has ended, unless its owner is there. */
  async #sleepOnceStopped({ row, facts: f, hostedIds, sessionId, memory }: Seen, now: number) {
    const { session: s } = f;
    if (!s.running || s.status !== 'idle' || s.draft || row.keepAwake === 1) return false;
    if (f.hereAt > f.was.at || (row.lastAttachedAt ?? 0) > f.was.at || f.background > 0)
      return false;
    if (now - f.was.at < NUDGE_AFTER_MS || (f.endedAt !== null && now - f.endedAt < NUDGE_AFTER_MS))
      return false;
    // Not the same memory twice: something may have changed it since the tick began.
    if (getMemory(this.#db, memory.id)?.state !== 'stopped') return false;
    const run = openNudge(this.#db, hostedIds);
    if (run) endRuns(this.#db, run.hostedId ?? row.id, now, 'stopped', this.#total(sessionId));
    await this.#daemon.stop(row.id);
    markSlept(this.#db, row.id, 'idle', now);
    return true;
  }
}
