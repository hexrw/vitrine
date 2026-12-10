import { describe, expect, test } from 'bun:test';
import type { CacheStatus } from '@shared/types';
import {
  cacheAlive,
  cacheShare,
  cacheShort,
  cacheState,
  cacheWords,
  compareCache,
  firstCache,
} from './cache';

const MIN = 60_000;
const NOW = Date.UTC(2026, 11, 7, 12, 0);

/** A cache refreshed `ago` minutes before NOW, living `life` minutes. */
const cache = (ago: number, life = 60, tokens = 412_000): CacheStatus => ({
  refreshedAt: NOW - ago * MIN,
  expiresAt: NOW - ago * MIN + life * MIN,
  lifetimeMs: life * MIN,
  lifetimeFrom: 'written',
  tokens,
});

describe("a cache's state", () => {
  test('alive, running out in its last ten minutes, urgent in its last three, then expired', () => {
    expect(cacheState(cache(26), NOW)).toBe('alive');
    expect(cacheState(cache(49), NOW)).toBe('alive');
    expect(cacheState(cache(50), NOW)).toBe('ending');
    expect(cacheState(cache(57), NOW)).toBe('urgent');
    expect(cacheState(cache(60), NOW)).toBe('expired');
    // A five-minute cache is running out from the start.
    expect(cacheState(cache(0, 5), NOW)).toBe('ending');
    expect(cacheState(cache(2, 5), NOW)).toBe('urgent');
  });

  test('nothing known shows nothing', () => {
    expect(cacheState(null, NOW)).toBeNull();
    expect(cacheState(undefined, NOW)).toBeNull();
    expect(cacheWords(null, NOW)).toBe('');
    expect(cacheAlive(null, NOW)).toBe(false);
  });

  test('the ring drains with the share of the lifetime left', () => {
    expect(cacheShare(cache(0), NOW)).toBe(1);
    expect(cacheShare(cache(45), NOW)).toBe(0.25);
    expect(cacheShare(cache(90), NOW)).toBe(0);
    expect(cacheShare({ ...cache(1, 0), lifetimeFrom: 'compacted' }, NOW)).toBe(0);
  });

  test('says in words how long it lives and what it holds, or what the next prompt pays again', () => {
    expect(cacheWords(cache(26), NOW)).toBe('Cache alive for 34 min · 412 k tokens cached');
    expect(cacheWords(cache(55.5), NOW)).toBe(
      'Cache running out: 4 min left · 412 k tokens cached',
    );
    expect(cacheWords(cache(59.5), NOW)).toBe(
      'Cache running out: under a minute left · 412 k tokens cached',
    );
    expect(cacheWords(cache(180), NOW)).toBe(
      'Cache expired 2 h ago · next prompt re-reads 412 k tokens',
    );
    expect(cacheWords(cache(60.5), NOW)).toBe(
      'Cache expired just now · next prompt re-reads 412 k tokens',
    );
    const compacted: CacheStatus = { ...cache(10, 0, 31_000), lifetimeFrom: 'compacted' };
    expect(cacheWords(compacted, NOW)).toBe(
      'Cache expired with the compaction 10 min ago · next prompt re-reads 31.0 k tokens',
    );
  });

  test('time left as short as a row allows', () => {
    expect(cacheShort(cache(26), NOW)).toBe('34m');
    expect(cacheShort(cache(57.5), NOW)).toBe('2m');
    expect(cacheShort(cache(59.5), NOW)).toBe('<1m');
  });
});

describe('soonest to expire', () => {
  test('alive by time left, then expired by most recently expired, then nothing known', () => {
    const list = [
      ['gone-long', cache(300)],
      ['unknown', null],
      ['fresh', cache(1)],
      ['gone-now', cache(61)],
      ['nearly', cache(58)],
      ['five', cache(1, 5)],
    ] as const;
    const sorted = [...list].sort((a, b) => compareCache(a[1], b[1], NOW)).map(([id]) => id);
    expect(sorted).toEqual(['nearly', 'five', 'fresh', 'gone-now', 'gone-long', 'unknown']);
  });

  test("a ticket's card shows the cache first in that order", () => {
    expect(firstCache([cache(300), null, cache(10), cache(50)], NOW)).toEqual(cache(50));
    expect(firstCache([null, cache(300), cache(200)], NOW)).toEqual(cache(200));
    expect(firstCache([null, undefined], NOW)).toBeNull();
  });
});
