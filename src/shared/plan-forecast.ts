// When a plan limit runs out at the rate it is used (docs/usage.md, "The forecast"): plain functions
// of the readings Vitrine keeps of each window, shared by the server, the command, the hooks and the
// page, their sentences included. Nothing here reads the store, a file or the clock.
//
//   the pace      the share of the window's time gone against the share of it used, as of the reading
//   the rate      from the readings of the last hour (5-hour window) or day (weekly), once they span
//                 long enough; else the window's own average since it began
//   what it says  spent; runs out before the reset, and when; lasts to the reset; or too early to
//                 say (little of the window gone, or the last reading too old to speak of a rate)
//
// A series holds the readings of one period of one window: a reset, or a figure that went down,
// begins it anew, so no rate is ever drawn across either.
import { hasReset, usedNow } from './plan-accounts.ts';
import type { PlanForecast, PlanLimitKind, PlanLimitWindow, PlanTogether } from './types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Resets this close together are one period: the endpoint's times can move by seconds. */
export const SAME_PERIOD_MS = 15 * MINUTE;
/** Little of the window gone (a share of its time) and little used: one turn looks like disaster. */
const EARLY_GONE = 5;
const EARLY_USED = 10;

/** How a kind of window is measured: its length, the readings its rate is drawn from. */
interface Measure {
  length: number;
  /** Readings this far back give the rate; a last reading older than this gives none. */
  back: number;
  /** They must span this long; else the window's average counts. */
  span: number;
}

const MEASURES: Partial<Record<PlanLimitKind, Measure>> = {
  'five-hour': { length: 5 * HOUR, back: HOUR, span: 15 * MINUTE },
  // A whole day, nights included: an afternoon alone would say a week is gone by Wednesday.
  weekly: { length: 7 * DAY, back: DAY, span: 20 * HOUR },
  'weekly-model': { length: 7 * DAY, back: DAY, span: 20 * HOUR },
};

/** One kept reading of a window: when, and the share used then (0 to 100). */
export interface LimitPoint {
  at: number;
  used: number;
}

/** The readings of one period of one window, oldest first. */
export interface LimitSeries {
  resetsAt: number | null;
  points: LimitPoint[];
}

type Read = Pick<PlanLimitWindow, 'kind' | 'usedPercent' | 'resetsAt'>;

const samePeriod = (a: number | null, b: number | null) =>
  a === b || (a !== null && b !== null && Math.abs(a - b) <= SAME_PERIOD_MS);

/** At most this many readings fall into the time a rate is drawn from. */
const POINTS = 30;

/**
 * The series with a reading added: begun anew after a reset or a figure that went down (nothing
 * used so far explains it), thinned so that a busy day stays a few dozen points, and cut to what a
 * rate is drawn from. The same reading again, or an older one, changes nothing.
 */
export function addReading(
  series: LimitSeries | undefined,
  w: Read,
  at: number,
): LimitSeries | undefined {
  const measure = MEASURES[w.kind];
  if (!measure) return series;
  const point = { at, used: w.usedPercent };
  const last = series?.points.at(-1);
  if (!series || !last || !samePeriod(series.resetsAt, w.resetsAt)) {
    // An older reading of the period before never takes a newer one's place.
    return last && at <= last.at ? series : { resetsAt: w.resetsAt, points: [point] };
  }
  if (at <= last.at) return series;
  if (point.used < last.used) return { resetsAt: w.resetsAt, points: [point] };
  const points = [...series.points];
  const before = points.at(-2);
  // The last one always stands; the one before it only when it is far enough from its own.
  if (before && last.at - before.at < measure.back / POINTS) points.pop();
  points.push(point);
  // One reading at the edge or before it stays, so what is kept spans the whole time.
  const edge = at - measure.back;
  const first = points.findLastIndex((p) => p.at <= edge);
  return { resetsAt: w.resetsAt, points: first > 0 ? points.slice(first) : points };
}

/** Percent of the window used per millisecond; null when it is too early, or too old, to say. */
function rateOf(
  w: Read & { resetsAt: number },
  readAt: number,
  series: LimitSeries | undefined,
  now: number,
): number | null {
  const measure = MEASURES[w.kind];
  if (!measure || now - readAt > measure.back) return null;
  const first = series && samePeriod(series.resetsAt, w.resetsAt) ? series.points[0] : undefined;
  if (first && readAt - first.at >= measure.span) {
    return Math.max(0, w.usedPercent - first.used) / (readAt - first.at);
  }
  const gone = readAt - (w.resetsAt - measure.length);
  if (gone <= 0) return null;
  if ((gone / measure.length) * 100 < EARLY_GONE && w.usedPercent < EARLY_USED) return null;
  return w.usedPercent / gone;
}

/**
 * What one window comes to: null for one with no known length or reset, and for one whose reset has
 * passed. The pace is as of the reading, so the mark and the bar beside it speak of one moment.
 */
