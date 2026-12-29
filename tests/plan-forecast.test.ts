// When a plan limit runs out at this rate (src/shared/plan-forecast.ts, docs/usage.md "The
// forecast"): the pace, the rate from few or many readings, a reset between them, a figure that
// goes down, several accounts, the words.
import { describe, expect, test } from 'bun:test';
import {
  type AccountWindow,
  addReading,
  forecastOf,
  forecastTogether,
  type LimitSeries,
  lengthWords,
  paceWords,
  rateWords,
  togetherWords,
} from '../src/shared/plan-forecast.ts';
import type { PlanLimitKind, PlanLimitWindow } from '../src/shared/types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The 5-hour window began at T and resets five hours on. */
const T = Date.UTC(2026, 11, 28, 10, 0);
const RESET = T + 5 * HOUR;

const five = (usedPercent: number, resetsAt: number | null = RESET): PlanLimitWindow => ({
  key: 'five_hour',
  kind: 'five-hour',
  label: '5-hour',
  usedPercent,
  resetsAt,
});
const week = (usedPercent: number, resetsAt: number): PlanLimitWindow => ({
  ...five(usedPercent, resetsAt),
  key: 'seven_day',
  kind: 'weekly',
});

/** Readings of one window in turn: [when, share used, the reset it was read with]. */
function read(
  readings: readonly [number, number, number?][],
  kind: PlanLimitKind = 'five-hour',
): LimitSeries | undefined {
  let series: LimitSeries | undefined;
  for (const [at, used, resetsAt = RESET] of readings) {
    series = addReading(series, { kind, usedPercent: used, resetsAt }, at);
  }
  return series;
}

describe('the readings kept', () => {
  test('a reset between two readings begins them anew', () => {
    const series = read([
      [T, 80],
      [T + 30 * MINUTE, 95],
      [T + HOUR, 3, RESET + 5 * HOUR],
    ]);
    expect(series).toEqual({ resetsAt: RESET + 5 * HOUR, points: [{ at: T + HOUR, used: 3 }] });
  });

  test('a reset read a few seconds off is the same period', () => {
    const series = read([
      [T, 10],
      [T + 20 * MINUTE, 20, RESET + 40_000],
    ]);
    expect(series?.points.map((p) => p.used)).toEqual([10, 20]);
  });

  test('a figure that goes down begins them anew: nothing used explains it', () => {
    const series = read([
      [T, 40],
      [T + 20 * MINUTE, 60],
      [T + 40 * MINUTE, 30],
    ]);
    expect(series?.points).toEqual([{ at: T + 40 * MINUTE, used: 30 }]);
  });

  test('the same reading again, or an older one, changes nothing', () => {
    const series = read([
      [T, 10],
      [T + 20 * MINUTE, 20],
    ]);
    const again = addReading(series, five(20), T + 20 * MINUTE);
    expect(again).toBe(series);
    expect(addReading(series, five(5, RESET - 5 * HOUR), T - MINUTE)).toBe(series);
  });

  test('a busy hour stays a few dozen points and still spans the hour', () => {
    const series = read(
      Array.from({ length: 1200 }, (_, i): [number, number] => [T + i * 10_000, i / 20]),
    );
    const points = series?.points ?? [];
    expect(points.length).toBeLessThan(40);
    const [first, last] = [points[0], points.at(-1)];
    expect(last?.at).toBe(T + 1199 * 10_000);
    expect((last?.at ?? 0) - (first?.at ?? 0)).toBeGreaterThanOrEqual(HOUR);
  });
});

describe('one window', () => {
  test('one reading: the average since the window began', () => {
    // 60% in two hours: the other 40% take 80 minutes, so spent at 13:20, 100 before the reset.
    const now = T + 2 * HOUR;
    expect(forecastOf(five(60), now, undefined, now)).toEqual({
      even: 40,
      ahead: 20,
      says: 'runs-out',
      emptyAt: now + 80 * MINUTE,
    });
  });

  test('readings over the last hour: their own rate, not the average', () => {
    // Slow for three hours, then 30 points in the last one: 40% left lasts 80 minutes.
    const now = T + 3 * HOUR;
    const series = read([
      [T + 2 * HOUR, 30],
      [T + 2.5 * HOUR, 45],
      [now, 60],
    ]);
    expect(forecastOf(five(60), now, series, now)?.emptyAt).toBe(now + 80 * MINUTE);
  });

  test('a flat rate lasts, however much is used', () => {
    const now = T + 3 * HOUR;
    const series = read([
      [T + 2 * HOUR, 90],
      [now, 90],
    ]);
    expect(forecastOf(five(90), now, series, now)).toMatchObject({ says: 'lasts', emptyAt: null });
  });

  test('a slow use lasts to the reset', () => {
    const now = T + 4 * HOUR;
    expect(forecastOf(five(50), now, undefined, now)).toMatchObject({ says: 'lasts', ahead: -30 });
  });

  test('ten minutes in, one turn says nothing yet; a tenth used does', () => {
    const now = T + 10 * MINUTE;
    expect(forecastOf(five(6), now, undefined, now)?.says).toBe('early');
    expect(forecastOf(five(12), now, undefined, now)?.says).toBe('runs-out');
  });

  test('a reading over an hour old speaks of no rate', () => {
    const at = T + 2 * HOUR;
    expect(forecastOf(five(60), at, undefined, at + 61 * MINUTE)?.says).toBe('early');
  });

  test('spent, reset since, no reset known', () => {
    const now = T + 2 * HOUR;
    expect(forecastOf(five(100), now, undefined, now)?.says).toBe('spent');
    expect(forecastOf(five(60, now - MINUTE), T, undefined, now)).toBeNull();
    expect(forecastOf(five(60, null), now, undefined, now)).toBeNull();
    expect(forecastOf({ ...five(60), kind: 'other' }, now, undefined, now)).toBeNull();
  });

  test('a time never lies in the past', () => {
    // Read 50 minutes ago at a rate that had 10 minutes left.
    const at = T + 3 * HOUR;
    const now = at + 50 * MINUTE;
    const f = forecastOf(five(95), at, undefined, now);
    expect(f).toMatchObject({ says: 'runs-out', emptyAt: now });
  });

  test('the week: an afternoon of readings counts by the average, a day of them by its own rate', () => {
    const start = T - 2 * DAY;
    const reset = start + 7 * DAY;
    const busy = read(
      [
        [T - 4 * HOUR, 20, reset],
        [T, 30, reset],
      ],
      'weekly',
    );
    // 30% in two days: 70% more take 4 d 16 h, 8 h before the reset.
    expect(forecastOf(week(30, reset), T, busy, T)).toMatchObject({
      says: 'runs-out',
      emptyAt: T + Math.round((70 / 30) * 2 * DAY),
    });
    const day = read(
      [
        [T - DAY, 20, reset],
        [T, 30, reset],
      ],
      'weekly',
    );
    // 10 points a day: 70% more take seven days, past the reset.
    expect(forecastOf(week(30, reset), T, day, T)?.says).toBe('lasts');
  });
});

