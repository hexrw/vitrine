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
//   the owner       the Plan limits page's Read now: a Query of its own, at most once per READ_EVERY_MS
//   an event        every turn's rate_limit_event updates its window at once, and so does one of a
//                   session through the Agent SDK
//
// A window at planLimitsWarnAt or past it, or one Claude Code warned or refused on, raises one
// `plan-limit` notification per account, window and reset period; a refusal after the warning
// folds into it.
//
// Several accounts: each read names the login it ran on (its key, src/shared/plan-accounts.ts),
// and the last reading of every account is kept, so a change of login keeps the others' figures
// with their age. The latest read's account is the active one; a rate-limit event updates it. A
// second source is an account switcher's file (src/core/agent/limits-file.ts), the one
// planLimitsAccountsFile names or, with planLimitsFindAccounts on, the one found at its known place:
// its readings merge in by key, the newer one winning, and never make an account active. One that
// was only found is shown and warned from, and holds back or lets go no work.
//
// Beside the latest reading, a few readings of each window's period are kept (`series`), which
// the forecast draws its rate from (src/shared/plan-forecast.ts); and the readings are what holds
// back work that starts by itself (src/server/plan-gate.ts).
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
import { heldByPlan, heldLine, planShareRules } from '../core/plan-share.ts';
import { timePrefs } from '../core/reminders.ts';
import * as t from '../core/schema.ts';
import { getSettings } from '../core/settings.ts';
import type { StartKind } from '../core/start-gate.ts';
import { timed } from '../core/timed.ts';
import { type Level, levelOf, windowPhrase } from '../shared/limit-state.ts';
import {
  accountKey,
  accountLabel,
  hasReset,
  toldApart,
  UNKNOWN_ACCOUNT,
  usedNow,
} from '../shared/plan-accounts.ts';
import {
  addReading,
  forecastOf,
  forecastTogether,
  type LimitSeries,
  paceWords,
  rateWords,
  SAME_PERIOD_MS,
  togetherWords,
} from '../shared/plan-forecast.ts';
import { clockText, type TimePrefs, weekdayText } from '../shared/time-format.ts';
import type {
  AppSettings,
  PlanAccountsFrom,
  PlanHeld,
  PlanLimits,
  PlanLimitsAccount,
  PlanLimitsRead,
  PlanLimitsReason,
  PlanLimitsResponse,
  PlanLimitWindow,
  PlanTogether,
  PlanUnread,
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

/** A reading of an account that is not active raises a notification only this fresh. */
const FRESH_MS = 15 * 60_000;
/** A forgotten account is remembered this long, so the file's older readings stay out. */
const FORGOTTEN_MS = 30 * DAY_MS;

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
  /** By account and window: the readings of its period the forecast draws a rate from. */
  series: Series;
}

/** Account key, then window key. */
export type Series = Record<string, Record<string, LimitSeries>>;

