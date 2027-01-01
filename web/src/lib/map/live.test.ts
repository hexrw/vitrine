import { describe, expect, test } from 'bun:test';
import { keepsItsRow, liveIn, MOST_LIVE, previewsPath } from './live';

const node = (key: string, x: number, y: number, waits = false) => ({
  key,
  waits,
  rect: { x, y, w: 360, h: 240 },
});
const window = { x: 0, y: 0, w: 1440, h: 900 };
const keys = (nodes: { key: string }[]) => nodes.map((n) => n.key);

describe('who shows live', () => {
  test('the chosen one, then who waits, then the nearest to the middle', () => {
    const nodes = [
      node('corner', 0, 0),
      node('middle', 540, 330),
      node('beside', 900, 330),
      node('waits', 1080, 660, true),
      node('chosen', 0, 660),
    ];
    expect(keys(liveIn(nodes, window, 'chosen'))).toEqual([
      'chosen',
      'waits',
      'middle',
      'beside',
      'corner',
    ]);
    expect(keys(liveIn(nodes, window, 'chosen', 2))).toEqual(['chosen', 'waits']);
  });

  test('nobody out of the window, not even the chosen one or one that waits', () => {
    const nodes = [node('in', 0, 0), node('out', 2000, 0, true), node('chosen', 0, 2000)];
    expect(keys(liveIn(nodes, window, 'chosen'))).toEqual(['in']);
  });

  test('twelve at most', () => {
    const nodes = Array.from({ length: 30 }, (_, i) => node(`${i}`, (i % 6) * 200, i * 20));
    expect(liveIn(nodes, window, null)).toHaveLength(MOST_LIVE);
  });
});

test('the same sessions in another order keep the same stream', () => {
  expect(previewsPath({ chat: ['b', 'a'], screen: ['c'] })).toBe(
    '/api/map/previews?chat=a,b&screen=c',
  );
  expect(previewsPath({ chat: ['a', 'b'], screen: ['c'] })).toBe(
    previewsPath({ chat: ['b', 'a'], screen: ['c'] }),
  );
  expect(previewsPath({ chat: [], screen: ['c'] })).toBe('/api/map/previews?screen=c');
  expect(previewsPath({ chat: [], screen: [] })).toBeNull();
});

test('a table and a rule keep their rows, words go on in the next', () => {
  expect(['│ cart.ts │ 12 │', '╭──────────╮', '─'.repeat(80)].every(keepsItsRow)).toBe(true);
  expect(['● Done: the tests pass', '  - one', '-----', ''].some(keepsItsRow)).toBe(false);
});
