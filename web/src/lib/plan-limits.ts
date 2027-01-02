// The plan's limits in words (docs/usage.md, "Plan limits"): each window's name, how loud it is,
// when it resets, how old the read is and the one-line summary other screens show. Plain data
// only; the words come from glossary-usage.ts.

import {
  activeNow,
  activeWord,
  fullestNow,
  HOW_TO_READ,
  limitStateOf,
  limitsOverviewOf,
  overviewWords,
  stateWhy,
  stateWord,
  usableWords,
} from '@shared/limit-state';
import { hasReset, UNKNOWN_ACCOUNT, usedNow } from '@shared/plan-accounts';
import { paceWords, rateWords, togetherWords } from '@shared/plan-forecast';
import { weekdayText } from '@shared/time-format';
import type {
  LimitState,
  LimitStateName,
  PlanLimitSeverity,
  PlanLimitsAccount,
  PlanLimitsResponse,
  PlanLimitWindow,
} from '@shared/types';
import { ago, clockTime, language, timePrefsNow } from './format';
import { USAGE } from './glossary-usage';
import type { Shape } from './state-shape';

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

/**
 * The three steps a limit's colour has (`--level-*` in app.css): well within, getting close, nearly
 * spent or over. Null where its last reading says nothing certain about now: no colour then.
 */
export type Level = 'ok' | 'near' | 'spent';

const LEVELS: Record<LimitStateName, Level | null> = {
  fine: 'ok',
  reset: 'ok',
  ahead: 'near',
  nearly: 'spent',
  spent: 'spent',
  old: null,
  never: null,
};

