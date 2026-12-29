// The Claude plan's limits (docs/usage.md, "Plan limits"): the latest read kept in memory and in
// one row of `settings` (not a setting, as inbox-events.ts keeps what it saw), refreshed
//
//   after a turn    any turn Vitrine runs anyway (the helper, the master agent, the reviewer, the
//                   routine form's reader): its open Query is asked while its claude runs, at most
//                   once per READ_EVERY_MS (the driver's watcher, src/core/agent/driver.ts)
//   by itself       planLimitsRefresh (off by default) and a page open: a Query of its own
//                   (readPlanLimitsAlone) every REFRESH_EVERY_MS; nothing while no page listens
//   long-living     while a session goes on by itself (src/server/long/keeper.ts): a Query of its
//                   own every LONG_EVERY_MS, since its bounds count what is known of the plan
//   the owner       the Usage page's Refresh: a Query of its own, at most once per READ_EVERY_MS
//   an event        every turn's rate_limit_event updates its window at once
//
// A window at planLimitsWarnAt or past it, or one Claude Code warned or refused on, raises one
// `plan-limit` notification per account, window and reset period; a refusal after the warning
// folds into it.
//
// Several accounts: each read names the login it ran on (its key, src/shared/plan-accounts.ts),
// and the last reading of every account is kept, so a change of login keeps the others' figures
// with their age. The latest read's account is the active one; a rate-limit event updates it. A
// second source, off by default, is an account switcher's file (planLimitsAccountsFile,
// src/core/agent/limits-file.ts): its readings merge in by key, the newer one winning, and never
// make an account active.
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
import { AccountsFile, type FileAccount } from '../core/agent/limits-file.ts';
import type { Db } from '../core/db.ts';
import { dayKey, raiseNotification } from '../core/inbox.ts';
import { timePrefs } from '../core/reminders.ts';
import * as t from '../core/schema.ts';
import { getSettings } from '../core/settings.ts';
import { timed } from '../core/timed.ts';
import {
  accountKey,
  accountLabel,
  hasReset,
  UNKNOWN_ACCOUNT,
  usedNow,
} from '../shared/plan-accounts.ts';
import { clockText, type TimePrefs, weekdayText } from '../shared/time-format.ts';
import type {
  PlanLimits,
  PlanLimitsAccount,
  PlanLimitsRead,
  PlanLimitsReason,
  PlanLimitsResponse,
  PlanLimitWindow,
} from '../shared/types.ts';

/** The least time between two reads, whoever asks: the usage endpoint is itself rate-limited. */
export const READ_EVERY_MS = 5 * 60_000;
/** Between two reads Vitrine makes by itself while a page is open. */
export const REFRESH_EVERY_MS = 10 * 60_000;
/** ...and while a long-living session goes on by itself. */
export const LONG_EVERY_MS = 30 * 60_000;
/** The default of planLimitsWarnAt. */
export const WARN_AT = 90;
/** The row of `settings` that keeps the latest read. */
export const KEPT_KEY = 'planLimitsSeen';
const DAY_MS = 86_400_000;
/** Resets this close together are one period: the endpoint's times can move by seconds. */
const PERIOD_MS = 15 * 60_000;

/** A reading of an account that is not active raises a notification only this fresh. */
const FRESH_MS = 15 * 60_000;
/** A forgotten account is remembered this long, so the file's older readings stay out. */
const FORGOTTEN_MS = 30 * DAY_MS;

type Level = 'near' | 'reached';

/** One account's last reading from Claude Code. */
export interface KeptAccount {
  key: string;
  label: string | null;
  limits: PlanLimits;
}

/**
 * The row's value. `limits` is the active account's reading, written for a build that knows one
 * account only; a row without `accounts` (that build's) loads as its first account.
 */
export interface Kept {
  limits: PlanLimits | null;
  /** Why the last read gave none; null when it gave limits. */
  reason: PlanLimitsReason | null;
  checkedAt: number | null;
  /** The notifications raised, by key: how far each told, and until when it holds. */
  told: Record<string, { level: Level; until: number }>;
  /** Every account's last reading, the active one's included. */
  accounts: KeptAccount[];
  /** The key of the account the last read that named one ran on. */
  active: string | null;
  /** Accounts forgotten, by key: when, so the file's readings from before stay out. */
  forgotten: Record<string, number>;
}

