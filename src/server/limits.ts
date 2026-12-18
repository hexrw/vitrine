// The Claude plan's limits (docs/usage.md, "Plan limits"): the latest read kept in memory and in
// one row of `settings` (not a setting, as inbox-events.ts keeps what it saw), refreshed
//
//   after a turn    any turn Vitrine runs anyway (the helper, the master agent, the reviewer, the
//                   routine form's reader): its open Query is asked while its claude runs, at most
//                   once per READ_EVERY_MS (the driver's watcher, src/core/agent/driver.ts)
//   by itself       planLimitsRefresh (off by default) and a page open: a Query of its own
//                   (readPlanLimitsAlone) every REFRESH_EVERY_MS; nothing while no page listens
//   the owner       the Usage page's Refresh: a Query of its own, at most once per READ_EVERY_MS
//   an event        every turn's rate_limit_event updates its window at once
//
// A window at planLimitsWarnAt or past it, or one Claude Code warned or refused on, raises one
// `plan-limit` notification per window and reset period; a refusal after the warning folds into it.
import { mkdirSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { type ClaudeCheck, checkClaude } from '../core/agent/claude.ts';
import {
  type AgentSdk,
  agentEnv,
  foregroundSpawn,
  loadSdk,
  type TurnWatcher,
} from '../core/agent/driver.ts';
import {
  failureOf,
  type LimitInfo,
  readPlanLimits,
  readPlanLimitsAlone,
  windowOfEvent,
} from '../core/agent/limits.ts';
import type { Db } from '../core/db.ts';
import { dayKey, raiseNotification } from '../core/inbox.ts';
import * as t from '../core/schema.ts';
import { getSettings } from '../core/settings.ts';
import type {
  PlanLimits,
  PlanLimitsRead,
  PlanLimitsReason,
  PlanLimitsResponse,
  PlanLimitWindow,
} from '../shared/types.ts';

/** The least time between two reads, whoever asks: the usage endpoint is itself rate-limited. */
export const READ_EVERY_MS = 5 * 60_000;
/** Between two reads Vitrine makes by itself while a page is open. */
export const REFRESH_EVERY_MS = 10 * 60_000;
/** The default of planLimitsWarnAt. */
export const WARN_AT = 90;
/** The row of `settings` that keeps the latest read. */
export const KEPT_KEY = 'planLimitsSeen';
const DAY_MS = 86_400_000;
/** Resets this close together are one period: the endpoint's times can move by seconds. */
const PERIOD_MS = 15 * 60_000;

type Level = 'near' | 'reached';

interface Kept {
  limits: PlanLimits | null;
  /** Why the last read gave none; null when it gave limits. */
  reason: PlanLimitsReason | null;
  checkedAt: number | null;
  /** The notifications raised, by key: how far each told, and until when it holds. */
  told: Record<string, { level: Level; until: number }>;
}

const EMPTY: Kept = { limits: null, reason: null, checkedAt: null, told: {} };
const REASONS: readonly string[] = ['not-a-subscription', 'no-login', 'unavailable', 'unsupported'];

/** The kept read; an unreadable row is none. */
export function loadKept(db: Db): Kept {
  const row = db
    .select({ value: t.settings.value })
    .from(t.settings)
    .where(eq(t.settings.key, KEPT_KEY))
    .get();
  if (!row) return { ...EMPTY, told: {} };
  try {
    const v = JSON.parse(row.value) as Partial<Kept> | null;
    const limits = v?.limits && Array.isArray(v.limits.windows) ? v.limits : null;
    return {
      limits,
      reason: typeof v?.reason === 'string' && REASONS.includes(v.reason) ? v.reason : null,
      checkedAt: typeof v?.checkedAt === 'number' ? v.checkedAt : null,
      told: v?.told && typeof v.told === 'object' ? v.told : {},
    };
  } catch {
    return { ...EMPTY, told: {} };
  }
}

function saveKept(db: Db, kept: Kept, now: number): void {
  const value = JSON.stringify(kept);
  db.insert(t.settings)
    .values({ key: KEPT_KEY, value, updatedAt: now })
    .onConflictDoUpdate({ target: t.settings.key, set: { value, updatedAt: now } })
    .run();
}

// ------------------------------------------------------------ the notification

/** How near its limit a window is; null when not near. warnAt 0: only Claude Code's warning. */
export function levelOf(w: PlanLimitWindow, warnAt: number): Level | null {
  if (w.severity === 'critical' || w.usedPercent >= 100) return 'reached';
  if (w.severity === 'warning' || (warnAt > 0 && w.usedPercent >= warnAt)) return 'near';
  return null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A reset's time in the server's local time: 14:00 today, else Fri 14:00. */
export function resetClock(at: number, now: number): string {
  const d = new Date(at);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return dayKey(at) === dayKey(now) ? time : `${WEEKDAYS[d.getDay()]} ${time}`;
}

/** The window in a sentence: "the 5-hour window", "the weekly limit for Fable". */
export function windowPhrase(w: PlanLimitWindow): string {
  switch (w.kind) {
    case 'five-hour':
      return 'the 5-hour window';
    case 'weekly':
      return 'the weekly limit';
    case 'weekly-model':
      return `the weekly limit for ${w.label}`;
    default:
      return `the limit “${w.label}”`;
  }
}

/** "Plan limit: the 5-hour window is at 92%, resets at 14:00". */
export function planLimitTitle(w: PlanLimitWindow, level: Level, now: number): string {
  const state = level === 'reached' ? 'is used up' : `is at ${Math.round(w.usedPercent)}%`;
  const resets = w.resetsAt === null ? '' : `, resets at ${resetClock(w.resetsAt, now)}`;
  return `Plan limit: ${windowPhrase(w)} ${state}${resets}`;
}

/** One notification per window and reset period. */
export function noticeKey(w: PlanLimitWindow, now: number): string {
  const period = w.resetsAt === null ? dayKey(now) : String(Math.round(w.resetsAt / PERIOD_MS));
  return `plan-limit:${w.key}:${period}`;
}

/** Raises what the windows call for and was not told yet; returns how many it raised. */
export function noteLimits(
  db: Db,
  limits: PlanLimits,
  told: Kept['told'],
  warnAt: number,
  now: number,
): number {
  for (const [key, entry] of Object.entries(told)) if (entry.until <= now) delete told[key];
  let raised = 0;
  for (const w of limits.windows) {
    const level = levelOf(w, warnAt);
    if (!level || (w.resetsAt !== null && w.resetsAt <= now)) continue;
    const key = noticeKey(w, now);
    const before = told[key]?.level;
    if (before === 'reached' || (before === 'near' && level === 'near')) continue;
    try {
      raiseNotification(
        db,
        {
          kind: 'plan-limit',
          title: planLimitTitle(w, level, now),
          body:
            level === 'reached'
              ? 'Claude Code refuses new requests on this window until it resets. Every window is on the Usage page.'
              : `${Math.round(w.usedPercent)}% of it is used, as Claude Code reports it. Every window is on the Usage page.`,
          severity: 'warning',
          key,
        },
        { now },
      );
      raised++;
    } catch (error) {
      console.error('vitrine: a plan limit notification could not be raised:', error);
    }
    told[key] = { level, until: w.resetsAt ?? now + DAY_MS };
  }
  return raised;
}

// ------------------------------------------------------------ a read of its own

/**
 * The limits read on a Query of their own (readPlanLimitsAlone), with the helper's SDK and claude
 * (tests hand fakes), in the helper's folder, on the machine's login: never an API key.
 */
export async function readAlone(o: {
  sdk?: () => Promise<AgentSdk>;
  claude?: () => Promise<ClaudeCheck>;
  folder: string;
}): Promise<PlanLimitsRead> {
  try {
    const found = await (o.claude ?? checkClaude)();
    if (!found.ok) return { ok: false, reason: 'unavailable', detail: found.why };
    const sdk = await (o.sdk ?? loadSdk)();
    mkdirSync(o.folder, { recursive: true, mode: 0o700 });
    return await readPlanLimitsAlone({
      sdk,
      claude: found.path,
      cwd: o.folder,
      env: agentEnv(process.env),
      spawn: foregroundSpawn(),
    });
  } catch (error) {
    return failureOf(error);
  }
}

// ------------------------------------------------------------ the service

export interface PlanLimitsOptions {
  db: Db;
  /** Tells the pages that something changed. */
  notify: () => void;
  /** Called with the number of pages listening whenever it changes; returns how to stop. */
  onClients?: (fn: (clients: number) => void) => () => void;
  clients?: () => number;
  /** Reads the limits on a Query of their own; absent: never by itself or on the owner's click. */
  readAlone?: () => Promise<PlanLimitsRead>;
  /** Reads them on a turn's open Query (tests hand a fake); readPlanLimits by default. */
  readOpen?: (query: object) => Promise<PlanLimitsRead>;
  now?: () => number;
  /** How often the timer looks while a page is open. */
  tickMs?: number;
}

export class PlanLimitsService {
  #kept: Kept;
  #reading: Promise<void> | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  readonly #stopWatching: () => void;

  constructor(readonly o: PlanLimitsOptions) {
    this.#kept = loadKept(o.db);
    const onClients = (clients: number) => {
      if (clients > 0 && !this.#timer) {
        this.#timer = setInterval(() => void this.tick(), o.tickMs ?? 60_000);
        void this.tick();
      } else if (clients === 0 && this.#timer) {
        clearInterval(this.#timer);
        this.#timer = null;
      }
    };
    // No timer without a way to hear of pages: a test calls tick() itself.
    this.#stopWatching = o.onClients ? o.onClients(onClients) : () => {};
    if (o.onClients) onClients(o.clients?.() ?? 0);
  }

  #now(): number {
    return (this.o.now ?? Date.now)();
  }

  #settings() {
    const s = getSettings(this.o.db);
    return {
      on: s.planLimits !== false,
      refresh: s.planLimitsRefresh === true,
      warnAt: s.planLimitsWarnAt ?? WARN_AT,
    };
  }

  /** What the driver tells of every turn (watchTurns). */
  watcher(): TurnWatcher {
    return {
      opened: (query, turn) => {
        this.turnOpened(query, turn);
      },
      limit: (event) => this.limit(event),
    };
  }

  /** No read runs, and the last was tried `every` ago or more (or the clock went back). */
  #due(every: number): boolean {
    if (this.#reading) return false;
    const at = this.#kept.checkedAt;
    const now = this.#now();
    return at === null || now - at >= every || now < at;
  }

  /** A turn's claude runs: its Query is asked when a read is due. Returns whether it was. */
  turnOpened(query: object, turn: { apiKey: boolean }): boolean {
    // A turn on an API key has no plan: its answer would hide the login's limits.
    if (turn.apiKey || !this.#settings().on || !this.#due(READ_EVERY_MS)) return false;
    const read = this.o.readOpen ?? ((q: object) => readPlanLimits(q));
    void this.#read(() => read(query));
    return true;
  }

  /** The owner's Refresh: a Query of its own, when a read is due. Returns whether it ran. */
  async refresh(): Promise<boolean> {
    const readAlone = this.o.readAlone;
    if (!readAlone || !this.#settings().on || !this.#due(READ_EVERY_MS)) return false;
    await this.#read(readAlone);
    return true;
  }

  /** The timer's look while a page is open: a read of its own when planLimitsRefresh is on. */
  async tick(): Promise<boolean> {
    const readAlone = this.o.readAlone;
    const s = this.#settings();
    if (!readAlone || !s.on || !s.refresh || (this.o.clients?.() ?? 0) === 0) return false;
    if (!this.#due(REFRESH_EVERY_MS)) return false;
    await this.#read(readAlone);
    return true;
  }

  async #read(fn: () => Promise<PlanLimitsRead>): Promise<void> {
    // Claimed before the answer, so turns starting meanwhile do not ask again.
    this.#kept.checkedAt = this.#now();
    const reading = (async () => {
      let result: PlanLimitsRead;
      try {
        result = await fn();
      } catch (error) {
        result = failureOf(error);
      }
      this.#take(result);
    })();
    this.#reading = reading;
    try {
      await reading;
    } finally {
      this.#reading = null;
    }
  }

  #take(result: PlanLimitsRead): void {
    if (result.ok) {
      this.#kept.limits = result.limits;
      this.#kept.reason = null;
    } else {
      // The limits known stay, with their age: a failed read does not make them unknown.
      const same = this.#kept.reason === result.reason;
      this.#kept.reason = result.reason;
      // The same failure again changes nothing a page shows.
      if (same) {
        this.#changed(false);
        return;
      }
    }
    this.#changed();
  }

  /** A turn's rate-limit event: its window updated at once. */
  limit(event: LimitInfo): void {
    if (!this.#settings().on) return;
    const now = this.#now();
    const limits: PlanLimits = this.#kept.limits ?? { readAt: now, windows: [] };
    const known = limits.windows.find((w) => w.key === event.rateLimitType) ?? null;
    const next = windowOfEvent(event, known, now);
    if (!next) return;
    const windows = known
      ? limits.windows.map((w) => (w === known ? next : w))
      : [...limits.windows, next];
    this.#kept.limits = { ...limits, windows };
    this.#changed();
  }

  #changed(tell = true): void {
    const now = this.#now();
    try {
      const limits = this.#kept.limits;
      if (limits) noteLimits(this.o.db, limits, this.#kept.told, this.#settings().warnAt, now);
      saveKept(this.o.db, this.#kept, now);
    } catch (error) {
      console.error('vitrine: plan limits could not be kept:', error);
    }
    if (tell) this.o.notify();
  }

  /** GET /api/usage/limits. */
  response(): PlanLimitsResponse {
    const s = this.#settings();
    const k = this.#kept;
    return {
      limits: k.limits,
      reason: !s.on ? 'off' : k.limits === null && k.checkedAt === null ? 'not-read' : k.reason,
      checkedAt: k.checkedAt,
      nextReadAt: k.checkedAt === null ? null : k.checkedAt + READ_EVERY_MS,
      warnAt: s.warnAt,
      now: this.#now(),
    };
  }

  /** Waits for a read under way (tests). */
  async settled(): Promise<void> {
    await this.#reading;
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#stopWatching();
  }
}

/** `vitrine doctor`'s line: limits known as of when, or why not. */
export function planLimitsLine(db: Db, now = Date.now()): string {
  if (getSettings(db).planLimits === false) return 'off (Settings, Usage)';
  const k = loadKept(db);
  const ago = (at: number) => {
    const min = Math.max(0, Math.round((now - at) / 60_000));
    return min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
  };
  const why: Record<PlanLimitsReason, string> = {
    'not-a-subscription': 'this login is not a Claude subscription (an API key or a cloud)',
    'no-login': 'Claude Code is not logged in',
    unavailable: 'Claude Code could not read them',
    unsupported: 'this version of the Agent SDK does not report them',
  };
  if (k.limits) {
    const top = [...k.limits.windows].sort((a, b) => b.usedPercent - a.usedPercent)[0];
    const highest = top ? `, highest ${Math.round(top.usedPercent)}% (${windowPhrase(top)})` : '';
    const failed = k.reason ? `; the last read failed: ${why[k.reason]}` : '';
    return `read ${ago(k.limits.readAt)}${highest}${failed}`;
  }
  if (k.reason) return `not known: ${why[k.reason]}`;
  return 'not known yet: read on the next helper, master or reviewer turn';
}
