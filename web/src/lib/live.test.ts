import { describe, expect, test } from 'bun:test';
import { isStale, LIVE_KEYS, parseChange } from './live';

describe('parseChange', () => {
  test('reads the sessions a change names', () => {
    expect(parseChange('{"at":5,"sessions":["a","b"]}')).toEqual({ at: 5, sessions: ['a', 'b'] });
  });

  test('null, a missing list or anything unreadable means anything may have changed', () => {
    expect(parseChange('{"at":5,"sessions":null}')).toEqual({ at: 5, sessions: null });
    expect(parseChange('{"at":5}')).toEqual({ at: 5, sessions: null });
    expect(parseChange('not json')).toEqual({ at: 0, sessions: null });
    expect(parseChange('{"at":5,"sessions":[1]}')).toEqual({ at: 5, sessions: null });
  });
});

describe('isStale', () => {
  test('a change naming sessions refreshes those sessions and every list, not other sessions', () => {
    const sessions = ['a'];
    expect(isStale(['session', 'a'], sessions)).toBe(true);
    expect(isStale(['activity', 'a'], sessions)).toBe(true);
    expect(isStale(['decisions', 'a'], sessions)).toBe(true);
    expect(isStale(['session', 'b'], sessions)).toBe(false);
    expect(isStale(['report', 'b'], sessions)).toBe(false);
    expect(isStale(['usage', 'b'], sessions)).toBe(false);
    expect(isStale(['board'], sessions)).toBe(true);
    expect(isStale(['days', '2026-12-01', '2026-12-03'], sessions)).toBe(true);
    expect(isStale(['work-item', 'w1'], sessions)).toBe(true);
  });

  test('a change without a list refreshes everything live', () => {
    for (const key of LIVE_KEYS) expect(isStale([key, 'x'], null)).toBe(true);
  });

  test('never what is not live: diffs, searches, stored files, the data browser', () => {
    for (const key of ['diff', 'file-diff', 'search', 'file-head', 'data-rows', 'data-query']) {
      expect(isStale([key, 'a'], null)).toBe(false);
    }
  });

  test('an empty list touches no session but still the lists', () => {
    expect(isStale(['session', 'a'], [])).toBe(false);
    expect(isStale(['board'], [])).toBe(true);
  });
});