const empty = (): Kept => ({
  limits: null,
  reason: null,
  checkedAt: null,
  told: {},
  accounts: [],
  active: null,
  forgotten: {},
});
const REASONS: readonly string[] = ['not-a-subscription', 'no-login', 'unavailable', 'unsupported'];

const isLimits = (v: unknown): v is PlanLimits =>
  !!v &&
  typeof v === 'object' &&
  typeof (v as PlanLimits).readAt === 'number' &&
  Array.isArray((v as PlanLimits).windows);

/** The key and label of a reading kept by a build that knew one account (`account`: a label). */
function namedBy(limits: PlanLimits): { key: string; label: string | null } {
  if (limits.accountKey) return { key: limits.accountKey, label: limits.accountLabel ?? null };
  const said = typeof limits.account === 'string' ? limits.account : null;
  const fields = said?.includes('@') ? { email: said } : { organization: said };
  return { key: accountKey(fields) ?? UNKNOWN_ACCOUNT, label: accountLabel(fields) };
}

function accountsOf(v: unknown): KeptAccount[] {
  if (!Array.isArray(v)) return [];
  const out: KeptAccount[] = [];
  for (const a of v) {
    const f = a && typeof a === 'object' ? (a as Partial<KeptAccount>) : null;
    if (!f || typeof f.key !== 'string' || f.key === '' || !isLimits(f.limits)) continue;
    if (out.some((o) => o.key === f.key)) continue;
    out.push({ key: f.key, label: typeof f.label === 'string' ? f.label : null, limits: f.limits });
  }
  return out;
}

/** The kept reads; an unreadable row is none. The one-account row loads as the first account. */
export function loadKept(db: Db): Kept {
  const row = db
    .select({ value: t.settings.value })
    .from(t.settings)
    .where(eq(t.settings.key, KEPT_KEY))
    .get();
  if (!row) return empty();
  try {
    const v = JSON.parse(row.value) as Partial<Kept> | null;
    const limits = isLimits(v?.limits) ? v.limits : null;
    const told: Kept['told'] = v?.told && typeof v.told === 'object' ? { ...v.told } : {};
    let accounts = accountsOf(v?.accounts);
    let active = typeof v?.active === 'string' ? v.active : null;
    if (!Array.isArray(v?.accounts) && limits) {
      // The row of a build that kept one reading: it becomes the first account, and what it
      // told keeps its notifications from being raised again under the account's key.
      const named = namedBy(limits);
      accounts = [{ key: named.key, label: named.label, limits }];
      active = named.key;
      for (const [key, entry] of Object.entries(told)) {
        if (!key.startsWith('plan-limit:')) continue;
        delete told[key];
        told[`plan-limit:${named.key}:${key.slice('plan-limit:'.length)}`] = entry;
      }
    }
    const forgotten: Kept['forgotten'] = {};
    if (v?.forgotten && typeof v.forgotten === 'object') {
      for (const [key, at] of Object.entries(v.forgotten)) {
        if (typeof at === 'number') forgotten[key] = at;
      }
    }
    return {
      limits,
      reason: typeof v?.reason === 'string' && REASONS.includes(v.reason) ? v.reason : null,
      checkedAt: typeof v?.checkedAt === 'number' ? v.checkedAt : null,
      told,
      accounts,
      active: active && accounts.some((a) => a.key === active) ? active : null,
      forgotten,
    };
  } catch {
    return empty();
  }
}

/** The kept account Claude Code is logged in as; null before a read named one. */
const activeOf = (kept: Kept): KeptAccount | null =>
  kept.accounts.find((a) => a.key === kept.active) ?? null;