export function forecastOf(
  w: Read,
  readAt: number,
  series: LimitSeries | undefined,
  now: number,
): PlanForecast | null {
  const measure = MEASURES[w.kind];
  const { resetsAt } = w;
  if (!measure || resetsAt === null || resetsAt <= now) return null;
  const gone = ((readAt - (resetsAt - measure.length)) / measure.length) * 100;
  const even = Math.min(100, Math.max(0, gone));
  const pace = { even, ahead: w.usedPercent - even };
  if (w.usedPercent >= 100) return { ...pace, says: 'spent', emptyAt: null };
  const rate = rateOf({ ...w, resetsAt }, readAt, series, now);
  if (rate === null) return { ...pace, says: 'early', emptyAt: null };
  if (rate <= 0) return { ...pace, says: 'lasts', emptyAt: null };
  const emptyAt = Math.max(now, Math.round(readAt + (100 - w.usedPercent) / rate));
  return emptyAt < resetsAt
    ? { ...pace, says: 'runs-out', emptyAt }
    : { ...pace, says: 'lasts', emptyAt: null };
}

/** One account's window with what is kept of it, for the accounts taken together. */
export interface AccountWindow {
  window: PlanLimitWindow;
  readAt: number;
  series: LimitSeries | undefined;
}

/**
 * The accounts taken together, for a person who goes on with the next one when one is spent: what
 * all of them have left, at the rate of the one in use (one is used at a time, so the highest rate
 * known, never their sum), against the first reset that gives any of it back. Null with fewer than
 * two accounts.
 */
export function forecastTogether(
  kind: 'five-hour' | 'weekly',
  accounts: readonly AccountWindow[],
  now: number,
): PlanTogether | null {
  const known = accounts.filter((a) => a.window.kind === kind);
  if (known.length < 2) return null;
  const mean = (of: readonly number[]) => of.reduce((sum, n) => sum + n, 0) / of.length;
  const used = known.map((a) => usedNow(a.window, now));
  const open = known.filter((a) => !hasReset(a.window, now) && a.window.resetsAt !== null);
  const paces = open
    .map((a) => forecastOf(a.window, a.readAt, a.series, now))
    .filter((f): f is PlanForecast => f !== null);
  const resets = open
    .filter((a) => a.window.usedPercent > 0)
    .map((a) => a.window.resetsAt as number);
  const resetsAt = resets.length > 0 ? Math.min(...resets) : null;
  const base = {
    kind,
    accounts: known.length,
    used: mean(used),
    ahead: paces.length === known.length ? mean(paces.map((f) => f.ahead)) : null,
    resetsAt,
    emptyAt: null,
  };
  const left = used.reduce((sum, u) => sum + (100 - Math.min(100, u)), 0);
  if (left <= 0) return { ...base, says: 'spent' };
  const rates = open
    .map((a) =>
      rateOf({ ...a.window, resetsAt: a.window.resetsAt as number }, a.readAt, a.series, now),
    )
    .filter((r): r is number => r !== null);
  if (rates.length === 0) return { ...base, says: 'early' };
  const rate = Math.max(...rates);
  if (rate <= 0) return { ...base, says: 'lasts' };
  const emptyAt = Math.round(now + left / rate);
  return resetsAt !== null && emptyAt < resetsAt
    ? { ...base, says: 'runs-out', emptyAt }
    : { ...base, says: 'lasts' };
}

// ------------------------------------------------------------------ the words

/** Ahead of an even pace by this many points or more is worth a word; under it, use is even. */
export const AHEAD_FROM = 5;

/** "50 min", "3 h 10 min", "2 d 4 h". */
export function lengthWords(ms: number): string {
  const min = Math.max(1, Math.round(ms / MINUTE));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`;
  const hours = Math.round(min / 60);
  return hours % 24 === 0 ? `${hours / 24} d` : `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

/**
 * What a forecast says of a limit, to follow its name: "at this rate spent at 14:20, 50 min before
 * it resets", "lasts to the reset at this rate"; null when it is too early to say, or it is spent
 * (the figure says so). `time` writes a moment as the reader's clock does.
 */
export function rateWords(
  f: Pick<PlanForecast, 'says' | 'emptyAt'>,
  resetsAt: number | null,
  time: (at: number) => string,
): string | null {
  if (f.says === 'lasts') return 'lasts to the reset at this rate';
  if (f.says !== 'runs-out' || f.emptyAt === null || resetsAt === null) return null;
  return `at this rate spent at ${time(f.emptyAt)}, ${lengthWords(resetsAt - f.emptyAt)} before it resets`;
}

/** "12 points ahead of an even pace", "8 points behind an even pace", "on an even pace". */
export function paceWords(ahead: number): string {
  const points = Math.round(Math.abs(ahead));
  if (points < AHEAD_FROM) return 'on an even pace';
  return `${points} points ${ahead > 0 ? 'ahead of' : 'behind'} an even pace`;
}

/**
 * The accounts together in one sentence: "Across 2 accounts, the 5-hour windows are all spent at
 * 14:40 at this rate, 20 min before the first resets".
 */
export function togetherWords(t: PlanTogether, time: (at: number) => string): string | null {
  const what = t.kind === 'five-hour' ? 'the 5-hour windows' : 'the weekly limits';
  const across = `Across ${t.accounts} accounts,`;
  if (t.says === 'spent') {
    return `${across} ${what} are all spent${t.resetsAt === null ? '' : `: the first resets at ${time(t.resetsAt)}`}`;
  }
  if (t.says === 'runs-out' && t.emptyAt !== null && t.resetsAt !== null) {
    return `${across} ${what} are all spent at ${time(t.emptyAt)} at this rate, ${lengthWords(t.resetsAt - t.emptyAt)} before the first resets`;
  }
  return t.says === 'lasts' ? `${across} ${what} last to the first reset at this rate` : null;
}
