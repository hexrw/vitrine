// Carrying on after the Mac slept (docs/scheduling.md, "After the Mac slept"), driven by the
// scheduler's tick (src/server/scheduler.ts calls `tick` with its clock and whether the clock has
// settled since its last gap). Claude Code does not carry on a response the Mac's sleep cut: it
// writes one API error entry and the session waits. On a settled tick this looks at the end of the
// transcript of each hosted session that runs, only when the file changed since its last
// look (a stat per session per tick; the end read again from the transcript's tail otherwise), and
// for a session that stopped so, by the setting `afterSleep`, types one prompt through the daemon's
// one-at-a-time queue (`prompt`), holds it for the owner's Carry on with one Inbox notice, or waits
// for the next tick. The decisions are plain functions (src/core/after-sleep.ts); the clock, the
// daemon, the spend and the transcripts are injected, so tests drive it with a fake daemon.
import { statSync } from 'node:fs';
import {
  AFTER_GAP_MS,
  afterSleepChoice,
  CARRY_ON_MARK,
  type CacheReading,
  cacheNow,
  carryOnPrompt,
  decideCarryOn,
  endEntries,
  heldWords,
  type SleepStop,
  STOP_FRESH_MS,
  sleepStop,
} from '../core/after-sleep.ts';
import {
  asleepSince,
  automaticSince,
  carryOnId,
  carryOnPayload,
  carryOnViewOf,
  createCarryOn,
  getCarryOn,
  heldCarryOns,
} from '../core/after-sleep-store.ts';
import { transcriptCache } from '../core/cache.ts';
import { readContext, tail } from '../core/compact.ts';
import type { Db } from '../core/db.ts';
import { getHosted, type HostedRow, hasTerminal, listHosted } from '../core/hosted.ts';
import { withBoardFacts } from '../core/hosted-rows.ts';
import { raiseNotification } from '../core/inbox.ts';
import { locateTranscript } from '../core/indexer.ts';
import { timePrefs } from '../core/reminders.ts';
import { sayHere } from '../core/say.ts';
import { DAY, type Gap, MINUTE, wakeLimits } from '../core/schedule.ts';
import {
  cancelEntry,
  deliver,
  moveEntry,
  openRuns,
  runsSince,
  type ScheduleRow,
  updateRun,
} from '../core/schedule-store.ts';
import { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { mayStartByItself, type PlanAsk } from '../core/start-gate.ts';
import { tellHeld } from '../core/start-held.ts';
import { getSession } from '../core/store.ts';
import { withLifecycle } from '../daemon/archive.ts';
import { DaemonUnavailable } from '../daemon/client.ts';
import { clockText } from '../shared/time-format.ts';
import type { CarryOnView, HostedSession } from '../shared/types.ts';
import { levelOf, loadKept } from './limits.ts';
import { storedPlan } from './plan-gate.ts';
import { daemonCalls, type SchedulerDaemon, sessionSpendUsd, testClock } from './scheduler.ts';

export interface AfterSleepOptions {
  db: Db;
  /** Tells the pages something changed (the hub). */
  notify: (sessions?: readonly string[]) => void;
  daemon?: SchedulerDaemon;
  /** The clock; default the scheduler's (Date.now plus the test clock's offset). */
  now?: () => number;
  /** A Claude session's spend so far at list price; default the scheduler's reading. */
  spend?: (sessionId: string) => number;
  /** Claude Code's live session files. */
  live?: typeof readLive;
  /** Where a Claude session's transcript is; default the indexer's lookup. */
  transcript?: (sessionId: string, cwd: string | null) => string | null;
  /** How long to look again whether the typed prompt was submitted (1 s; tests shorten it). */
  settleMs?: number;
  /** The rest of scheduled work, from the scheduler: today's spend, routine runs working now. */
  others?: { daySpent(now: number): number; routinesRunning(): number };
  /** A plan limit is hit for the account now; default from the plan limits Vitrine read last. */
  limitHit?: (now: number) => boolean;
  /** What the plan's limits say to the gate; default from those the store keeps. */
  plan?: PlanAsk;
}

/** What one look at a transcript's end found, kept until the file changes. */
interface Look {
  sessionId: string;
  path: string | null;
  /** When the path was last looked for, while there was none. */
  soughtAt: number;
  size: number;
  mtime: number;
  stop: SleepStop | null;
}

/** The end read first, and at most, for the last turn of the main chain. */
const FIRST_READ = 64 << 10;
const LAST_READ = 1 << 20;
/** A transcript not found yet is looked for again after this. */
const SEEK_AGAIN_MS = MINUTE;
/** A plan limit read with no reset time holds for this long after it was read. */
const LIMIT_HOLDS_MS = 5 * 60 * MINUTE;

/**
 * A transcript's end as entries, from the last turn of its main chain on (endEntries): the last
 * 64 KB, and up to 1 MB when that holds no turn. Empty when it cannot be read.
 */
export function transcriptEnd(path: string): unknown[] {
  let read = tail(path, FIRST_READ);
  let entries = read ? endEntries(read.text.toString('utf8'), read.whole) : [];
  if (entries.length === 0 && read && !read.whole) {
    read = tail(path, LAST_READ);
    entries = read ? endEntries(read.text.toString('utf8'), read.whole) : [];
  }
  return entries;
}

/** A plan limit is hit now, by the last reading of the active account (src/server/limits.ts). */
export function planLimitHit(db: Db, now: number): boolean {
  const kept = loadKept(db);
  const limits = kept.accounts.find((a) => a.key === kept.active)?.limits ?? kept.limits;
  if (!limits) return false;
  return limits.windows.some(
    (w) =>
      levelOf(w, 0) === 'reached' &&
      (w.resetsAt ?? (w.readAt ?? limits.readAt) + LIMIT_HOLDS_MS) > now,
  );
}

export class AfterSleep {
  readonly #db: Db;
  readonly #notify: AfterSleepOptions['notify'];
  readonly #daemon: SchedulerDaemon;
  readonly #now: () => number;
  readonly #spend: (sessionId: string) => number;
  readonly #live: typeof readLive;
  readonly #transcript: (sessionId: string, cwd: string | null) => string | null;
  readonly #settleMs: number;
  readonly #others: NonNullable<AfterSleepOptions['others']>;
  readonly #limitHit: (now: number) => boolean;
  readonly #plan: PlanAsk;
  /** The last look at each hosted session's transcript, by its record id. */
  readonly #looks = new Map<string, Look>();
  /** Prompts being typed now, by hosted session. */
  readonly #inflight = new Map<string, Promise<void>>();

  constructor(options: AfterSleepOptions) {
    this.#db = options.db;
    this.#notify = options.notify;
    this.#daemon = options.daemon ?? daemonCalls();
    this.#now = options.now ?? testClock();
    this.#spend = options.spend ?? ((sid) => sessionSpendUsd(options.db, sid, this.#now()));
    this.#live = options.live ?? readLive;
    this.#transcript = options.transcript ?? locateTranscript;
    this.#settleMs = options.settleMs ?? 1000;
    this.#others = options.others ?? { daySpent: () => 0, routinesRunning: () => 0 };
    this.#limitHit = options.limitHit ?? ((now) => planLimitHit(options.db, now));
    this.#plan = options.plan ?? storedPlan(options.db);
  }

  /** How many sessions' transcript ends are kept in memory (tests). */
  get looked(): number {
    return this.#looks.size;
  }

  /** Waits for the prompts being typed now (tests, and stopping). */
  async settle(): Promise<void> {
    await Promise.allSettled([...this.#inflight.values()]);
  }

  /**
   * One tick of the scheduler's clock. Nothing on the tick that saw a gap (after a dark wake the
   * Mac may sleep again within seconds) or with the setting off. Returns whether anything changed.
   */
  async tick(now: number, settled: boolean): Promise<boolean> {
    if (!settled) return false;
    const settings = getSettings(this.#db);
    const choice = afterSleepChoice(settings);
    if (choice === 'off') return false;
    const rows = listHosted(this.#db).filter(
      (r) => r.state === 'running' && r.archivedAt === null && r.claudeSessionId,
    );
    // The looks of sessions that no longer run (asleep, archived, removed) are dropped: a session
    // that runs again is read afresh.
    const running = new Set(rows.map((r) => r.id));
    for (const id of this.#looks.keys()) if (!running.has(id)) this.#looks.delete(id);
    let gaps: Gap[] | null = null;
    const gapsNow = () => {
      gaps ??= asleepSince(this.#db, now - STOP_FRESH_MS - AFTER_GAP_MS);
      return gaps;
    };
    const found: { row: HostedRow; stop: SleepStop }[] = [];
    for (const row of rows) {
      const stop = this.#look(row, now, gapsNow);
      if (!stop || this.#inflight.has(row.id)) continue;
      if (getCarryOn(this.#db, carryOnId(row.id, stop.key))) continue;
      found.push({ row, stop });
    }
    let changed = this.#tidy(now);
    if (found.length === 0) return changed;

    let views: HostedSession[];
    try {
      views = withLifecycle(this.#db, await this.#daemon.list());
    } catch (error) {
      if (error instanceof DaemonUnavailable) return changed;
      throw error;
    }
    const byId = new Map(views.map((v) => [v.id, v]));
    const wanted = found.flatMap((f) => {
      const v = byId.get(f.row.id);
      return v ? [v] : [];
    });
    const facts = new Map(withBoardFacts(this.#db, wanted, now, this.#live).map((v) => [v.id, v]));
    const limits = wakeLimits(settings);
    const recent = runsSince(this.#db, now - 10 * MINUTE).length;
    const working = openRuns(this.#db).filter(
      (r) => r.hostedId && byId.get(r.hostedId)?.status === 'busy',
    ).length;
    let started = 0;
    const gate = mayStartByItself('carry-on', now, this.#plan);
    // The plan's kept share waits as a limit that is hit does.
    const kept = gate?.why === 'plan-share';
    for (const { row, stop } of found) {
      const view = facts.get(row.id) ?? byId.get(row.id);
      if (view?.state !== 'running') continue;
      const status = view.status && view.status !== 'ended' ? view.status : null;
      let draft: boolean | null = null;
      if (status === 'idle') {
        draft =
          hasTerminal(row) &&
          !!(await this.#daemon.read(row.id).catch(() => ({ draft: null }))).draft;
      }
      const ready = status === 'idle' && !draft;
      const reading = ready ? this.#reading(row, now) : null;
      const verdict = decideCarryOn({
        choice,
        stop,
        now,
        settled,
        cache: reading?.cache ?? { warm: false, coldUsd: null },
        limits,
        session: { elsewhere: view.liveElsewhere === true, status, draft },
        lastDay: automaticSince(this.#db, row.id, now - DAY),
        limitHit: ready ? kept || this.#limitHitSafe(now) : false,
        daySpent: ready ? this.#others.daySpent(now) : 0,
        runningNow: working + this.#others.routinesRunning(),
        startedLast10: recent + started,
        gate: kept ? null : (gate?.why ?? null),
      });
      if (gate?.why === 'load' && verdict.do === 'wait' && verdict.why === gate.why) {
        tellHeld(this.#db, gate, `carrying on “${row.title || 'a session'}”`);
      }
      if (verdict.do === 'none' || verdict.do === 'wait') continue;
      const payload = {
        stopKey: stop.key,
        stopAt: stop.at,
        apiError: stop.apiError,
        tokens: reading?.tokens ?? null,
        coldUsd: reading?.cache.coldUsd ?? null,
        model: reading?.model ?? null,
      };
      const sid = view.claudeSessionId ?? row.claudeSessionId;
      if (verdict.do === 'hold') {
        const entry = createCarryOn(
          this.#db,
          { hostedId: row.id, sessionId: sid, state: 'held', why: verdict.why, payload },
          now,
        );
        if (entry) this.#raiseHeld(entry, row, verdict.why);
        changed = true;
        continue;
      }
      const entry = createCarryOn(
        this.#db,
        { hostedId: row.id, sessionId: sid, state: 'active', why: null, payload },
        now,
      );
      if (!entry) continue;
      started++;
      changed = true;
      this.#track(
        row.id,
        this.#carry(entry, row, view, now, 'clock', ['active'], verdict.warm, reading?.tokens),
      );
    }
    return changed;
  }

  // ---------------------------------------------------------------- the transcript's end

  /** The stop the session's transcript ends with, read again only when the file changed. */
  #look(row: HostedRow, now: number, gaps: () => Gap[]): SleepStop | null {
    const sid = row.claudeSessionId ?? '';
    let look = this.#looks.get(row.id);
    if (!look || look.sessionId !== sid) {
      look = { sessionId: sid, path: null, soughtAt: 0, size: -1, mtime: -1, stop: null };
      this.#looks.set(row.id, look);
    }
    if (!look.path && now - look.soughtAt >= SEEK_AGAIN_MS) {
      look.soughtAt = now;
      look.path = this.#transcriptSafe(sid, row.cwd);
    }
    if (!look.path) return null;
    let size: number;
    let mtime: number;
    try {
      const st = statSync(look.path);
      size = st.size;
      mtime = st.mtimeMs;
    } catch {
      look.path = null;
      look.stop = null;
      return null;
    }
    if (size === look.size && mtime === look.mtime) return look.stop;
    look.size = size;
    look.mtime = mtime;
    look.stop = null;
    look.stop = sleepStop(transcriptEnd(look.path), gaps(), !hasTerminal(row));
    return look.stop;
  }

  #transcriptSafe(sid: string, cwd: string | null): string | null {
    try {
      return this.#transcript(sid, cwd);
    } catch {
      return null;
    }
  }

  /**
   * The context and the cache now, from the transcript's own end as the wake-up plan reads them:
   * the context (readContext), the cache's lifetime and last request (transcriptCache, which
   * counts no synthetic entry such as the error), alive or not by wakePlan (cacheNow).
   */
  #reading(
    row: HostedRow,
    now: number,
  ): { cache: CacheReading; tokens: number | null; model: string | null } {
    const sid = row.claudeSessionId ?? '';
    const path = this.#looks.get(row.id)?.path ?? this.#transcriptSafe(sid, row.cwd);
    const cache = transcriptCache(path);
    const context = readContext(path);
    return {
      cache: cacheNow({
        now,
        refreshedAt: cache?.refreshedAt ?? null,
        lifetimeMs: cache?.lifetimeMs ?? null,
        tokens: context?.tokens ?? null,
        model: context?.model ?? null,
      }),
      tokens: context?.tokens ?? null,
      model: context?.model ?? null,
    };
  }

  #limitHitSafe(now: number): boolean {
    try {
      return this.#limitHit(now);
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- held ones

  /**
   * Cancels a held carry-on whose session was archived or removed, or whose transcript no longer
   * ends with its stop (the owner typed since).
   */
  #tidy(now: number): boolean {
    let changed = false;
    for (const entry of heldCarryOns(this.#db)) {
      const row = entry.targetId ? getHosted(this.#db, entry.targetId) : null;
      const why = !row ? 'gone' : row.archivedAt !== null ? 'archived' : null;
      if (why) {
        changed = cancelEntry(this.#db, entry.id, 'vitrine', why, now) || changed;
        continue;
      }
      const look = row ? this.#looks.get(row.id) : undefined;
      if (!look || look.size < 0 || look.sessionId !== row?.claudeSessionId) continue;
      if (look.stop?.key === carryOnPayload(entry).stopKey) continue;
      changed = cancelEntry(this.#db, entry.id, 'owner', 'owner', now) || changed;
    }
    return changed;
  }

  #raiseHeld(entry: ScheduleRow, row: HostedRow, why: string): void {
    const p = carryOnPayload(entry);
    const sid = entry.sessionId;
    try {
      // The stop's time by the install's Clock setting, as a reminder's notice writes its time.
      const prefs = timePrefs(getSettings(this.#db));
      const words = heldWords(
        why,
        { stoppedAt: p.stopAt, tokens: p.tokens, coldUsd: p.coldUsd },
        (ms) => clockText(ms, prefs),
      );
      raiseNotification(this.#db, {
        kind: 'after-sleep',
        title: `${sayHere('Not carried on after the Mac slept')}: ${row.title ?? 'a session'}`,
        body: `${words}\n\nCarry on from the session’s page (Scheduled).`,
        key: `after-sleep:${row.id}`,
        about: sid && getSession(this.#db, sid) ? { type: 'session', id: sid } : null,
      });
    } catch (error) {
      console.error(error);
    }
  }

  // ---------------------------------------------------------------- typing

  #track(hostedId: string, work: Promise<unknown>): void {
    const done = work
      .then(() => undefined)
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        this.#inflight.delete(hostedId);
        this.#notify();
      });
    this.#inflight.set(hostedId, done);
  }

  /**
   * Types the prompt once the entry is claimed (moved to done with its run, in one transaction);
   * a failure holds it for the owner. The run records what a wake-up's does: when, the context read
   * again, the cache then, the spend baseline. False when something else claimed it first.
   */
  async #carry(
    entry: ScheduleRow,
    row: HostedRow,
    view: HostedSession,
    now: number,
    by: 'clock' | 'owner',
    from: readonly ('active' | 'held')[],
    warm: boolean,
    tokens: number | null | undefined,
  ): Promise<HostedSession | null | false> {
    const sid = view.claudeSessionId ?? row.claudeSessionId;
    const p = carryOnPayload(entry);
    const run = deliver(
      this.#db,
      entry,
      {
        firedAt: now,
        outcome: 'fired',
        why: by === 'owner' ? 'owner' : null,
        chain: 0,
        hostedId: row.id,
        sessionId: sid,
        tokens: tokens ?? p.tokens,
        cache: warm ? 'warm' : 'gone',
        spendBase: sid ? this.#spendSafe(sid) : null,
      },
      from,
      now,
    );
    if (!run) return false;
    try {
      const after = await this.#daemon.prompt(row.id, carryOnPrompt(p.stopAt));
      updateRun(this.#db, run.id, { startedAt: this.#now() });
      if (hasTerminal(row)) await this.#submitted(row.id);
      return after;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      updateRun(this.#db, run.id, { outcome: 'failed', why: message.slice(0, 300) });
      moveEntry(this.#db, entry.id, ['done'], 'held', { why: 'failed' }, now);
      this.#raiseHeld(entry, row, 'failed');
      if (by === 'owner') throw error;
      return null;
    }
  }

  /**
   * The wake-ups' Enter fix-up: right after a resume Claude Code may take the prompt's Enter as
   * typed text, leaving it in the box. When the box still holds the marker a moment later, Enter is
   * pressed once.
   */
  async #submitted(id: string): Promise<void> {
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(this.#settleMs);
      const draft = (await this.#daemon.read(id).catch(() => ({ draft: null }))).draft;
      if (!draft?.includes(CARRY_ON_MARK)) return;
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

  // ---------------------------------------------------------------- the owner's Carry on

  /**
   * The owner's Carry on for a held one: the prompt is typed once now, whatever the cache, the
   * caps and the switch, unless the session cannot take it (working, waiting on them, elsewhere,
   * gone). Returns why not, or the session after it.
   */
  async carryOn(
    id: string,
  ): Promise<{ refused: string } | { session: HostedSession | null; carryOn: CarryOnView | null }> {
    const entry = getCarryOn(this.#db, id);
    if (entry?.state !== 'held') return { refused: 'no such carry-on held' };
    const row = entry.targetId ? getHosted(this.#db, entry.targetId) : null;
    if (!row) return { refused: 'its session is gone' };
    if (row.archivedAt !== null) return { refused: 'its session is archived' };
    if (this.#inflight.has(row.id)) return { refused: 'it is being carried on now' };
    let view: HostedSession | undefined;
    try {
      view = withLifecycle(this.#db, await this.#daemon.list()).find((v) => v.id === row.id);
    } catch (error) {
      if (error instanceof DaemonUnavailable) {
        return { refused: 'the session daemon is not running' };
      }
      throw error;
    }
    if (!view) return { refused: 'its session is gone' };
    const now = this.#now();
    const [faceted] = withBoardFacts(this.#db, [view], now, this.#live);
    const seen = faceted ?? view;
    if (seen.liveElsewhere) return { refused: 'it runs in another terminal: close it there first' };
    if (seen.state === 'running' && seen.status === 'busy') {
      return { refused: 'it is working: carry it on once it is idle' };
    }
    if (seen.state === 'running' && seen.status === 'waiting') {
      return { refused: 'it waits on you: answer it first' };
    }
    if (seen.state === 'running' && seen.status === 'idle' && hasTerminal(row)) {
      const draft = (await this.#daemon.read(row.id).catch(() => ({ draft: null }))).draft;
      if (draft) return { refused: 'its box holds unsent text: send or clear it first' };
    }
    // Only while the transcript still ends with that stop: the owner may have typed since, and
    // with the setting off the clock no longer looks. An end that cannot be found is not judged.
    const stop = this.#look(row, now, () =>
      asleepSince(this.#db, now - STOP_FRESH_MS - AFTER_GAP_MS),
    );
    if (this.#looks.get(row.id)?.path && stop?.key !== carryOnPayload(entry).stopKey) {
      cancelEntry(this.#db, entry.id, 'owner', 'owner', now);
      this.#notify();
      return { refused: 'the session went on since it stopped' };
    }
    const reading = this.#reading(row, now);
    const session = await this.#carry(
      entry,
      row,
      seen,
      now,
      'owner',
      ['held'],
      reading.cache.warm,
      reading.tokens,
    );
    if (session === false) return { refused: 'no such carry-on held' };
    this.#notify();
    return { session, carryOn: carryOnViewOf(this.#db, id) };
  }
}