const empty = (): Kept => ({
  limits: null,
  reason: null,
  checkedAt: null,
  told: {},
  accounts: [],
  active: null,
  forgotten: {},
  series: {},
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

/** The kept series, each checked: a row another build wrote, or none, gives no rate. */
function seriesOf(v: unknown): Series {
  const out: Series = {};
  if (!v || typeof v !== 'object') return out;
  for (const [account, windows] of Object.entries(v)) {
    if (!windows || typeof windows !== 'object') continue;
    for (const [key, one] of Object.entries(windows as Record<string, unknown>)) {
      const s = one && typeof one === 'object' ? (one as Partial<LimitSeries>) : null;
      if (!s || !Array.isArray(s.points)) continue;
      const points = s.points.filter(
        (p) => !!p && typeof p.at === 'number' && typeof p.used === 'number',
      );
      if (points.length === 0) continue;
      const resetsAt = typeof s.resetsAt === 'number' ? s.resetsAt : null;
      out[account] = { ...out[account], [key]: { resetsAt, points } };
    }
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
      series: seriesOf(v?.series),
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

/** A reset's time in the server's local time, by the Clock setting: 14:00 today, else Fri 14:00. */
export function resetClock(at: number, now: number, prefs: TimePrefs = {}): string {
  const time = clockText(at, prefs);
  return dayKey(at) === dayKey(now) ? time : `${weekdayText(new Date(at).getDay(), prefs)} ${time}`;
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
  const period =
    w.resetsAt === null ? dayKey(now) : String(Math.round(w.resetsAt / SAME_PERIOD_MS));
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
              ? 'Claude Code refuses new requests on this window until it resets. Plan limits, under Usage, has every subscription.'
              : `${Math.round(w.usedPercent)}% of it is used, as Claude Code reports it. Plan limits, under Usage, has every subscription.`,
          severity: 'warning',
          about: { type: 'page', id: 'limits' },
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
  return toldApart([...byKey.values()]).sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      Number(a.key === UNKNOWN_ACCOUNT) - Number(b.key === UNKNOWN_ACCOUNT) ||
      (a.label ?? a.key).localeCompare(b.label ?? b.key),
  );
}

/** Every reading of the accounts added to its window's series; those of an account gone dropped. */
export function addSeries(series: Series, accounts: readonly Merged[]): Series {
  const out: Series = {};
  for (const a of accounts) {
    const of: Record<string, LimitSeries> = {};
    for (const w of a.windows) {
      const next = addReading(series[a.key]?.[w.key], w, w.readAt ?? a.readAt);
      if (next) of[w.key] = next;
    }
    out[a.key] = of;
  }
  return out;
}

/**
 * The accounts with what each window comes to at this rate. A window whose reset has passed shows
 * as reset: 0%, never its old share, and no forecast.
 */
export function withForecasts(
  accounts: readonly Merged[],
  series: Series,
  now: number,
): PlanLimitsAccount[] {
  return accounts.map(({ limits: _limits, ...a }) => ({
    ...a,
    windows: a.windows.map((w) =>
      hasReset(w, now)
        ? { ...w, usedPercent: usedNow(w, now), severity: null, forecast: null }
        : {
            ...w,
            forecast: forecastOf(w, w.readAt ?? a.readAt, series[a.key]?.[w.key], now),
          },
    ),
  }));
}

/** The named accounts' 5-hour windows and their weeks, each taken together; empty with one. */
export function togetherOf(
  accounts: readonly Merged[],
  series: Series,
  now: number,
): PlanTogether[] {
  const named = accounts.filter((a) => a.key !== UNKNOWN_ACCOUNT);
  return (['five-hour', 'weekly'] as const).flatMap((kind) => {
    const windows = named.flatMap((a) =>
      a.windows
        .filter((w) => w.kind === kind)
        .map((window) => ({
          window,
          readAt: window.readAt ?? a.readAt,
          series: series[a.key]?.[window.key],
        })),
    );
    return forecastTogether(kind, windows, now) ?? [];
  });
}

/**
 * The accounts the switcher's file knows and nothing has a reading of, those forgotten left out.
 */
const unreadOf = (kept: Kept, file: AccountsFile, merged: readonly Merged[]): PlanUnread[] =>
  file.unread
    .filter((u) => kept.forgotten[u.key] === undefined && !merged.some((a) => a.key === u.key))
    .map(({ key, label }) => ({ key, label }));

/**
 * The accounts the rule of the kept share goes by: those of a file the owner named count, those of
 * one that was only found do not, since finding it must neither start work nor hold it back.
 */
const countedAccounts = (kept: Kept, file: AccountsFile): Merged[] =>
  mergeAccounts(kept, file.from?.found ? [] : file.accounts);

/** What the settings say of the switcher's file. */
const accountsAsk = (s: AppSettings) => ({
  file: s.planLimitsAccountsFile ?? '',
  find: s.planLimitsFindAccounts !== false,
});

/** What the accounts say now, for a process of its own: the command, a hook. */
export interface LimitsNow {
  /** Those that count for the rule of the kept share (countedAccounts). */
  counted: Merged[];
  accounts: PlanLimitsAccount[];
  together: PlanTogether[];
  reason: PlanLimitsReason | null;
  checkedAt: number | null;
  fileProblem: string | null;
  /** The switcher's file, and the accounts it has no reading of. */
  from: PlanAccountsFrom | null;
  unread: PlanUnread[];
  /** When Claude Code last named the active account; null before it did. */
  activeReadAt: number | null;
}

/** The kept readings and the accounts file, read once; writes nothing and asks nobody. */
export async function readLimitsNow(
  db: Db,
  now = Date.now(),
  accountsFile?: AccountsFile,
): Promise<LimitsNow> {
  const file = accountsFile ?? new AccountsFile();
  await file.poll(accountsAsk(getSettings(db)), now);
  const kept = loadKept(db);
  const merged = mergeAccounts(kept, file.accounts);
  const series = addSeries(kept.series, merged);
  return {
    counted: countedAccounts(kept, file),
    accounts: withForecasts(merged, series, now),
    together: togetherOf(merged, series, now),
    reason: kept.reason,
    checkedAt: kept.checkedAt,
    fileProblem: file.problem,
    from: file.from,
    unread: unreadOf(kept, file, merged),
    activeReadAt: activeOf(kept)?.limits.readAt ?? null,
  };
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
      accounts: accountsAsk(s),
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

  /** The owner's Read now: a Query of its own, when a read is due. Returns whether it ran. */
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

  /** A turn's rate-limit event, heard at `now`: the active account's window updated at once. */
  limit(event: LimitInfo, now = this.#now()): void {
    if (!this.#settings().on) return;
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
   * Forgets an account's reading (the owner's Forget on the Plan limits page): `active` for the account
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
   * Looks at the account switcher's file, named or found, at most once a minute and read only when
   * it changed; tells the pages when what it gives changed. Never throws.
   */
  async poll(): Promise<boolean> {
    const s = this.#settings();
    let changed = false;
    try {
      changed = await this.#file.poll(s.on ? s.accounts : {}, this.#now());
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

  /**
   * Work that starts by itself is due (the scheduler's clock): the readings it is held by are looked
   * at also with no page open. The accounts file as a page's look does; a read of its own only with
   * planLimitsRefresh on, when one is due. Never waited for.
   */
  look(): void {
    void this.poll();
    const { on, refresh } = this.#settings();
    const readAlone = this.o.readAlone;
    if (on && refresh && readAlone && this.#due(REFRESH_EVERY_MS)) void this.#read(readAlone);
  }

  /**
   * A session a plan limit stopped says which window is spent and until when
   * (src/core/limit-stop.ts): as good as a rate-limit event, of the active account. One whose reset
   * is another than the known one's, still to come, was another account's and is left out.
   */
  stopped(stop: { window: string | null; resetsAt: number | null }): void {
    const known = this.#ours(stop.window, stop.resetsAt);
    if (known === null) return;
    if (known && levelOf(known, 0) === 'reached' && !hasReset(known, this.#now())) return;
    this.limit({
      status: 'rejected',
      resetsAt: stop.resetsAt,
      rateLimitType: stop.window,
      usedPercent: null,
    });
  }

  /**
   * A rate-limit event of a session through the Agent SDK, heard at `at`. Such a session runs for
   * days, so what `stopped` leaves out is left out here; and after a restart of this server its
   * daemon sends once more what came before, which is older than what is known by then.
   */
  heard(event: LimitInfo, at: number): void {
    const known = this.#ours(event.rateLimitType, event.resetsAt);
    if (known === null || (known?.readAt ?? 0) >= at) return;
    // It lets through and names no share: nothing new.
    if (event.status === 'allowed' && event.usedPercent === null) return;
    this.limit(event, at);
  }

  /**
   * The active account's reading of a window a session names (undefined: none yet); null when the
   * session's word does not count: it names no window or no reset to come, or its reset is another
   * than the known one's, still to come, and so another account's.
   */
  #ours(window: string | null, resetsAt: number | null): PlanLimitWindow | undefined | null {
    const now = this.#now();
    if (!window || resetsAt === null || resetsAt <= now) return null;
    const known = activeOf(this.#kept)?.limits.windows.find((w) => w.key === window);
    const at = known?.resetsAt ?? null;
    return at !== null && at > now && Math.abs(at - resetsAt) > SAME_PERIOD_MS ? null : known;
  }

  #changed(tell = true): void {
    const now = this.#now();
    const kept = this.#kept;
    try {
      for (const [key, at] of Object.entries(kept.forgotten)) {
        if (now - at > FORGOTTEN_MS) delete kept.forgotten[key];
      }
      const accounts = this.#merged();
      kept.series = addSeries(kept.series, accounts);
      const warnAt = this.#settings().warnAt;
      const several = accounts.length + unreadOf(kept, this.#file, accounts).length > 1;
      for (const a of accounts) {
        // An account not logged in now raises nothing from a reading from before: only the
        // file's fresh ones.
        if (!a.active && (a.source !== 'file' || now - a.readAt > FRESH_MS)) continue;
        noteLimits(this.o.db, a.limits, kept.told, warnAt, now, {
          key: a.key,
          named: several ? (a.label ?? 'an unnamed account') : null,
        });
      }
      saveKept(this.o.db, kept, now);
    } catch (error) {
      console.error('vitrine: plan limits could not be kept:', error);
    }
    if (tell) this.o.notify();
  }

  /** What holds back work of this kind that starts by itself now; null when nothing does. */
  held(kind: StartKind, now = this.#now()): PlanHeld | null {
    return heldByPlan(kind, {
      accounts: countedAccounts(this.#kept, this.#file),
      rules: planShareRules(getSettings(this.o.db)),
      now,
    });
  }

  /** GET /api/usage/limits. */
  response(): PlanLimitsResponse {
    const s = this.#settings();
    const k = this.#kept;
    const now = this.#now();
    const merged = this.#merged();
    const accounts = withForecasts(merged, k.series, now);
    const active = merged.find((a) => a.active) ?? null;
    return {
      // As read: the forecasts are in `accounts`.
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
      accounts,
      accountsFileProblem: s.on ? this.#file.problem : null,
      accountsFrom: s.on ? this.#file.from : null,
      unread: s.on ? unreadOf(k, this.#file, merged) : [],
      activeReadAt: activeOf(k)?.limits.readAt ?? null,
      together: s.on ? togetherOf(merged, k.series, now) : [],
      held: s.on ? this.held('routine', now) : null,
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

/**
 * When the spent window of the active account resets, for a stop that does not say (`window` names
 * it, or null): the latest of those spent, since going on needs all of them back. Null when none is.
 */
export function spentReset(db: Db, window: string | null, now: number): number | null {
  const active = activeOf(loadKept(db));
  const resets = (active?.limits.windows ?? [])
    .filter((w) => (window === null || w.key === window) && levelOf(w, 0) === 'reached')
    .flatMap((w) => (w.resetsAt !== null && w.resetsAt > now ? [w.resetsAt] : []));
  return resets.length > 0 ? Math.max(...resets) : null;
}

const WHY: Record<PlanLimitsReason, string> = {
  'not-a-subscription': 'this login is not a Claude subscription (an API key or a cloud)',
  'no-login': 'Claude Code is not logged in',
  unavailable: 'Claude Code could not read them',
  unsupported: 'this version of the Agent SDK does not report them',
};

/**
 * A window in one line for the command and for sessions: "the 5-hour window: 62% used, resets at
 * 15:00; at this rate spent at 14:20, 40 min before it resets". The week says its pace too.
 */
export function windowLine(w: PlanLimitWindow, now: number, prefs: TimePrefs = {}): string {
  const time = (at: number) => resetClock(at, now, prefs);
  const name = windowPhrase(w);
  if (hasReset(w, now)) return `${name}: has reset since it was read`;
  const resets = w.resetsAt === null ? '' : `, resets at ${time(w.resetsAt)}`;
  const f = w.forecast ?? null;
  const said = [
    f ? rateWords(f, w.resetsAt, time) : null,
    f && w.kind !== 'five-hour' ? paceWords(f.ahead) : null,
  ].filter(Boolean);
  return `${name}: ${Math.round(w.usedPercent)}% used${resets}${said.length > 0 ? `; ${said.join('; ')}` : ''}`;
}

/** The accounts together, a sentence per kind of window that has one. */
export const togetherLines = (
  together: readonly PlanTogether[],
  now: number,
  prefs: TimePrefs = {},
): string[] => together.flatMap((t) => togetherWords(t, (at) => resetClock(at, now, prefs)) ?? []);

export const agoText = (at: number, now: number): string => {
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
  await file.poll(accountsAsk(settings), now);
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

/** `vitrine usage`, and what the helper reads, as lines: each account's windows, all of them together, what waits. */
export function usageLines(
  d: Pick<LimitsNow, 'accounts' | 'together'>,
  o: {
    now: number;
    held: PlanHeld | null;
    keepFrom: number;
    prefs?: TimePrefs;
    whose?: 'you' | 'the owner';
  },
): string[] {
  const { now, prefs = {} } = o;
  const accounts = d.accounts.flatMap((a) => [
    `${a.label ?? 'The account in use'}${a.active && d.accounts.length > 1 ? ' (active)' : ''}, read ${agoText(a.readAt, now)}`,
    ...a.windows.map((w) => `  ${windowLine(w, now, prefs)}`),
  ]);
  const waits = o.held
    ? `Work that starts by itself: ${heldLine(o.held, (at) => resetClock(at, now, prefs), o.whose).replace('Held', 'held')}`
    : o.keepFrom > 0
      ? `Work that starts by itself runs; it waits once ${o.keepFrom}% of the 5-hour window is used (planKeepFrom)`
      : 'Work that starts by itself runs, whatever is used (planKeepFrom is 0)';
  return [...accounts, ...togetherLines(d.together, now, prefs), waits];
}
