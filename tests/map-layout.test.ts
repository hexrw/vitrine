// Where sessions stand on the map (src/shared/map-layout.ts): nothing overlaps, the same input
// gives the same answer, and whatever comes or goes moves nothing else. docs/map.md.
import { describe, expect, test } from 'bun:test';
import {
  boundsOf,
  cellAt,
  freeSpot,
  type MapPlaces,
  moveNode,
  moveRegion,
  NO_PLACES,
  nodeRect,
  place,
  REGION_GAP,
  type Rect,
  regionRect,
  sizeFor,
  soundPlaces,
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

const group = (region: string, n: number, from = 0): ToPlace[] =>
  Array.from({ length: n }, (_, i) => ({ key: `s:${region}${from + i}`, region, since: from + i }));
const regionsOf = (list: readonly ToPlace[]): Set<string> => new Set(list.map((s) => s.region));
const spotOf = (places: MapPlaces, key: string) => {
  const { x, y } = places.regions.find((r) => r.key === key) ?? { x: Number.NaN, y: Number.NaN };
  return { x, y };
};

describe('what a person puts elsewhere', () => {
  test('a session takes the cell, who stood there takes the one it leaves, and nobody else moves', () => {
    const sessions = many(60, 6);
    const before = place(NO_PLACES, sessions);
    const [a, b] = before.nodes.filter((n) => n.region === 'p:0');
    if (!a || !b) throw new Error('too few sessions');
    const after = moveNode(before, a.key, { col: b.col, row: b.row });
    if (!after) throw new Error('not moved');
    expect([at(after, a.key), at(after, b.key)]).toEqual([at(before, b.key), at(before, a.key)]);
    expect(shifted(before, after).sort()).toEqual([a.key, b.key].sort());
    expect(after.nodes.find((n) => n.key === a.key)?.by).toBe('person');
    expect(after.nodes.find((n) => n.key === b.key)?.by).toBeUndefined();
    // And stays there as others come.
    const later = place(after, [...sessions, ...group('p:0', 1, 900)]);
    expect(shifted(after, later)).toEqual([]);
  });

  test('no cell outside its region, and no session that is not there', () => {
    const before = place(NO_PLACES, group('p:a', 3));
    expect(moveNode(before, 's:p:a0', { col: 2, row: 0 })).toBeNull();
    expect(moveNode(before, 's:p:a0', { col: 0, row: -1 })).toBeNull();
    expect(moveNode(before, 's:other', { col: 0, row: 0 })).toBeNull();
  });

  test('a point of the map names the cell it is in, and none outside the region', () => {
    const region = { key: 'p:a', x: 480, y: 240, cols: 2, rows: 2 };
    const inCell = nodeRect(region, { col: 1, row: 1 });
    expect(cellAt(region, { x: inCell.x + 5, y: inCell.y + 5 })).toEqual({ col: 1, row: 1 });
    expect(cellAt(region, { x: region.x - 1, y: inCell.y })).toBeNull();
    expect(cellAt(region, { x: inCell.x, y: region.y + 10 })).toBeNull();
  });

  test('a region goes where there is room, on a step of 24, with its sessions in their cells', () => {
    const sessions = [...group('p:a', 3), ...group('p:b', 3)];
    const before = place(NO_PLACES, sessions);
    const shown = regionsOf(sessions);
    const after = moveRegion(before, 'p:b', { x: 3001, y: -500 }, shown);
    if (!after) throw new Error('not moved');
    expect(after.regions.find((r) => r.key === 'p:b')).toMatchObject({
      x: 3000,
      y: -504,
      by: 'person',
    });
    expect(after.nodes).toEqual(before.nodes);
    expect(place(after, sessions).regions).toEqual(after.regions);
  });

  test('never on another region nor too near it', () => {
    const sessions = [...group('p:a', 3), ...group('p:b', 3)];
    const before = place(NO_PLACES, sessions);
    const shown = regionsOf(sessions);
    const a = before.regions.find((r) => r.key === 'p:a');
    if (!a) throw new Error('no region');
    const right = regionRect(a).x + regionRect(a).w;
    expect(moveRegion(before, 'p:b', { x: a.x, y: a.y }, shown)).toBeNull();
    expect(moveRegion(before, 'p:b', { x: right + 24, y: a.y }, shown)).toBeNull();
    expect(moveRegion(before, 'p:b', { x: right + 48, y: a.y }, shown)).not.toBeNull();
    expect(moveRegion(before, 'p:none', { x: 0, y: 0 }, shown)).toBeNull();
  });

  test('a place kept for those who rest gives way: nobody sees what is in the way there', () => {
    const sessions = [...group('p:a', 1), ...group('p:b', 1)];
    const before = place(NO_PLACES, sessions);
    const b = spotOf(before, 'p:b');
    const after = moveRegion(before, 'p:a', b, new Set(['p:a']));
    expect(after?.regions.map((r) => r.key)).toEqual(['p:a']);
    expect(after?.nodes.map((n) => n.key)).toEqual(['s:p:a0']);
  });

  test('a session at rest keeps the cell a person gave it, and no other', () => {
    const sessions = group('p:a', 3);
    const before = moveNode(place(NO_PLACES, sessions), 's:p:a0', { col: 1, row: 1 });
    if (!before) throw new Error('not moved');
    const resting = sessions.map((s) => ({ ...s, away: true }));
    const after = place(before, resting);
    expect(after.nodes).toEqual([{ key: 's:p:a0', region: 'p:a', col: 1, row: 1, by: 'person' }]);
    // One that comes meanwhile gets another cell; back again, it stands where it stood.
    const back = place(place(after, [...resting, ...group('p:a', 1, 7)]), sessions);
    expect(at(back, 's:p:a0')).toEqual(at(before, 's:p:a0'));
    expect(clashes(back)).toEqual([]);
  });

  test('a region a person put there grows to any side before it has to go elsewhere', () => {
    const own = group('p:a', 3);
    const wall = (key: string, x: number, y: number) => ({ key, x, y, cols: 2, rows: 2 });
    const first = place(NO_PLACES, own);
    const a = { ...(first.regions[0] ?? wall('p:a', 0, 0)), by: 'person' as const };
    const { w, h } = regionRect(a);
    const right = wall('p:right', a.x + w + REGION_GAP, a.y);
    const down = wall('p:down', a.x, a.y + h + REGION_GAP);
    const walls = [right, down];
    const others = ['p:right', 'p:down'].flatMap((key) => group(key, 1));
    const before = place({ regions: [a, ...walls], nodes: first.nodes }, [...own, ...others]);
    const more = [...own, ...others, ...group('p:a', 2, 5)];
    const after = place(before, more);
    // Its cells grew to the left, and all stand where they stood.
    expect(after.moved).toEqual([]);
    expect(after.regions.find((r) => r.key === 'p:a')).toMatchObject({
      x: a.x - 384,
      y: a.y,
      cols: 3,
      rows: 2,
      by: 'person',
    });
    expect(shifted(before, after)).toEqual([]);
    expect(clashes(after)).toEqual([]);
    // One the map placed does not: it goes elsewhere.
    const auto = { ...before, regions: before.regions.map(({ by: _, ...r }) => r) };
    expect(place(auto, more).moved).toEqual(['p:a']);
  });

  test('hemmed in on all sides it goes elsewhere, and is the map’s to place again', () => {
    const own = group('p:a', 1);
    const a = { key: 'p:a', x: 0, y: 0, cols: 2, rows: 1, by: 'person' as const };
    const { w, h } = regionRect(a);
    const wall = (key: string, x: number, y: number) => ({ key, x, y, cols: 2, rows: 2 });
    const tall = regionRect(wall('', 0, 0));
    const walls = [
      wall('p:r', w + REGION_GAP, 0),
      wall('p:l', -tall.w - REGION_GAP, 0),
      wall('p:d', 0, h + REGION_GAP),
      wall('p:u', 0, -tall.h - REGION_GAP),
    ];
    const others = walls.flatMap((r) => group(r.key, 1));
    const before = place({ regions: [a, ...walls], nodes: [] }, [...own, ...others]);
    expect(before.moved).toEqual([]);
    const after = place(before, [...own, ...others, ...group('p:a', 2, 5)]);
    expect(after.moved).toEqual(['p:a']);
    expect(after.regions.find((r) => r.key === 'p:a')?.by).toBeUndefined();
    expect(clashes(after)).toEqual([]);
  });

  test('a day of coming, going and moving about never puts two on one place', () => {
    let sessions = many(80, 20);
    let places: MapPlaces = place(NO_PLACES, sessions);
    let [moved, refused] = [0, 0];
    for (let i = 0; i < 400; i++) {
      const some = places.nodes[(i * 37) % places.nodes.length];
      const region = places.regions[(i * 13) % places.regions.length];
      if (!some || !region) throw new Error('an empty map');
      const next =
        i % 4 === 0
          ? moveNode(places, some.key, { col: i % 3, row: i % 2 })
          : i % 4 === 1
            ? moveRegion(
                places,
                region.key,
                { x: ((i * 531) % 9000) - 2000, y: ((i * 317) % 7000) - 2000 },
                regionsOf(sessions),
              )
            : places;
      if (next) moved++;
      else refused++;
      sessions =
        i % 4 === 2
          ? sessions.filter((_, n) => n !== (i * 31) % sessions.length)
          : i % 4 === 3
            ? [...sessions, { key: `s:n${i}`, region: `p:${(i * 7) % 20}`, since: 1000 + i }]
            : sessions.map((s, n) => (n === i % sessions.length ? { ...s, away: !s.away } : s));
      places = place(next ?? places, sessions);
      expect(clashes(places)).toEqual([]);
      expect(soundPlaces(places)).toBe(true);
    }
    expect(moved).toBeGreaterThan(200);
    expect(refused).toBeGreaterThan(20);
  });

  test('places from elsewhere are taken only when a map could have them', () => {
    const good = place(NO_PLACES, [...group('p:a', 3), ...group('p:b', 1)]);
    const [a, b] = good.regions;
    const [n, m] = good.nodes;
    if (!a || !b || !n || !m) throw new Error('too few');
    const regions = (list: MapPlaces['regions']) => soundPlaces({ ...good, regions: list });
    const nodes = (list: MapPlaces['nodes']) => soundPlaces({ ...good, nodes: list });
    expect(soundPlaces(good)).toBe(true);
    expect(soundPlaces(NO_PLACES)).toBe(true);
    expect({
      onAnother: regions([a, { ...b, x: a.x + 24, y: a.y }]),
      twice: regions([a, a, b]),
      halfAStep: regions([a, { ...b, x: b.x + 0.5 }]),
      farOut: regions([a, { ...b, x: 2_000_000 }]),
      huge: regions([a, { ...b, cols: 5000 }]),
      noRegion: nodes([{ ...n, region: 'p:none' }]),
      outside: nodes([{ ...n, col: a.cols }]),
      sameCell: nodes([n, { ...m, region: n.region, col: n.col, row: n.row }]),
      twoCells: nodes([n, { ...n, col: n.col + 1 }]),
    }).toEqual({
      onAnother: false,
      twice: false,
      halfAStep: false,
      farOut: false,
      huge: false,
      noRegion: false,
      outside: false,
      sameCell: false,
      twoCells: false,
    });
  });
});

test('a free spot is one that keeps the whole small', () => {
  const taken = [{ x: 0, y: 0, w: 1000, h: 400 }];
  expect(freeSpot(taken, 2, 1)).toEqual({ x: 0, y: 448 });
});
