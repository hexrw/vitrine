// Where sessions stand on the map (src/shared/map-layout.ts): nothing overlaps, the same input
// gives the same answer, and whatever comes or goes moves nothing else. docs/map.md.
import { describe, expect, test } from 'bun:test';
import {
  boundsOf,
  freeSpot,
  type MapPlaces,
  NO_PLACES,
  nodeRect,
  place,
  REGION_GAP,
  type Rect,
  regionRect,
  sizeFor,
  type ToPlace,
} from '../src/shared/map-layout.ts';

/** `count` sessions over `regions` projects, most of them in the first few. */
const many = (count: number, regions: number): ToPlace[] =>
  Array.from({ length: count }, (_, i) => ({
    key: `s:${i}`,
    region: `p:${Math.floor(regions * (((i * 37) % count) / count) ** 2)}`,
    since: i,
  }));

const near = (a: Rect, b: Rect, gap: number): boolean =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Every region and card of these places that lies on, or too near, another. */
function clashes(places: MapPlaces): string[] {
  const found: string[] = [];
  const regions = new Map(places.regions.map((r) => [r.key, r]));
  const rects = places.regions.map((r) => ({ key: r.key, rect: regionRect(r) }));
  rects.forEach((a, i) => {
    for (const b of rects.slice(i + 1)) {
      if (near(a.rect, b.rect, REGION_GAP)) found.push(`${a.key} ${b.key}`);
    }
  });
  const cells = new Set<string>();
  for (const n of places.nodes) {
    const region = regions.get(n.region);
    if (!region || n.col >= region.cols || n.row >= region.rows) found.push(`${n.key} outside`);
    const cell = `${n.region} ${n.col}:${n.row}`;
    if (cells.has(cell)) found.push(`${n.key} on another`);
    cells.add(cell);
  }
  return found;
}

const at = (places: MapPlaces, key: string) => {
  const node = places.nodes.find((n) => n.key === key);
  const region = places.regions.find((r) => r.key === node?.region);
  return node && region ? nodeRect(region, node) : null;
};

/** The sessions of `before` that stand elsewhere in `after`. */
const shifted = (before: MapPlaces, after: MapPlaces): string[] =>
  before.nodes
    .filter((n) => at(after, n.key))
    .filter((n) => JSON.stringify(at(before, n.key)) !== JSON.stringify(at(after, n.key)))
    .map((n) => n.key);

describe('a map laid out for the first time', () => {
  test('300 sessions in 40 regions: each has a cell, nothing lies on another', () => {
    const places = place(NO_PLACES, many(300, 40));
    expect(places.nodes.length).toBe(300);
    expect(clashes(places)).toEqual([]);
    expect(places.moved).toEqual([]);
  });

  test('the same sessions give the same places, in whatever order they are told', () => {
    const sessions = many(300, 40);
    const once = place(NO_PLACES, sessions);
    const again = place(NO_PLACES, [...sessions].reverse());
    const sorted = (p: MapPlaces) => p.nodes.map((n) => JSON.stringify(n)).sort();
    expect(sorted(again)).toEqual(sorted(once));
  });

  test('the whole is about the shape of the page beside the list, and of half a screen', () => {
    const bounds = boundsOf(place(NO_PLACES, many(300, 40)).regions.map(regionRect));
    const shape = (bounds?.w ?? 0) / (bounds?.h ?? 1);
    expect(shape).toBeGreaterThan(0.95);
    expect(shape).toBeLessThan(1.4);
  });

  test('the lead has the first cell, the others follow by age', () => {
    const { nodes } = place(NO_PLACES, [
      { key: 's:young', region: 't:a', since: 3 },
      { key: 's:old', region: 't:a', since: 1 },
      { key: 's:lead', region: 't:a', since: 2, lead: true },
    ]);
    expect(nodes.map((n) => [n.key, n.col, n.row])).toEqual([
      ['s:lead', 0, 0],
      ['s:old', 1, 0],
      ['s:young', 0, 1],
    ]);
  });

  test('a region starts with a cell to spare', () => {
    expect([1, 2, 3, 4, 5, 6, 12].map((n) => Object.values(sizeFor(n)).join('x'))).toEqual([
      '2x1',
      '2x2',
      '2x2',
      '3x2',
      '3x2',
      '3x3',
      '4x4',
    ]);
  });
});

