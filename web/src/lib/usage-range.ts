// The Usage page's range (today, the last 7 or 30 days, or from-to), small enough for the router
// to work it out before the page loads.
import { addDays } from './iso-day';

/** Not numbers, so the address keeps them as words: `range=30d`. */
export type RangeKey = 'today' | '7d' | '30d' | 'custom';
export const RANGE_KEYS: readonly RangeKey[] = ['today', '7d', '30d', 'custom'];
export const DEFAULT_RANGE: RangeKey = '7d';
/** The longest range the server answers. */
export const MAX_RANGE_DAYS = 400;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day, YYYY-MM-DD. */
export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Days from `from` to `to`, both included (0 when `to` comes first). */
export function spanOf(from: string, to: string): number {
  if (!isDay(from) || !isDay(to) || to < from) return 0;
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000) + 1;
}

export interface Range {
  key: RangeKey;
  from: string;
  to: string;
  days: number;
}

/**
 * The range a page asks for: today, the last 7 or 30 days, or from-to (a custom range that is
 * not a real one, or longer than the server answers, falls back to the last 7 days).
 */
export function rangeOf(
  search: { range?: RangeKey; from?: string; to?: string },
  today: string,
): Range {
  const key = search.range ?? DEFAULT_RANGE;
  if (key === 'today') return { key, from: today, to: today, days: 1 };
  if (key === 'custom' && search.from && search.to) {
    const days = spanOf(search.from, search.to);
    if (days > 0 && days <= MAX_RANGE_DAYS) {
      return { key, from: search.from, to: search.to, days };
    }
  }
  const n = key === '30d' ? 30 : 7;
  return { key: key === '30d' ? '30d' : '7d', from: addDays(today, 1 - n), to: today, days: n };
}
