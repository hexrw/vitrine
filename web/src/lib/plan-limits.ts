// The plan's limits in words (docs/usage.md, "Plan limits"): each window's name, how loud it is,
// when it resets, how old the read is and the one-line summary other screens show. Plain data
// only; the words come from glossary-usage.ts.
import { hasReset, UNKNOWN_ACCOUNT, usedNow } from '@shared/plan-accounts';
import { paceWords, rateWords, togetherWords } from '@shared/plan-forecast';
import { weekdayText } from '@shared/time-format';
import type {
  PlanLimitSeverity,
  PlanLimitsAccount,
  PlanLimitsResponse,
  PlanLimitWindow,
} from '@shared/types';
import { ago, clockTime, language, timePrefsNow } from './format';
import { USAGE } from './glossary-usage';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The window's name on screen. */
export function windowLabel(w: Pick<PlanLimitWindow, 'kind' | 'label'>): string {
  const words = USAGE.limits.windows;
  switch (w.kind) {
    case 'five-hour':
      return words.fiveHour;
    case 'weekly':
      return words.weekly;
    case 'weekly-model':
      return words.weeklyModel(w.label);
    default:
      return w.label;
  }
}

/**
 * How loud a window is: what Claude Code said when it said it, else from its share used: reached
 * at 100, a warning from `warnAt` (0: never from the share alone).
 */
export function toneOf(
  w: Pick<PlanLimitWindow, 'usedPercent' | 'severity'>,
  warnAt: number,
): PlanLimitSeverity {
  if (w.severity === 'critical' || w.usedPercent >= 100) return 'critical';
  if (w.severity === 'warning' || (warnAt > 0 && w.usedPercent >= warnAt)) return 'warning';
  return 'normal';
}

/** A time left in the two largest units that read naturally: "2 h 10 min", "3 d 4 h". */
export function timeLeft(ms: number): string {
  if (ms < MINUTE) return USAGE.limits.underMinute;
  if (ms < HOUR) return `${Math.round(ms / MINUTE)} min`;
  if (ms < DAY) {
    const h = Math.floor(ms / HOUR);
    const m = Math.round((ms - h * HOUR) / MINUTE);
    return m === 0 || m === 60 ? `${m === 60 ? h + 1 : h} h` : `${h} h ${m} min`;
  }
  const d = Math.floor(ms / DAY);
  const h = Math.round((ms - d * DAY) / HOUR);
  return h === 0 || h === 24 ? `${h === 24 ? d + 1 : d} d` : `${d} d ${h} h`;
}

/** The reset's time: "14:00" today, "Fri 14:00" on another day. */
export function resetTime(at: number, now: number, locale: string = language()): string {
  const time = clockTime(at, locale);
  if (new Date(at).toDateString() === new Date(now).toDateString()) return time;
  return `${weekdayText(new Date(at).getDay(), timePrefsNow(), locale)} ${time}`;
}

/** "resets in 2 h 10 min (14:00)"; null when the reset is not known. */
export function resetText(at: number | null, now: number, locale?: string): string | null {
  if (at === null) return null;
  if (at <= now) return USAGE.limits.resetPassed;
  return USAGE.limits.resetsIn(timeLeft(at - now), resetTime(at, now, locale));
}

/** "read 3 min ago". */
export function readText(readAt: number, now: number): string {
  return USAGE.limits.read(ago(readAt, now));
}

