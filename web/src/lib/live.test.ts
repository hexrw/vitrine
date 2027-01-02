import { describe, expect, test } from 'bun:test';
import {
  isQuick,
  isStale,
  LARGE_MS,
  LIVE_KEYS,
  missedChange,
  parseChange,
  refetchIn,
} from './live';

describe('parseChange', () => {
  test('reads the sessions a change names', () => {
    expect(parseChange('{"at":5,"sessions":["a","b"]}')).toEqual({
      at: 5,
      sessions: ['a', 'b'],
      only: null,
    });
  });

  test('null, a missing list or anything unreadable means anything may have changed', () => {
    expect(parseChange('{"at":5,"sessions":null}')).toEqual({ at: 5, sessions: null, only: null });
    expect(parseChange('{"at":5}')).toEqual({ at: 5, sessions: null, only: null });
    expect(parseChange('not json')).toEqual({ at: 0, sessions: null, only: null });
    expect(parseChange('{"at":5,"sessions":[1]}')).toEqual({ at: 5, sessions: null, only: null });
  });

  test('only: the kinds of answers that alone changed (the heavy slot)', () => {
    expect(parseChange('{"at":5,"sessions":null,"only":["slot"]}')).toEqual({
      at: 5,
      sessions: null,
      only: ['slot'],
    });
    expect(parseChange('{"at":5,"only":[2]}').only).toBeNull();
  });
});

test('missedChange: only a change since the page began may be missing from its answers', () => {
  expect(missedChange('{"ago":300}', 900)).toBe(true);
  expect(missedChange('{"ago":900}', 300)).toBe(false);
  expect(missedChange('{}', 900)).toBe(false);
  expect(missedChange('not json', 900)).toBe(false);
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

  test('the heavy slot: its own signal names no session, so only such a change asks again', () => {
    // The hook and `vitrine slot` write the slot's file; the server says so with no session named.
    expect(isStale(['slot'], null)).toBe(true);
    // A busy session's transcript does not move the slot: no refetch on every such change.
    expect(isStale(['slot'], ['a'])).toBe(false);
    expect(refetchIn(['slot'], 0, 1000, { hidden: false })).toBe(0);
  });

  test('the settings: a session’s change never moves them, a write of one names no session', () => {
    expect(isStale(['settings'], ['a'])).toBe(false);
    expect(isStale(['settings'], [])).toBe(false);
    expect(isStale(['settings'], null)).toBe(true);
    // Whether the Mac is kept awake follows the sessions that work.
    expect(isStale(['settings', 'keep-awake'], ['a'])).toBe(true);
  });

  test('the linked computers: their own signal asks their list again, a session’s change here does not', () => {
    expect(isStale(['computers'], null, ['computers'])).toBe(true);
    expect(isStale(['hosted-sessions'], null, ['computers'])).toBe(false);
    expect(isStale(['computers'], ['a'])).toBe(false);
    expect(isStale(['map'], null, ['map'])).toBe(true);
    expect(isStale(['map'], ['a'])).toBe(false);
    // After a gap, or a change nobody can name, it is asked with everything else.
    expect(isStale(['computers'], null)).toBe(true);
  });

  test('a change of the slot alone asks the slot again and nothing else', () => {
    expect(isStale(['slot'], null, ['slot'])).toBe(true);
    for (const key of LIVE_KEYS.filter((k) => k !== 'slot')) {
      expect(isStale([key, 'x'], null, ['slot'])).toBe(false);
    }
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

test('isQuick: the hosted sessions’ list and the settings themselves, not what else is live', () => {
  expect(LIVE_KEYS.filter((key) => isQuick([key]))).toEqual(['settings', 'hosted-sessions']);
  expect(isQuick(['settings', 'keep-awake'])).toBe(false);
  expect(isQuick([])).toBe(false);
});

describe('refetchIn', () => {
  const NOW = 1_000_000;
  test('a large stale answer waits out its interval since it came; a small one does not', () => {
    // The small ones (settings, a session's status in the hosted list): at once.
    expect(refetchIn(['settings'], NOW - 500, NOW, { hidden: false })).toBe(0);
    expect(refetchIn(['hosted-sessions'], NOW - 500, NOW, { hidden: false })).toBe(0);
    // The large ones: the board, a session with its items and records, its activity.
    for (const key of [['board'], ['session', 's1'], ['activity', 's1'], ['spend', 's1']]) {
      expect(refetchIn(key, NOW - 1000, NOW, { hidden: false })).toBe(LARGE_MS - 1000);
      expect(refetchIn(key, NOW - LARGE_MS, NOW, { hidden: false })).toBe(0);
    }
    // Never read yet, or in a round for changes that named no session: at once.
    expect(refetchIn(['board'], 0, NOW, { hidden: false })).toBe(0);
    expect(refetchIn(['board'], NOW - 1000, NOW, { hidden: false, urgent: true })).toBe(0);
  });

  test('nothing while the page is hidden; it catches up when the page shows', () => {
    expect(refetchIn(['board'], NOW - 60_000, NOW, { hidden: true })).toBeNull();
    expect(refetchIn(['session', 's1'], NOW - 60_000, NOW, { hidden: true })).toBeNull();
    expect(refetchIn(['board'], NOW, NOW, { hidden: true, urgent: true })).toBeNull();
  });
});