describe('several accounts', () => {
  const now = T + 3 * HOUR;
  const account = (window: PlanLimitWindow, readAt = now, series?: LimitSeries): AccountWindow => ({
    window,
    readAt,
    series,
  });

  test('one account is not several', () => {
    expect(forecastTogether('five-hour', [account(five(50))], now)).toBeNull();
  });

  test('one spent: what the other has left, at the rate of the one in use', () => {
    // The second went from 20 to 50 in the last hour: its half lasts 100 minutes. The first,
    // spent, resets in two hours: all are spent 20 minutes before that.
    const second = read([
      [now - HOUR, 20],
      [now, 50],
    ]);
    const both = [account(five(100)), account(five(50), now, second)];
    // The spent one's own rate, 100 points in three hours, is the higher: its use counts too.
    const spent = read([
      [now - HOUR, 80],
      [now - 40 * MINUTE, 100],
    ]);
    const t = forecastTogether(
      'five-hour',
      [account(five(100), now - 40 * MINUTE, spent), account(five(50), now, second)],
      now,
    );
    expect(t).toMatchObject({ accounts: 2, used: 75, says: 'runs-out', resetsAt: RESET });
    expect(forecastTogether('five-hour', both, now)?.emptyAt).toBe(now + 90 * MINUTE);
    expect(t?.emptyAt).toBe(now + 50 * MINUTE);
  });

  test('a fresh second account carries it past the first reset', () => {
    const t = forecastTogether('five-hour', [account(five(95)), account(five(0, null))], now);
    expect(t).toMatchObject({ says: 'lasts', ahead: null });
  });

  test('all spent: the first reset is told', () => {
    const t = forecastTogether(
      'five-hour',
      [account(five(100)), account(five(100, RESET + HOUR))],
      now,
    );
    expect(t).toMatchObject({ says: 'spent', resetsAt: RESET });
  });

  test('readings too old to speak of a rate say nothing', () => {
    const old = now - 2 * HOUR;
    const t = forecastTogether('five-hour', [account(five(60), old), account(five(70), old)], now);
    expect(t?.says).toBe('early');
  });

  test('the week: the mean pace of the accounts', () => {
    const reset = now + 3.5 * DAY;
    const t = forecastTogether('weekly', [account(week(80, reset)), account(week(40, reset))], now);
    expect(t).toMatchObject({ used: 60, ahead: 10 });
  });
});

describe('the words', () => {
  const time = (at: number) => new Date(at).toISOString().slice(11, 16);

  test('a window', () => {
    const says = { says: 'runs-out' as const, emptyAt: RESET - 50 * MINUTE };
    expect(rateWords(says, RESET, time)).toBe(
      'at this rate spent at 14:10, 50 min before it resets',
    );
    expect(rateWords({ says: 'lasts', emptyAt: null }, RESET, time)).toBe(
      'lasts to the reset at this rate',
    );
    expect(rateWords({ says: 'early', emptyAt: null }, RESET, time)).toBeNull();
  });

  test('the pace', () => {
    expect(paceWords(12.4)).toBe('12 points ahead of an even pace');
    expect(paceWords(-8)).toBe('8 points behind an even pace');
    expect(paceWords(2)).toBe('on an even pace');
  });

  test('the accounts together', () => {
    const base = { kind: 'five-hour' as const, accounts: 2, used: 75, ahead: null };
    expect(
      togetherWords({ ...base, says: 'runs-out', emptyAt: T + HOUR, resetsAt: T + 2 * HOUR }, time),
    ).toBe(
      'Across 2 accounts, the 5-hour windows are all spent at 11:00 at this rate, 1 h before the first resets',
    );
    expect(togetherWords({ ...base, says: 'spent', emptyAt: null, resetsAt: T }, time)).toBe(
      'Across 2 accounts, the 5-hour windows are all spent: the first resets at 10:00',
    );
    expect(togetherWords({ ...base, says: 'early', emptyAt: null, resetsAt: T }, time)).toBeNull();
  });

  test('lengths', () => {
    expect(
      [20_000, 50 * MINUTE, 190 * MINUTE, 2 * HOUR, 52 * HOUR, 48 * HOUR].map(lengthWords),
    ).toEqual(['1 min', '50 min', '3 h 10 min', '2 h', '2 d 4 h', '2 d']);
  });
});
