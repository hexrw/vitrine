// What the Usage page draws from the usage history (GET /api/usage/history), worked out without a
// page: the parts of a range with the six that get a colour, the chart's stacked columns, the
// tiles' small columns, what took the most of it, and the calendar. docs/usage.md, "Where it shows".
import type { SpendDay, SpendGroup, SpendPart, UsageHistoryResponse } from '@shared/types';
import { addDays } from './days';
import type { UsageSplit } from './route-search';
import { SLOTS } from './usage-colour';
import { allTokens, type Bar, measure } from './usage-history';
import { spanOf } from './usage-range';

/** A project, a model or a kind in a range. */
export interface Part {
  key: string;
  label: string;
  /** What it is measured by: its cost, or its tokens with cost turned off. */
  value: number;
  /** Of all of them together, 0 to 1. */
  share: number;
  tokens: number;
  cost: number;
}

/**
 * The parts of a range, most first: those with a colour of their own, and the rest. A single one
 * past the sixth is drawn as "other" too: a colour says who it is, and there are six.
 */
export function partsOf(
  groups: readonly SpendGroup[],
  cost: boolean,
  name: (group: SpendGroup) => string,
): { shown: Part[]; rest: Part[] } {
  const all = groups
    .map((g) => ({ g, value: measure(g.total, cost) }))
    .filter((p) => p.value > 0)
    .sort((a, b) => b.value - a.value);
  const whole = all.reduce((sum, p) => sum + p.value, 0);
  const parts = all.map(({ g, value }) => ({
    key: g.key,
    label: name(g),
    value,
    share: value / whole,
    tokens: allTokens(g.total),
    cost: g.total.cost,
  }));
  return { shown: parts.slice(0, SLOTS.length), rest: parts.slice(SLOTS.length) };
}

/** Several parts as one: what the chart's "other" holds. */
export const together = (parts: readonly Part[]): Pick<Part, 'value' | 'share' | 'tokens'> => ({
  value: parts.reduce((sum, p) => sum + p.value, 0),
  share: parts.reduce((sum, p) => sum + p.share, 0),
  tokens: parts.reduce((sum, p) => sum + p.tokens, 0),
});

/** A column of the chart: what each of `keys` used in it, in their order, then all others. */
export interface Stack {
  values: number[];
  other: number;
  total: number;
}

/**
 * The chart's columns split by `keys`. Where a day does not say what it went to (an older server),
 * all of it is "other".
 */
export function stacksOf(
  bars: readonly Bar[],
  split: UsageSplit,
  keys: readonly string[],
  cost: boolean,
): Stack[] {
  const value = (p: SpendPart) => (cost ? p.cost : p.tokens);
  return bars.map((bar) => {
    const total = bar.total ? measure(bar.total, cost) : 0;
    const values = keys.map((key) =>
      bar.days
        .flatMap((d) => d.parts?.[split] ?? [])
        .filter((p) => p.key === key)
        .reduce((sum, p) => sum + value(p), 0),
    );
    const rest = total - values.reduce((sum, v) => sum + v, 0);
    // What adding up leaves behind is not a part of its own.
    return { values, other: rest > total * 1e-6 ? rest : 0, total };
  });
}

/** What a tile shows over the range's days or weeks. */
export type Measure = 'cost' | 'tokens' | 'sessions' | 'work';

/** A tile's small columns; null where the days do not say (sessions past their retention). */
export function sparkOf(bars: readonly Bar[], of: Measure): number[] | null {
  if (bars.length < 2) return null;
  const values: number[] = [];
  for (const { total, days } of bars) {
    if (of !== 'sessions') {
      values.push(!total ? 0 : of === 'work' ? total.workMs : measure(total, of === 'cost'));
      continue;
    }
    if (days.some((d) => d.sessions === null)) return null;
    // A session that works on two days of a week is one: a week shows its busiest day.
    values.push(Math.max(0, ...days.map((d) => d.sessions ?? 0)));
  }
  return values.some((v) => v > 0) ? values : null;
}

/** What a day of the range used on average; null for weeks, and where there is one day. */
export function averageOf(bars: readonly Bar[], cost: boolean): number | null {
  if (bars.length < 2 || bars.some((b) => b.from !== b.to || b.key !== b.from)) return null;
  const sum = bars.reduce((all, b) => all + (b.total ? measure(b.total, cost) : 0), 0);
  return sum > 0 ? sum / bars.length : null;
}

/** A day of the calendar. */
export interface CalendarDay {
  day: string;
  value: number;
  /** 0 for nothing used, else a quarter of the busiest day each: 1 to 4. */
  step: 0 | 1 | 2 | 3 | 4;
  sessions: number | null;
}

/** Shorter ranges get no calendar: a week of it says what the chart says. */
export const CALENDAR_FROM_DAYS = 14;

/**
 * The range as weeks of seven days, null for those outside it, the week starting on `weekStart` (0
 * Sunday, 1 Monday). Null for a range too short, and for one with nothing used.
 */
export function calendarOf(
  data: Pick<UsageHistoryResponse, 'from' | 'to' | 'days'>,
  cost: boolean,
  weekStart: 0 | 1,
): { weeks: (CalendarDay | null)[][]; most: number } | null {
  const n = spanOf(data.from, data.to);
  if (n < CALENDAR_FROM_DAYS) return null;
  const byDay = new Map<string, SpendDay>(data.days.map((d) => [d.day, d]));
  const most = Math.max(0, ...data.days.map((d) => measure(d.total, cost)));
  if (most <= 0) return null;
  const weekday = new Date(`${data.from}T12:00:00Z`).getUTCDay();
  const lead = (weekday - weekStart + 7) % 7;
  const cells: (CalendarDay | null)[] = Array.from({ length: lead }, () => null);
  for (let i = 0; i < n; i++) {
    const day = addDays(data.from, i);
    const d = byDay.get(day);
    const value = d ? measure(d.total, cost) : 0;
    const step = value > 0 ? (Math.max(1, Math.ceil((value / most) * 4)) as 1 | 2 | 3 | 4) : 0;
    cells.push({ day, value, step, sessions: d ? d.sessions : 0 });
  }
  while (cells.length % 7 > 0) cells.push(null);
  const weeks: (CalendarDay | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return { weeks, most };
}

/** The chart's axis: round steps from nothing to just past the most, four of them at the most. */
export function ticksUpTo(most: number): number[] {
  if (!(most > 0)) return [0];
  const rough = most / 4;
  const unit = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5].map((n) => n * unit).find((s) => s >= rough) ?? 10 * unit;
  return Array.from({ length: Math.ceil(most / step) + 1 }, (_, i) => i * step);
}
