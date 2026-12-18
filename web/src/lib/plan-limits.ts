// The plan's limits in words (docs/usage.md, "Plan limits"): each window's name, how loud it is,
// when it resets, how old the read is and the one-line summary other screens show. Plain data
// only; the words come from glossary-usage.ts.
import type { PlanLimitSeverity, PlanLimitsResponse, PlanLimitWindow } from '@shared/types';
import { ago, clockTime, language } from './format';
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
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(at));
  return `${weekday} ${time}`;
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
}

export function limitRows(r: PlanLimitsResponse, locale?: string): LimitRow[] {
  return (r.limits?.windows ?? []).map((w) => ({
    key: w.key,
    label: windowLabel(w),
    percent: Math.round(w.usedPercent),
    tone: toneOf(w, r.warnAt),
    reset: resetText(w.resetsAt, r.now, locale),
  }));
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