/** A window as its card shows it. */
export interface LimitRow {
  key: string;
  kind: PlanLimitWindow['kind'];
  label: string;
  percent: number;
  tone: PlanLimitSeverity;
  /** The step its meter is coloured by: the state the window would give its card alone. */
  level: Level | null;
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

/**
 * Why no subscription shows, in words: not known yet, not a subscription, this version
 * does not report them, the read failed, off. Null when the active one has figures.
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
): { percent: number; tone: PlanLimitSeverity; level: Level; text: string } | null {
  if (!r || r.reason === 'off') return null;
  const windows = r.accounts?.find((a) => a.active)?.windows ?? r.limits?.windows ?? [];
  const lines = new Map(windows.map((w) => [windowLabel(w), forecastLine(w, r.now)]));
  const near = limitsSummary(r);
  const text = (label: string, summary: string) =>
    [summary, lines.get(label)].filter(Boolean).join('. ');
  if (near) {
    const { percent, tone } = near;
    return { percent, tone, level: 'spent', text: text(near.label, near.text) };
  }
  const early = windows
    .filter((w) => w.forecast?.says === 'runs-out' && w.usedPercent >= MARK_FROM)
    .filter((w) => !hasReset(w, r.now))
    .sort((a, b) => b.usedPercent - a.usedPercent)[0];
  if (!early) return null;
  const percent = Math.round(early.usedPercent);
  const label = windowLabel(early);
  return {
    percent,
    tone: 'warning',
    level: 'near',
    text: text(label, USAGE.limits.summary(label, percent)),
  };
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

/** An account's name on screen: its label, or "Unknown account". */
export const accountName = (a: Pick<PlanLimitsAccount, 'label'>): string =>
  a.label ?? USAGE.limits.accounts.unknown;

/**
 * An account's windows as rows. A window whose reset has passed shows as reset: 0% and "has reset
 * since it was read", never its old share (the server says so too; the page's clock moves on).
 */
export function accountRows(
  a: Pick<PlanLimitsAccount, 'windows'> & Partial<Pick<PlanLimitsAccount, 'readAt'>>,
  warnAt: number,
  now: number,
  locale?: string,
): LimitRow[] {
  return a.windows.map((w) => {
    const reset = hasReset(w, now);
    const shown = { usedPercent: usedNow(w, now), severity: reset ? null : (w.severity ?? null) };
    const state = limitStateOf({ readAt: a.readAt ?? now, windows: [w] }, { warnAt, now });
    return {
      key: w.key,
      kind: w.kind,
      label: windowLabel(w),
      percent: Math.round(shown.usedPercent),
      tone: toneOf(shown, warnAt),
      level: LEVELS[state.name],
      reset: resetText(w.resetsAt, now, locale),
      even: w.forecast && !reset ? Math.round(w.forecast.even) : null,
      forecast: forecastLine(w, now, locale),
    };
  });
}

// ------------------------------------------------------------ the screen

/** One subscription as its card shows it. */
export interface Subscription {
  key: string;
  name: string;
  /** The plan's name ("Max"), when the reading has it. */
  plan: string | null;
  /** "active now", or that it was when it was last read; null for the others. */
  active: string | null;
  state: LimitState;
  /** The state's word, with the time it is spent until. */
  word: string;
  /** Which window it is about, and what is the matter with it; null where the word says it all. */
  why: string | null;
  shape: Shape;
  tone: PlanLimitSeverity;
  /** The step its word and mark are coloured by. */
  level: Level | null;
  rows: LimitRow[];
  /** How much of its fullest window is used, percent: the one with the most room is named first. */
  used: number;
  /** Where the figures come from and how old they are; how to get some where there are none. */
  source: string;
  /** Whether its reading can be forgotten: not the active account's, nor one without a reading. */
  forgettable: boolean;
}

/** A state's mark: empty for reset, filling for ahead of pace and nearly spent, a cross for spent. */
const SHAPES: Record<LimitStateName, Shape> = {
  fine: 'done',
  ahead: 'elsewhere',
  nearly: 'elsewhere',
  spent: 'failed',
  reset: 'idle',
  old: 'asleep',
  never: 'asleep',
};
const TONES: Partial<Record<LimitStateName, PlanLimitSeverity>> = {
  nearly: 'warning',
  spent: 'critical',
};

/** A time in a line that wraps: "Fri 12:35 AM" stays in one piece. */
const timeAt = (now: number, locale?: string) => (at: number) =>
  resetTime(at, now, locale).replaceAll(' ', '\u00a0');

/** What a state shows as, whoever it is of. */
function stateShown(state: LimitState, now: number, locale?: string) {
  const why = stateWhy(state);
  return {
    state,
    word: stateWord(state, timeAt(now, locale)),
    why: why ? capital(why) : null,
    shape: SHAPES[state.name],
    tone: TONES[state.name] ?? ('normal' as const),
    level: LEVELS[state.name],
  };
}

/** A plan's name as people write it: "Max" for `max`. */
const planName = (plan: string | null): string | null =>
  plan ? capital(plan.replaceAll('_', ' ')) : null;

/**
 * Every subscription known here, the active one first, those without a reading last. Empty with
 * reading turned off and before anything was read; limitsState then says why.
 */
export function subscriptionsOf(r: PlanLimitsResponse, locale?: string): Subscription[] {
  if (r.reason === 'off') return [];
  const words = USAGE.limits.accounts;
  const o = { warnAt: r.warnAt, now: r.now };
  return [
    ...accountsOf(r).map((a) => ({
      ...stateShown(limitStateOf(a, o), r.now, locale),
      key: a.key,
      name: accountName(a),
      plan: planName(a.plan),
      // An older server does not say when; its reading's age is the nearest to it.
      active: a.active ? activeWord(r.activeReadAt ?? a.readAt, r.now) : null,
      rows: accountRows(a, r.warnAt, r.now, locale),
      used: fullestNow(a.windows, r.now),
      source:
        a.source === 'file'
          ? words.fromFile(ago(a.readAt, r.now))
          : words.fromClaude(ago(a.readAt, r.now)),
      forgettable: !a.active,
    })),
    ...(r.unread ?? []).map((u) => ({
      ...stateShown(limitStateOf(null, o), r.now, locale),
      key: u.key,
      name: accountName(u),
      plan: null,
      active: null,
      rows: [],
      used: 0,
      source: HOW_TO_READ,
      forgettable: false,
    })),
  ];
}

/** The windows a subscription is judged by, as its meters in a line show them: the week last. */
export const mainRows = (s: Pick<Subscription, 'rows'>): LimitRow[] =>
  (['five-hour', 'weekly'] as const).flatMap((kind) => s.rows.find((r) => r.kind === kind) ?? []);

/**
 * Which subscription Claude Code uses and how it stands, first on the screen whatever the others
 * do: "Claude Code uses ad…@example.com", "Fine: 5-hour window 42%, week 31%". Null while that is
 * not known.
 */
export function activeLine(
  r: PlanLimitsResponse,
  locale?: string,
): { of: Subscription; title: string; stands: string } | null {
  const of = subscriptionsOf(r, locale).find((s) => s.active !== null);
  if (!of) return null;
  const words = USAGE.limits.inUse;
  const now = activeNow(r.activeReadAt ?? r.limits?.readAt, r.now);
  const shares = mainRows(of).map((row) =>
    row.kind === 'five-hour' ? words.fiveHour(row.percent) : words.week(row.percent),
  );
  return {
    of,
    title: now ? words.now(of.name) : words.before(of.name),
    stands: shares.length > 0 ? `${of.word}: ${shares.join(', ')}` : of.word,
  };
}

/**
 * All of them in one line: "2 subscriptions · 1 usable now · week 43% together · next reset 15:00".
 * Null when none is known. `named`: under `usableLines`, without what those say.
 */
export function overviewLine(r: PlanLimitsResponse, locale?: string, named = false): string | null {
  if (r.reason === 'off') return null;
  const overview = limitsOverviewOf(accountsOf(r), r.unread?.length ?? 0, {
    warnAt: r.warnAt,
    now: r.now,
  });
  if (overview.subscriptions === 0) return null;
  // On a phone a line ends between two of its parts, never within one.
  const words = overviewWords(overview, timeAt(r.now, locale), named).split(' · ');
  return words.map((part) => part.replaceAll(' ', '\u00a0')).join(' · ') || null;
}

/** Which of them can be used now and which comes back first, by name; none when overviewLine says it all. */
export const usableLines = (r: PlanLimitsResponse, locale?: string): string[] =>
  usableWords(
    // A shortened address is one word: a line may break after its ellipsis else.
    subscriptionsOf(r, locale).map((s) => ({ ...s, name: s.name.replace('…@', '…\u2060@') })),
    timeAt(r.now, locale),
  );

/**
 * What stands over the cards when something is missing: the last read failed, or why the account
 * Claude Code is logged in as has no figures of its own. Null when nothing is.
 */
export function missingLine(r: PlanLimitsResponse): string | null {
  if (r.limits && r.reason && r.reason !== 'off') return USAGE.limits.lastFailed;
  if (r.reason === 'not-read' && accountsOf(r).length > 0) return USAGE.limits.activeUnknown;
  return limitsState(r);
}

/** When Claude Code was last asked, and from when it can be again; null before the first time. */
export function askedLine(r: PlanLimitsResponse): string | null {
  if (r.reason === 'off' || r.checkedAt === null) return null;
  const again = r.nextReadAt !== null && r.nextReadAt > r.now ? clockTime(r.nextReadAt) : null;
  return USAGE.limits.asked(resetTime(r.checkedAt, r.now), again);
}

/** Where the other subscriptions come from, or how they would; null from an older server. */
export function fromLine(r: PlanLimitsResponse): string | null {
  const words = USAGE.limits.from;
  const from = r.accountsFrom;
  if (from === undefined || r.reason === 'off') return null;
  if (from === null) {
    const known = accountsOf(r).length;
    return known === 0 ? null : known === 1 ? words.none : words.kept;
  }
  if (r.accountsFileProblem) return words.problem(from.path, r.accountsFileProblem);
  return from.found ? words.found(from.path) : words.named(from.path);
}