/** A window as one row of the block. */
export interface LimitRow {
  key: string;
  label: string;
  percent: number;
  tone: PlanLimitSeverity;
  reset: string | null;
  /** Where an even use would stand on the bar, percent; null when not known. */
  even: number | null;
  /** What it comes to at this rate, and for the week its pace; null when nothing can be said. */
  forecast: string | null;
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A window's forecast in one line: "At this rate spent at 14:20, 50 min before it resets", for the
 * week with its pace ("12 points ahead of an even pace"). Null once its reset has passed.
 */
export function forecastLine(
  w: Pick<PlanLimitWindow, 'kind' | 'resetsAt' | 'forecast'>,
  now: number,
  locale?: string,
): string | null {
  const f = w.forecast;
  if (!f || hasReset(w, now) || f.says === 'spent') return null;
  const rate = rateWords(f, w.resetsAt, (at) => resetTime(at, now, locale));
  const pace = w.kind === 'five-hour' ? null : paceWords(f.ahead);
  const said = [rate, pace].filter((part): part is string => part !== null);
  return said.length > 0 ? capital(said.join('; ')) : null;
}

/** The accounts taken together, a sentence per kind of window that has one. */
export const togetherLines = (r: PlanLimitsResponse, locale?: string): string[] =>
  r.reason === 'off'
    ? []
    : (r.together ?? []).flatMap(
        (t) => togetherWords(t, (at) => resetTime(at, r.now, locale)) ?? [],
      );

/** That work which starts by itself waits now, until when and why; null when none does. */
export function heldNote(r: PlanLimitsResponse, locale?: string): string | null {
  const h = r.held;
  if (!h || r.reason === 'off' || (h.until !== null && h.until <= r.now)) return null;
  return USAGE.limits.held(h.until === null ? null : resetTime(h.until, r.now, locale));
}

export function limitRows(r: PlanLimitsResponse, locale?: string): LimitRow[] {
  // The forecasts come with the account's own windows; an older server sends none.
  const known = new Map(
    (r.accounts?.find((a) => a.active)?.windows ?? []).map((w) => [w.key, w.forecast ?? null]),
  );
  return (r.limits?.windows ?? []).map((w) => {
    const forecast = known.get(w.key) ?? null;
    return {
      key: w.key,
      label: windowLabel(w),
      percent: Math.round(w.usedPercent),
      tone: toneOf(w, r.warnAt),
      reset: resetText(w.resetsAt, r.now, locale),
      even: forecast && !hasReset(w, r.now) ? Math.round(forecast.even) : null,
      forecast: forecastLine({ ...w, forecast }, r.now, locale),
    };
  });
}

/**
 * The block's state in words when no rows show: not known yet, not a subscription, this version
 * does not report them, the read failed, off. Null when rows show.
 */
export function limitsState(r: PlanLimitsResponse): string | null {
  const words = USAGE.limits.state;
  if (r.reason === 'off') return words.off;
  if (r.limits && r.limits.windows.length > 0) return null;
  if (r.limits) return words.none;
  switch (r.reason) {
    case 'not-a-subscription':
      return words.notSubscription;
    case 'no-login':
      return words.noLogin;
    case 'unsupported':
      return words.unsupported;
    case 'unavailable':
      return words.unavailable;
    default:
      return words.notYet;
  }
}

/**
 * The one-line summary other screens show (the sidebar's Usage entry, the heavy-use notice): the
 * highest window when it is at `warnAt` or past it, or Claude Code warned on it; null otherwise,
 * and when the setting is off.
 */
export function limitsSummary(
  r: PlanLimitsResponse | undefined,
): { percent: number; label: string; tone: PlanLimitSeverity; text: string } | null {
  if (!r?.limits || r.reason === 'off') return null;
  const near = r.limits.windows
    .filter((w) => toneOf(w, r.warnAt) !== 'normal' && (w.resetsAt === null || w.resetsAt > r.now))
    .sort((a, b) => b.usedPercent - a.usedPercent)[0];
  if (!near) return null;
  const percent = Math.round(near.usedPercent);
  const label = windowLabel(near);
  return {
    percent,
    label,
    tone: toneOf(near, r.warnAt),
    text: USAGE.limits.summary(label, percent),
  };
}

/** From this share on, a window that runs out before its reset shows on the rail before it is near. */
const MARK_FROM = 50;

/**
 * The rail's small mark: the window near its limit (limitsSummary), else the one that runs out
 * before its reset at this rate once half of it is used; its words say when. Null for neither.
 */
export function limitsMark(
  r: PlanLimitsResponse | undefined,
): { percent: number; tone: PlanLimitSeverity; text: string } | null {
  if (!r || r.reason === 'off') return null;
  const windows = r.accounts?.find((a) => a.active)?.windows ?? r.limits?.windows ?? [];
  const lines = new Map(windows.map((w) => [windowLabel(w), forecastLine(w, r.now)]));
  const near = limitsSummary(r);
  const text = (label: string, summary: string) =>
    [summary, lines.get(label)].filter(Boolean).join('. ');
  if (near) return { percent: near.percent, tone: near.tone, text: text(near.label, near.text) };
  const early = windows
    .filter((w) => w.forecast?.says === 'runs-out' && w.usedPercent >= MARK_FROM)
    .filter((w) => !hasReset(w, r.now))
    .sort((a, b) => b.usedPercent - a.usedPercent)[0];
  if (!early) return null;
  const percent = Math.round(early.usedPercent);
  const label = windowLabel(early);
  return { percent, tone: 'warning', text: text(label, USAGE.limits.summary(label, percent)) };
}

// ------------------------------------------------------------ several accounts

/** The short label of an account ("ad…@example.com", or its organization's name). */
export { accountLabel } from '@shared/plan-accounts';

/** Every account's reading, the active one first; an older server's answer is its one account. */
export function accountsOf(r: PlanLimitsResponse): PlanLimitsAccount[] {
  if (r.accounts) return r.accounts;
  if (!r.limits) return [];
  return [
    {
      key: r.limits.accountKey ?? UNKNOWN_ACCOUNT,
      label: r.limits.accountLabel ?? null,
      active: true,
      readAt: r.limits.readAt,
      plan: r.limits.plan ?? null,
      windows: r.limits.windows,
      source: 'sdk',
    },
  ];
}

/** Whether the block shows a group per account: more than one is known. With one, as before. */
export const severalAccounts = (r: PlanLimitsResponse): boolean =>
  r.reason !== 'off' && accountsOf(r).length > 1;

/** An account's name on screen: its label, or "Unknown account". */
export const accountName = (a: Pick<PlanLimitsAccount, 'label'>): string =>
  a.label ?? USAGE.limits.accounts.unknown;

/**
 * An account's windows as rows. A window whose reset has passed shows as reset: 0% and "has reset
 * since it was read", never its old share (the server says so too; the page's clock moves on).
 */
export function accountRows(
  a: Pick<PlanLimitsAccount, 'windows'>,
  warnAt: number,
  now: number,
  locale?: string,
): LimitRow[] {
  return a.windows.map((w) => {
    const reset = hasReset(w, now);
    const shown = { usedPercent: usedNow(w, now), severity: reset ? null : (w.severity ?? null) };
    return {
      key: w.key,
      label: windowLabel(w),
      percent: Math.round(shown.usedPercent),
      tone: toneOf(shown, warnAt),
      reset: resetText(w.resetsAt, now, locale),
      even: w.forecast && !reset ? Math.round(w.forecast.even) : null,
      forecast: forecastLine(w, now, locale),
    };
  });
}

/**
 * The line on top with several accounts: the mean of their all-models weekly share, a window
 * reset since counting as 0 ("Weekly, across 2 accounts: 41% used"). The unknown account is left
 * out; null with fewer than two weekly figures.
 */
export function combinedWeekly(
  r: PlanLimitsResponse,
): { count: number; percent: number; text: string } | null {
  if (!severalAccounts(r)) return null;
  const shares = accountsOf(r)
    .filter((a) => a.key !== UNKNOWN_ACCOUNT)
    .map((a) => a.windows.find((w) => w.kind === 'weekly'))
    .filter((w): w is PlanLimitWindow => w !== undefined)
    .map((w) => usedNow(w, r.now));
  if (shares.length < 2) return null;
  const percent = Math.round(shares.reduce((sum, s) => sum + s, 0) / shares.length);
  return {
    count: shares.length,
    percent,
    text: USAGE.limits.accounts.combined(shares.length, percent),
  };
}

// ------------------------------------------------------------ folded to one line

/** A reading this old folds: the 5-hour window it read has ended since, whatever it said. */
export const STALE_AFTER = 5 * HOUR;

export const isStale = (readAt: number, now: number): boolean => now - readAt >= STALE_AFTER;

/** An account's weekly share in a few words; null when it has no weekly window. */
export function weeklyLine(a: Pick<PlanLimitsAccount, 'windows'>, now: number): string | null {
  const w = a.windows.find((one) => one.kind === 'weekly');
  return w ? USAGE.limits.line(windowLabel(w), Math.round(usedNow(w, now))) : null;
}

/**
 * An account's one line while its windows are folded: the limit that is near, when one is (the
 * highest), else its weekly share. Null when it has neither.
 */
export function accountLine(
  a: Pick<PlanLimitsAccount, 'windows'>,
  warnAt: number,
  now: number,
): { text: string; tone: PlanLimitSeverity } | null {
  const [near] = accountRows(a, warnAt, now)
    .filter((row) => row.tone !== 'normal')
    .sort((x, y) => y.percent - x.percent);
  if (near) return { text: USAGE.limits.line(near.label, near.percent), tone: near.tone };
  const text = weeklyLine(a, now);
  return text === null ? null : { text, tone: 'normal' };
}

/** Whether one of the account's limits is at the warning or past it. */
const limitNear = (a: Pick<PlanLimitsAccount, 'windows'>, warnAt: number, now: number): boolean =>
  accountRows(a, warnAt, now).some((row) => row.tone !== 'normal');

/** Whether an account starts folded: its reading is stale and none of its limits is near. */
export const accountFolds = (
  a: Pick<PlanLimitsAccount, 'readAt' | 'windows'>,
  warnAt: number,
  now: number,
): boolean => isStale(a.readAt, now) && !limitNear(a, warnAt, now);

/**
 * The block's one line and whether the block starts folded to it: every reading is stale and no
 * limit of any account is near. A near one is what the line says, also once the owner folds it.
 * Null without a reading: the block then says why in words.
 */
export function foldedLimits(
  r: PlanLimitsResponse,
): { folded: boolean; readAt: number; text: string | null; tone: PlanLimitSeverity } | null {
  const accounts = accountsOf(r);
  const [first] = accounts;
  if (!first || r.reason === 'off') return null;
  const readAt = Math.max(...accounts.map((a) => a.readAt));
  const near = accounts.find((a) => limitNear(a, r.warnAt, r.now));
  const line = near ? accountLine(near, r.warnAt, r.now) : null;
  return {
    folded: isStale(readAt, r.now) && !near,
    readAt,
    text:
      near && line
        ? [severalAccounts(r) ? accountName(near) : null, line.text].filter(Boolean).join(' · ')
        : (combinedWeekly(r)?.text ?? weeklyLine(first, r.now)),
    tone: line?.tone ?? 'normal',
  };
}