describe('what changes later', () => {
  test('one more session moves nobody, as long as its region has room', () => {
    const sessions = many(300, 40);
    const before = place(NO_PLACES, sessions);
    const after = place(before, [...sessions, { key: 's:new', region: 'p:3', since: 999 }]);
    expect(after.nodes.length).toBe(301);
    expect(shifted(before, after)).toEqual([]);
    expect(clashes(after)).toEqual([]);
  });

  test('a session that went leaves its cell to the next one', () => {
    const sessions = many(12, 2);
    const before = place(NO_PLACES, sessions);
    const gone = before.nodes.find((n) => n.region === 'p:0');
    const rest = sessions.filter((s) => s.key !== gone?.key);
    const without = place(before, rest);
    expect(shifted(before, without)).toEqual([]);
    const after = place(without, [...rest, { key: 's:new', region: 'p:0', since: 99 }]);
    const { key: _, ...cell } = after.nodes.find((n) => n.key === 's:new') ?? { key: '' };
    expect(cell).toEqual({ region: 'p:0', col: gone?.col ?? -1, row: gone?.row ?? -1 });
  });

  test('a full region grows where there is room, and moves nobody', () => {
    const one = [0, 1, 2].map((i) => ({ key: `s:${i}`, region: 'p:a', since: i }));
    const before = place(NO_PLACES, one);
    const more = [3, 4].map((i) => ({ key: `s:${i}`, region: 'p:a', since: i }));
    const after = place(before, [...one, ...more]);
    expect(after.regions).toEqual([{ key: 'p:a', x: 0, y: 0, cols: 3, rows: 2 }]);
    expect(shifted(before, after)).toEqual([]);
    expect(after.moved).toEqual([]);
  });

  test('a full region that is hemmed in goes elsewhere, alone, and is named', () => {
    const full = (region: string, n: number): ToPlace[] =>
      Array.from({ length: n }, (_, i) => ({ key: `s:${region}${i}`, region, since: i }));
    const sessions = [...full('p:a', 3), ...full('p:b', 3), ...full('p:c', 3), ...full('p:d', 3)];
    const before = place(NO_PLACES, sessions);
    const first = before.regions.find((r) => r.x === 0 && r.y === 0)?.key ?? '';
    const after = place(before, [
      ...sessions,
      { key: 's:x', region: first, since: 50 },
      { key: 's:y', region: first, since: 51 },
    ]);
    expect(after.moved).toEqual([first]);
    expect(clashes(after)).toEqual([]);
    expect(shifted(before, after).every((key) => key.startsWith(`s:${first}`))).toBe(true);
  });

  test('joining a team takes a session to the team’s region and nobody else', () => {
    const sessions = many(30, 5);
    const before = place(NO_PLACES, sessions);
    const [first, ...rest] = sessions;
    if (!first) throw new Error('no session');
    const after = place(before, [{ ...first, region: 't:new' }, ...rest]);
    expect(after.nodes.find((n) => n.key === first.key)?.region).toBe('t:new');
    expect(shifted(before, after)).toEqual([first.key]);
  });

  test('a region nobody is in goes; one a person put there stays', () => {
    const before = place(NO_PLACES, many(4, 1));
    expect(place(before, []).regions).toEqual([]);
    const kept = {
      ...before,
      regions: before.regions.map((r) => ({ ...r, by: 'person' as const })),
    };
    expect(place(kept, []).regions).toEqual(kept.regions);
  });

  test('a day of coming and going never puts two on one place', () => {
    let sessions = many(120, 30);
    let places: MapPlaces = place(NO_PLACES, sessions);
    let moves = 0;
    for (let i = 0; i < 200; i++) {
      sessions =
        i % 2
          ? sessions.filter((_, at) => at !== (i * 31) % sessions.length)
          : [...sessions, { key: `s:n${i}`, region: `p:${(i * 7) % 30}`, since: 1000 + i }];
      const next = place(places, sessions);
      moves += next.moved.length;
      places = next;
    }
    expect(clashes(places)).toEqual([]);
    expect(places.nodes.length).toBe(sessions.length);
    expect(moves).toBeLessThan(20);
  });
});

test('regions of no session, of one and of many keep their distance, as the empty one fills', () => {
  const kept: MapPlaces = {
    regions: [{ key: 'c:empty', x: 0, y: 0, cols: 2, rows: 1, by: 'person' }],
    nodes: [],
  };
  const many = Array.from({ length: 9 }, (_, i) => ({ key: `s:${i}`, region: 'p:a', since: i }));
  const one = { key: 'c:one/h:1', region: 'c:one', since: 0 };
  const first = place(kept, [...many, one]);
  expect(first.regions.map((r) => r.key).sort()).toEqual(['c:empty', 'c:one', 'p:a']);
  expect(clashes(first)).toEqual([]);
  const far = Array.from({ length: 5 }, (_, i) => ({
    key: `c:empty/h:${i}`,
    region: 'c:empty',
    since: 0,
  }));
  const then = place(first, [...many, one, ...far]);
  expect(clashes(then)).toEqual([]);
  expect(shifted(first, then)).toEqual([]);
});

test('a free spot is one that keeps the whole small', () => {
  const taken = [{ x: 0, y: 0, w: 1000, h: 400 }];
  expect(freeSpot(taken, 2, 1)).toEqual({ x: 0, y: 448 });
});
