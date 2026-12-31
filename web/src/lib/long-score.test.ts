// The score of a long-living session as its page draws it (lib/long-score.ts).
import { describe, expect, test } from 'bun:test';
import { NUMBER_WORDS, NUMBERS } from '@shared/long-score';
import type { LongScore } from '@shared/types';
import { helpedWords, scoreColumns, weekLine } from './long-score';

const HOUR = 3_600_000;
const days = ['2026-06-18', '2026-06-19', '2026-06-20'].map((day, i) => ({
  day,
  workMs: i === 1 ? 0 : 6 * HOUR,
}));

describe('a number’s columns', () => {
  test('stand against its highest day; a day without work is a gap, none counted is a line', () => {
    const columns = scoreColumns({ days }, { unit: 'per-10h', days: [4, null, 0] }, 'en-GB');
    expect(columns.map((c) => [c.height, c.today])).toEqual([
      [1, false],
      [null, false],
      [0, true],
    ]);
    expect(columns[0]?.title).toContain('18 Jun');
    expect(columns[0]?.title).toEndWith(': 4, in 6.0 h of work');
    expect(columns[1]?.title).toEndWith(': nothing to count');
  });

  test('nothing at all divides by nothing', () => {
    const columns = scoreColumns({ days }, { unit: 'share', days: [0, 0, 0] });
    expect(columns.map((c) => c.height)).toEqual([0, 0, 0]);
    expect(columns[0]?.title).toContain('0 %');
    expect(scoreColumns({ days: [] }, { unit: 'usd', days: [] })).toEqual([]);
  });

  test('every number has its name and what it is made from', () => {
    for (const key of NUMBERS) expect(NUMBER_WORDS[key].from.length).toBeGreaterThan(20);
  });
});

test('what the week held', () => {
  const week: LongScore['week'] = {
    workMs: 41 * HOUR,
    usd: 212,
    nudges: 12,
    wakes: 1,
    compactions: 6,
    checks: 0,
  };
  expect(weekLine({ week })).toBe(
    '41.0 h worked · 0 checks · went on by itself 12 times · 1 wake-up · 6 compactions · $212',
  );
});

test('whether a lesson helped, once something is known', () => {
  const helped = { before: 5, since: 0, days: 10 };
  expect(helpedWords({ ...helped, verdict: 'helped' })).toBe('helped: 5 before, 0 since');
  expect(helpedWords({ ...helped, since: 4, verdict: 'not-yet' })).toBe(
    'has not helped yet: 5 before, 4 since',
  );
  expect(helpedWords({ ...helped, verdict: 'early' })).toBeNull();
  expect(helpedWords(undefined)).toBeNull();
});