function saveKept(db: Db, kept: Kept, now: number): void {
  // `limits` stays the active account's, for a build that reads that one only.
  const value = JSON.stringify({ ...kept, limits: activeOf(kept)?.limits ?? null });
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

/** A reset's time in the server's local time, by the Clock setting: 14:00 today, else Fri 14:00. */
export function resetClock(at: number, now: number, prefs: TimePrefs = {}): string {
  const time = clockText(at, prefs);
  return dayKey(at) === dayKey(now) ? time : `${weekdayText(new Date(at).getDay(), prefs)} ${time}`;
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

/**
 * "Plan limit: the 5-hour window is at 92%, resets at 14:00"; with `account` (more than one is
 * known), "Plan limit, ad…@example.com: the 5-hour window…".
 */
export function planLimitTitle(
  w: PlanLimitWindow,
  level: Level,
  now: number,
  account: string | null = null,
  prefs: TimePrefs = {},
): string {
  const state = level === 'reached' ? 'is used up' : `is at ${Math.round(w.usedPercent)}%`;
  const resets = w.resetsAt === null ? '' : `, resets at ${resetClock(w.resetsAt, now, prefs)}`;
  const whose = account ? `, ${account}` : '';
  return `Plan limit${whose}: ${windowPhrase(w)} ${state}${resets}`;
}

/** One notification per account, window and reset period. */
export function noticeKey(w: PlanLimitWindow, now: number, account = UNKNOWN_ACCOUNT): string {
  const period = w.resetsAt === null ? dayKey(now) : String(Math.round(w.resetsAt / PERIOD_MS));
  return `plan-limit:${account}:${w.key}:${period}`;
}

/** Which account a notification is about, and whether its title names it. */
export interface NoticeAccount {
  key: string;
  /** Its label, when the title names it (more than one account is known). */
  named: string | null;
}

/** Raises what the windows call for and was not told yet; returns how many it raised. */
export function noteLimits(
  db: Db,
  limits: PlanLimits,
  told: Kept['told'],
  warnAt: number,
  now: number,
  account: NoticeAccount = { key: UNKNOWN_ACCOUNT, named: null },
): number {
  for (const [key, entry] of Object.entries(told)) if (entry.until <= now) delete told[key];
  let raised = 0;
  const prefs = timePrefs(getSettings(db));
  for (const w of limits.windows) {
    const level = levelOf(w, warnAt);
    if (!level || hasReset(w, now)) continue;
    const key = noticeKey(w, now, account.key);
    const before = told[key]?.level;
    if (before === 'reached' || (before === 'near' && level === 'near')) continue;
    try {
      raiseNotification(
        db,
        {
          kind: 'plan-limit',
          title: planLimitTitle(w, level, now, account.named, prefs),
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
  /** The account switcher's file (tests hand one with a temporary home and a counted read). */
  accountsFile?: AccountsFile;
}

/** One account's reading as merged from both sources, with the reading itself. */
export interface Merged extends PlanLimitsAccount {
  limits: PlanLimits;
}

/**
 * Every account's reading from Claude Code (`kept`) and the account switcher's file, merged by
 * key: for one account the newer reading wins, and the file never makes an account active. A
 * forgotten account's file readings from before it was forgotten stay out. The active one first,
 * then by label, the unknown account last.
 */
export function mergeAccounts(kept: Kept, file: readonly FileAccount[]): Merged[] {
  const byKey = new Map<string, Merged>();
  for (const a of kept.accounts) {
    byKey.set(a.key, {
      key: a.key,
      label: a.label,
      active: a.key === kept.active,
      readAt: a.limits.readAt,
      plan: a.limits.plan ?? null,
      windows: a.limits.windows,
      source: 'sdk',
      limits: a.limits,
    });
  }
  for (const f of file) {
    const forgotten = kept.forgotten[f.key];
    if (forgotten !== undefined && f.limits.readAt <= forgotten) continue;
    const had = byKey.get(f.key);
    if (had && had.readAt >= f.limits.readAt) continue;
    byKey.set(f.key, {
      key: f.key,
      label: had?.label ?? f.label,
      active: had?.active ?? false,
      readAt: f.limits.readAt,
      plan: had?.plan ?? f.limits.plan ?? null,
      windows: f.limits.windows,
      source: 'file',
      limits: had
        ? { ...had.limits, readAt: f.limits.readAt, windows: f.limits.windows }
        : f.limits,
    });
  }
  return [...byKey.values()].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      Number(a.key === UNKNOWN_ACCOUNT) - Number(b.key === UNKNOWN_ACCOUNT) ||
      (a.label ?? a.key).localeCompare(b.label ?? b.key),
  );
}

export class PlanLimitsService {
  #kept: Kept;
  #reading: Promise<void> | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  readonly #stopWatching: () => void;
  readonly #file: AccountsFile;

  constructor(readonly o: PlanLimitsOptions) {
    this.#kept = loadKept(o.db);
    this.#file = o.accountsFile ?? new AccountsFile();
    const onClients = (clients: number) => {
      if (clients > 0 && !this.#timer) {
        this.#timer = setInterval(
          () => void timed('plan limits', () => this.tick()),
          o.tickMs ?? 60_000,
        );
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
      file: s.planLimitsAccountsFile ?? '',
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
    // The accounts file, beside the read: it never holds the read up.
    void this.poll();
    const readAlone = this.o.readAlone;
    const s = this.#settings();
    if (!readAlone || !s.on || !s.refresh || (this.o.clients?.() ?? 0) === 0) return false;
    if (!this.#due(REFRESH_EVERY_MS)) return false;
    await this.#read(readAlone);
    return true;
  }

  /**
   * While a long-living session goes on by itself, page or not: its bounds count only what is known
   * of the plan (docs/long-living.md). Returns whether it read.
   */
  async whileGoing(): Promise<boolean> {
    const readAlone = this.o.readAlone;
    if (!readAlone || !this.#settings().on || !this.#due(LONG_EVERY_MS)) return false;
    await this.#read(readAlone);
    return true;
  }

  /** The active account's limits as read last. */
  active(): PlanLimits | null {
    return activeOf(this.#kept)?.limits ?? this.#kept.limits;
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
      const kept = this.#kept;
      const limits = result.limits;
      // A read that names no login is the one account known, else an unknown one.
      const only = kept.accounts.length === 1 ? (kept.accounts[0] ?? null) : null;
      const key = limits.accountKey ?? only?.key ?? UNKNOWN_ACCOUNT;
      const had = kept.accounts.find((a) => a.key === key) ?? null;
      const account: KeptAccount = {
        key,
        label: limits.accountLabel ?? had?.label ?? null,
        limits,
      };
      kept.accounts = had
        ? kept.accounts.map((a) => (a === had ? account : a))
        : [...kept.accounts, account];
      kept.active = key;
      delete kept.forgotten[key];
      kept.limits = limits;
      kept.reason = null;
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

  /** A turn's rate-limit event: the active account's window updated at once. */
  limit(event: LimitInfo): void {
    if (!this.#settings().on) return;
    const now = this.#now();
    const kept = this.#kept;
    // No account known yet: the event starts one whose login is not named.
    const active: KeptAccount = activeOf(kept) ?? {
      key: UNKNOWN_ACCOUNT,
      label: null,
      limits: { readAt: now, windows: [] },
    };
    const limits = active.limits;
    const known = limits.windows.find((w) => w.key === event.rateLimitType) ?? null;
    const next = windowOfEvent(event, known, now);
    if (!next) return;
    const windows = known
      ? limits.windows.map((w) => (w === known ? next : w))
      : [...limits.windows, next];
    const updated: KeptAccount = { ...active, limits: { ...limits, windows } };
    kept.accounts = kept.accounts.some((a) => a.key === active.key)
      ? kept.accounts.map((a) => (a.key === active.key ? updated : a))
      : [...kept.accounts, updated];
    kept.active = active.key;
    kept.limits = updated.limits;
    this.#changed();
  }

  /**
   * Forgets an account's reading (the owner's Forget on the Usage page): `active` for the account
   * Claude Code is logged in as, which cannot be, `unknown` for none known by that key.
   */
  forget(key: string): 'forgotten' | 'active' | 'unknown' {
    const kept = this.#kept;
    if (key === kept.active) return 'active';
    if (!this.#merged().some((a) => a.key === key)) return 'unknown';
    const now = this.#now();
    kept.accounts = kept.accounts.filter((a) => a.key !== key);
    kept.forgotten[key] = now;
    for (const told of Object.keys(kept.told)) {
      if (told.startsWith(`plan-limit:${key}:`)) delete kept.told[told];
    }
    this.#changed();
    return 'forgotten';
  }

  /**
   * Looks at the account switcher's file (planLimitsAccountsFile), at most once a minute and read
   * only when it changed; tells the pages when what it gives changed. Never throws.
   */
  async poll(): Promise<boolean> {
    const s = this.#settings();
    let changed = false;
    try {
      changed = await this.#file.poll(s.on ? s.file : '', this.#now());
    } catch (error) {
      console.error('vitrine: the accounts file could not be read:', error);
    }
    if (changed) this.#changed();
    return changed;
  }

  /** Every account's reading from both sources, the active one first. */
  #merged(): Merged[] {
    return mergeAccounts(this.#kept, this.#file.accounts);
  }

  #changed(tell = true): void {
    const now = this.#now();
    const kept = this.#kept;
    try {
      for (const [key, at] of Object.entries(kept.forgotten)) {
        if (now - at > FORGOTTEN_MS) delete kept.forgotten[key];
      }
      const accounts = this.#merged();
      const warnAt = this.#settings().warnAt;
      for (const a of accounts) {
        // An account not logged in now raises nothing from a reading from before: only the
        // file's fresh ones.
        if (!a.active && (a.source !== 'file' || now - a.readAt > FRESH_MS)) continue;
        noteLimits(this.o.db, a.limits, kept.told, warnAt, now, {
          key: a.key,
          named: accounts.length > 1 ? (a.label ?? 'an unnamed account') : null,
        });
      }
      saveKept(this.o.db, kept, now);
    } catch (error) {
      console.error('vitrine: plan limits could not be kept:', error);
    }
    if (tell) this.o.notify();
  }

  /** GET /api/usage/limits. */
  response(): PlanLimitsResponse {
    const s = this.#settings();
    const k = this.#kept;
    const now = this.#now();
    const merged = this.#merged();
    const active = merged.find((a) => a.active) ?? null;
    return {
      limits: active?.limits ?? null,
      reason: !s.on
        ? 'off'
        : k.accounts.length === 0 && k.checkedAt === null
          ? 'not-read'
          : k.reason,
      checkedAt: k.checkedAt,
      nextReadAt: k.checkedAt === null ? null : k.checkedAt + READ_EVERY_MS,
      warnAt: s.warnAt,
      now,
      // A window whose reset has passed shows as reset: 0%, never its old share.
      accounts: merged.map(({ limits: _limits, ...a }) => ({
        ...a,
        windows: a.windows.map((w) =>
          hasReset(w, now) ? { ...w, usedPercent: usedNow(w, now), severity: null } : w,
        ),
      })),
      accountsFileProblem: s.on ? this.#file.problem : null,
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

const WHY: Record<PlanLimitsReason, string> = {
  'not-a-subscription': 'this login is not a Claude subscription (an API key or a cloud)',
  'no-login': 'Claude Code is not logged in',
  unavailable: 'Claude Code could not read them',
  unsupported: 'this version of the Agent SDK does not report them',
};

const agoText = (at: number, now: number): string => {
  const min = Math.max(0, Math.round((now - at) / 60_000));
  return min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
};

/** "read 3 min ago, highest 55% (the 5-hour window)": a window reset since counts as 0. */
function readingText(limits: PlanLimits, now: number): string {
  const top = [...limits.windows].sort((a, b) => usedNow(b, now) - usedNow(a, now))[0];
  const highest = top ? `, highest ${Math.round(usedNow(top, now))}% (${windowPhrase(top)})` : '';
  return `read ${agoText(limits.readAt, now)}${highest}`;
}

/** `vitrine doctor`'s line: the active account's limits known as of when, or why not. */
export function planLimitsLine(db: Db, now = Date.now()): string {
  if (getSettings(db).planLimits === false) return 'off (Settings, Usage)';
  const k = loadKept(db);
  const active = activeOf(k);
  if (active) {
    const failed = k.reason ? `; the last read failed: ${WHY[k.reason]}` : '';
    return `${readingText(active.limits, now)}${failed}`;
  }
  if (k.reason) return `not known: ${WHY[k.reason]}`;
  return 'not known yet: read on the next helper, master or reviewer turn';
}

/**
 * `vitrine doctor`'s lines: today's line with one account known; with several, how many and one
 * line per account (its label, the reading's age, its highest window); and the accounts file's
 * trouble in one plain line. Reads the file once; writes nothing.
 */
export async function planLimitsLines(
  db: Db,
  o: { now?: number; accountsFile?: AccountsFile } = {},
): Promise<string[]> {
  const now = o.now ?? Date.now();
  const settings = getSettings(db);
  if (settings.planLimits === false) return ['off (Settings, Usage)'];
  const file = o.accountsFile ?? new AccountsFile();
  await file.poll(settings.planLimitsAccountsFile ?? '', now);
  const k = loadKept(db);
  const accounts = mergeAccounts(k, file.accounts);
  const lines =
    accounts.length > 1
      ? [
          `${accounts.length} accounts known` +
            (k.reason ? `; the last read failed: ${WHY[k.reason]}` : ''),
          ...accounts.map((a) => {
            const name = a.label ?? 'an unnamed account';
            const marks = [a.active ? 'active' : null, a.source === 'file' ? 'from the file' : null]
              .filter(Boolean)
              .join(', ');
            return `${name}${marks ? ` (${marks})` : ''}: ${readingText(a.limits, now)}`;
          }),
        ]
      : [planLimitsLine(db, now)];
  if (file.problem) lines.push(`accounts file not used: ${file.problem}`);
  return lines;
}
