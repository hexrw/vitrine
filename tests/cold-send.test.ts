// The one rule for a send to a session whose prompt cache is gone (src/shared/cold-send.ts): the
// chat's confirm, the terminal's notice and To do's answer box all ask it.
import { describe, expect, test } from 'bun:test';
import { coldSend, DEFAULT_COLD_RULE } from '../src/shared/cold-send.ts';
import type { CacheStatus } from '../src/shared/types.ts';

const NOW = 1_800_000_000_000;
const cache = (expiresAt: number, tokens = 400_000): CacheStatus => ({
  refreshedAt: expiresAt - 3_600_000,
  expiresAt,
  lifetimeMs: 3_600_000,
  lifetimeFrom: 'default',
  tokens,
});
const CACHES = {
  alive: cache(NOW + 60_000),
  gone: cache(NOW - 60_000),
  unknown: null,
} as const;
const CONTEXTS = {
  under: { tokens: 120_000 },
  over: { tokens: 571_204 },
  unknown: null,
} as const;

describe('coldSend: cache × context × setting', () => {
  // [cache, context, setting on] → asks?
  const table: [keyof typeof CACHES, keyof typeof CONTEXTS, boolean, boolean][] = [
    ['alive', 'under', true, false],
    ['alive', 'over', true, false],
    ['alive', 'unknown', true, false],
    ['gone', 'under', true, false],
    ['gone', 'over', true, true],
    ['gone', 'unknown', true, false],
    ['unknown', 'under', true, false],
    ['unknown', 'over', true, false],
    ['unknown', 'unknown', true, false],
    ['alive', 'over', false, false],
    ['gone', 'over', false, false],
    ['unknown', 'over', false, false],
  ];
  for (const [c, x, on, asks] of table) {
    test(`cache ${c}, context ${x}, setting ${on ? 'on' : 'off'}: ${asks ? 'asks' : 'sends'}`, () => {
      const r = coldSend({ state: 'running', cache: CACHES[c], context: CONTEXTS[x] }, NOW, {
        ...DEFAULT_COLD_RULE,
        on,
      });
      expect(r.confirm).toBe(asks);
      expect(r.cache).toBe(c === 'alive' ? 'warm' : c);
    });
  }

  test('asleep counts as gone, whatever the cache says: waking it reads everything again', () => {
    const r = coldSend({ state: 'sleeping', cache: CACHES.alive, context: CONTEXTS.over }, NOW);
    expect(r).toEqual({ cache: 'gone', asleep: true, tokens: 571_204, confirm: true });
    expect(coldSend({ state: 'exited', cache: null, context: CONTEXTS.over }, NOW).confirm).toBe(
      true,
    );
  });

  test('the tokens named: the context, else the cache’s own count, else none', () => {
    expect(coldSend({ cache: CACHES.gone, context: CONTEXTS.under }, NOW).tokens).toBe(120_000);
    expect(coldSend({ cache: CACHES.gone, context: null }, NOW).tokens).toBe(400_000);
    expect(coldSend({ cache: null, context: null }, NOW).tokens).toBeNull();
  });

  test('the threshold is the setting’s: larger than it asks, as large does not', () => {
    const at = (overTokens: number) =>
      coldSend({ cache: CACHES.gone, context: { tokens: 300_000 } }, NOW, { on: true, overTokens })
        .confirm;
    expect(at(299_999)).toBe(true);
    expect(at(300_000)).toBe(false);
  });

  test('a compacted cache (lifetime 0) is gone', () => {
    const compacted = { ...cache(NOW + 60_000), lifetimeMs: 0 };
    expect(coldSend({ cache: compacted, context: CONTEXTS.over }, NOW).cache).toBe('gone');
  });
});
