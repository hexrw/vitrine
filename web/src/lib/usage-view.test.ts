import { describe, expect, test } from 'bun:test';
import type { SpendDay, SpendGroup, SpendPart, SpendTotals } from '@shared/types';
import { barsOf } from './usage-history';
import {
  averageOf,
  calendarOf,
  partsOf,
  sparkOf,
  stacksOf,
  ticksUpTo,
  together,
} from './usage-view';

const totals = (cost: number, output = cost * 1000): SpendTotals => ({
  replies: 1,
  input: 0,
  output,
  cacheRead: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  cacheRewrite: 0,
  webSearch: 0,
  toolCalls: 0,
  workMs: cost * 60_000,
  cost,
  costs: { input: 0, output: cost, cacheRead: 0, cacheWrite: 0, cacheRewrite: 0, webSearch: 0 },
  unpriced: 0,
});
const group = (key: string, cost: number): SpendGroup => ({
  key,
  label: null,
  total: totals(cost),
  sessions: 1,
});
const part = (key: string, cost: number): SpendPart => ({ key, cost, tokens: cost * 1000 });
const day = (on: string, parts: SpendPart[], sessions: number | null = 1): SpendDay => ({
  day: on,
  total: totals(parts.reduce((sum, p) => sum + p.cost, 0)),
  subagents: totals(0),
  sessions,
  parts: { project: parts, model: [], kind: [] },
});
const name = (g: SpendGroup) => g.key || 'No project';

describe('the parts of a range', () => {
  test('most first, six with a colour, the rest together, what used nothing left out', () => {
    const { shown, rest } = partsOf(
      [1, 2, 3, 4, 5, 6, 7, 8, 0].map((n) => group(`p${n}`, n)),
      true,
      name,
    );
    expect(shown.map((p) => p.key)).toEqual(['p8', 'p7', 'p6', 'p5', 'p4', 'p3']);
    expect(rest.map((p) => p.key)).toEqual(['p2', 'p1']);
    expect(shown[0]?.share).toBeCloseTo(8 / 36);
    expect(together(rest)).toMatchObject({ value: 3, tokens: 3000 });
  });

  test('by tokens with cost turned off', () => {
    const free = { ...group('local', 0), total: totals(0, 9000) };
    expect(partsOf([group('a', 1), free], true, name).shown.map((p) => p.key)).toEqual(['a']);
    expect(partsOf([group('a', 1), free], false, name).shown.map((p) => p.key)).toEqual([
      'local',
      'a',
    ]);
  });
});

describe('the chart’s columns', () => {
  const days = [
    day('2026-12-09', [part('shop', 3), part('blog', 1)]),
    day('2026-12-11', [part('blog', 2), part('docs', 0.5)]),
  ];

  test('each day by part, in the order asked for, others together, a quiet day empty', () => {
    const bars = barsOf(days, '2026-12-09', '2026-12-11');
    expect(stacksOf(bars, 'project', ['blog', 'shop'], true)).toEqual([
      { values: [1, 3], other: 0, total: 4 },
      { values: [0, 0], other: 0, total: 0 },
      { values: [2, 0], other: 0.5, total: 2.5 },
    ]);
    expect(stacksOf(bars, 'project', ['blog'], false)[0]).toEqual({
      values: [1000],
      other: 3000,
      total: 4000,
    });
  });

  test('a week’s column adds its days; a day that does not say what it went to is all other', () => {
    const weeks = barsOf(days, '2026-11-01', '2026-12-31');
    const week = stacksOf(weeks, 'project', ['blog', 'shop'], true).find((s) => s.total > 0);
    expect(week).toEqual({ values: [3, 3], other: 0.5, total: 6.5 });
    const { parts: _parts, ...older } = days[0] as SpendDay;
    const old = barsOf([older], '2026-12-09', '2026-12-10');
    expect(stacksOf(old, 'project', ['blog'], true)[0]).toEqual({
      values: [0],
      other: 4,
      total: 4,
    });
  });

  test('the average of the days, never of weeks or of one day', () => {
    expect(averageOf(barsOf(days, '2026-12-09', '2026-12-11'), true)).toBeCloseTo(6.5 / 3);
    expect(averageOf(barsOf(days, '2026-11-01', '2026-12-31'), true)).toBeNull();
    expect(averageOf(barsOf(days, '2026-12-09', '2026-12-09'), true)).toBeNull();
    expect(averageOf(barsOf([], '2026-12-09', '2026-12-11'), true)).toBeNull();
  });

  test('a tile’s small columns; none for one day, nor for sessions no longer kept', () => {
    const bars = barsOf(days, '2026-12-09', '2026-12-11');
    expect(sparkOf(bars, 'cost')).toEqual([4, 0, 2.5]);
    expect(sparkOf(bars, 'tokens')).toEqual([4000, 0, 2500]);
    expect(sparkOf(bars, 'work')).toEqual([240_000, 0, 150_000]);
    expect(sparkOf(bars, 'sessions')).toEqual([1, 0, 1]);
    expect(sparkOf(bars.slice(0, 1), 'cost')).toBeNull();
    const gone = barsOf([day('2026-12-09', [part('a', 1)], null)], '2026-12-09', '2026-12-11');
    expect(sparkOf(gone, 'sessions')).toBeNull();
    expect(sparkOf(gone, 'cost')).toEqual([1, 0, 0]);
  });
});

describe('the calendar', () => {
  const days = [
    day('2026-12-02', [part('a', 1)], 2),
    day('2026-12-03', [part('a', 8)], 5),
    day('2026-12-10', [part('a', 4)], null),
  ];

  test('whole weeks from the day a week starts on, each day a quarter of the busiest at a time', () => {
    // 1 Dec 2026 is a Tuesday.
    const range = { from: '2026-12-01', to: '2026-12-16', days };
    const monday = calendarOf(range, true, 1);
    expect(monday?.weeks.length).toBe(3);
    expect(monday?.weeks.every((w) => w.length === 7)).toBe(true);
    expect(monday?.weeks[0]?.[0]).toBeNull();
    expect(monday?.weeks[0]?.[1]).toEqual({ day: '2026-12-01', value: 0, step: 0, sessions: 0 });
    expect(monday?.weeks[0]?.slice(2, 4).map((d) => [d?.step, d?.sessions])).toEqual([
      [1, 2],
      [4, 5],
    ]);
    expect(monday?.weeks[1]?.[3]).toMatchObject({ step: 2, sessions: null });
    expect(monday?.most).toBe(8);
    expect(calendarOf(range, true, 0)?.weeks[0]?.[2]?.day).toBe('2026-12-01');
  });

  test('none for a short range, nor for one with nothing used', () => {
    expect(calendarOf({ from: '2026-12-01', to: '2026-12-07', days }, true, 1)).toBeNull();
    expect(calendarOf({ from: '2026-12-01', to: '2026-12-30', days: [] }, true, 1)).toBeNull();
  });
});

describe('the axis of the chart', () => {
  test('round steps to just past the most, four at the most', () => {
    expect(ticksUpTo(81.66)).toEqual([0, 25, 50, 75, 100]);
    expect(ticksUpTo(247)).toEqual([0, 100, 200, 300]);
    expect(ticksUpTo(63)).toEqual([0, 20, 40, 60, 80]);
    expect(ticksUpTo(0.82)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(ticksUpTo(4_000_000)).toEqual([0, 1e6, 2e6, 3e6, 4e6]);
    expect(ticksUpTo(0)).toEqual([0]);
  });
});
