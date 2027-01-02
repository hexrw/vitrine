import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  costOf,
  costTotal,
  modelKey,
  modelLabel,
  pricedModels,
  priceOf,
  rateOf,
} from '../src/core/prices.ts';

const none = { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, webSearch: 0 };
const M = 1_000_000;

describe('the price table', () => {
  // The page's own figures (https://platform.claude.com/docs/en/about-claude/pricing), per million
  // tokens: base input, 5m cache writes, 1h cache writes, cache hits, output.
  // biome-ignore format: a table
  const PAGE: [string, number, number, number, number, number][] = [
    ['claude-fable-5-2',  8,    10,    16,   0.2,   40],
    ['claude-fable-5-1',  10,   12.5,  20,   0.25,  50],
    ['claude-fable-5',    10,   12.5,  20,   1,     50],
    ['claude-opus-5-6',   4,    5,     8,    0.2,   20],
    ['claude-opus-5-5',   4,    5,     8,    0.2,   20],
    ['claude-opus-5',     5,    6.25,  10,   0.5,   25],
    ['claude-opus-4-8',   5,    6.25,  10,   0.5,   25],
    ['claude-opus-4-1',   15,   18.75, 30,   1.5,   75],
    ['claude-sonnet-5-6', 2,    2.5,   4,    0.1,   10],
    ['claude-sonnet-5-5', 2,    2.5,   4,    0.1,   10],
    ['claude-sonnet-5',   2,    2.5,   4,    0.2,   10],
    ['claude-sonnet-4-6', 3,    3.75,  6,    0.3,   15],
    ['claude-haiku-5-5',  0.1,  0.125, 0.2,  0.01,  0.5],
    ['claude-haiku-4-5',  1,    1.25,  2,    0.1,   5],
  ];

  test.each(PAGE)(
    '%s: each token kind and cache lifetime at its own rate',
    (model, input, w5m, w1h, read, output) => {
      const one = (kind: keyof typeof none) => costOf(model, '', { ...none, [kind]: M })?.[kind];
      expect(one('input')).toBeCloseTo(input, 6);
      expect(one('cacheWrite5m')).toBeCloseTo(w5m, 6);
      expect(one('cacheWrite1h')).toBeCloseTo(w1h, 6);
      expect(one('cacheRead')).toBeCloseTo(read, 6);
      expect(one('output')).toBeCloseTo(output, 6);
    },
  );

  test('every model of the table has a name and positive prices', () => {
    for (const [, price] of pricedModels()) {
      expect(price.name.length).toBeGreaterThan(0);
      expect(price.input).toBeGreaterThan(0);
      expect(price.output).toBeGreaterThan(price.input);
      expect(price.cacheRead).toBeGreaterThan(0);
      expect(price.cacheRead).toBeLessThanOrEqual(0.1);
    }
  });

  test('fast mode has its own prices, with the cache multipliers on top', () => {
    const fast = costOf('claude-opus-5-5', 'fast', {
      ...none,
      input: M,
      output: M,
      cacheWrite1h: M,
      cacheRead: M,
    });
    expect(fast?.input).toBeCloseTo(8, 6);
    expect(fast?.output).toBeCloseTo(40, 6);
    expect(fast?.cacheWrite1h).toBeCloseTo(16, 6);
    expect(fast?.cacheRead).toBeCloseTo(0.4, 6);
    expect(costOf('claude-fable-5-2', 'fast', { ...none, output: M })?.output).toBeCloseTo(80, 6);
    expect(costOf('claude-opus-5-6', 'fast', { ...none, output: M })?.output).toBeCloseTo(40, 6);
  });

  test('a long prompt on a model priced by prompt length, US-only inference and web searches', () => {
    const tokens = { input: 0, cacheRead: 150_000, cacheWrite: 0 };
    expect(rateOf('claude-haiku-5-5', tokens)).toBe('long');
    expect(rateOf('claude-haiku-5-5', { ...tokens, cacheRead: 90_000 })).toBe('');
    expect(rateOf('claude-opus-5-5', tokens)).toBe('');
    expect(rateOf('claude-opus-5-5', { ...tokens, speed: 'fast', geo: 'us' })).toBe('fast+us');
    expect(costOf('claude-haiku-5-5', 'long', { ...none, input: M })?.input).toBeCloseTo(0.5, 6);
    expect(costOf('claude-haiku-5-5', 'long', { ...none, cacheRead: M })?.cacheRead).toBeCloseTo(
      0.05,
      6,
    );
    expect(costOf('claude-opus-5-5', 'us', { ...none, output: M })?.output).toBeCloseTo(22, 6);
    expect(costOf('claude-opus-5-5', '', { ...none, webSearch: 1000 })?.webSearch).toBeCloseTo(
      10,
      6,
    );
  });

  test('ids from clouds, snapshots and context tags find their model', () => {
    expect(modelKey('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5');
    expect(modelKey('us.anthropic.claude-opus-5-5')).toBe('claude-opus-5-5');
    expect(modelKey('anthropic.claude-sonnet-4-5-20250929-v1:0')).toBe('claude-sonnet-4-5');
    expect(modelKey('claude-opus-4-5@20251101')).toBe('claude-opus-4-5');
    expect(modelKey('claude-opus-5[1m]')).toBe('claude-opus-5');
    expect(modelKey('claude-opus-4-0')).toBe('claude-opus-4');
    expect(priceOf('Claude-Opus-5-5')?.name).toBe('Opus 5.5');
    expect(modelLabel('claude-fable-5-2')).toBe('Fable 5.2');
  });

  test('a model the table does not know is not priced, and says so', () => {
    expect(priceOf('claude-opus-9')).toBeNull();
    expect(costOf('claude-opus-9', '', { ...none, output: M })).toBeNull();
    expect(costOf('some-local-model', '', none)).toBeNull();
    expect(modelLabel('claude-opus-9')).toBe('opus-9');
  });

  test('every model the application itself names has a price', () => {
    // A new default or a new choice in Settings without its row here would count as free.
    const src = join(import.meta.dir, '..', 'src');
    const named = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) => [
        ...readFileSync(join(src, file), 'utf8').matchAll(/'(claude-[a-z]+-\d[\w.-]*)'/g),
      ])
      .map((match) => match[1] ?? '');
    expect(named.length).toBeGreaterThan(20);
    expect(named.filter((model) => !priceOf(model))).toEqual([]);
  });

  test('a reply of several kinds adds up', () => {
    const parts = costOf('claude-opus-5-5', '', {
      input: 1_000,
      output: 2_000,
      cacheRead: 100_000,
      cacheWrite5m: 10_000,
      cacheWrite1h: 20_000,
      webSearch: 2,
    });
    expect(parts).not.toBeNull();
    // 0.004 + 0.04 + 0.02 + 0.05 + 0.16 + 0.02
    expect(costTotal(parts!)).toBeCloseTo(0.294, 9);
  });
});
