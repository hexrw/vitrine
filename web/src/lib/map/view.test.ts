import { describe, expect, test } from 'bun:test';
import { STOPS } from '../zoom';
import { levelAt, MOST_CARDS, TEXT_STEPS, textStep } from './levels';
import { bundled, linesFor, type MapLine, MOST_LINES } from './lines';
import {
  aFewNew,
  beside,
  beyond,
  cardsFor,
  edgeToward,
  headHeight,
  neighbour,
  readyAround,
  roomBeside,
  type Spot,
  STRIP,
  seen,
  stripOf,
  touches,
  under,
  underHead,
} from './view';

/** A grid of sessions `cols` wide, as cells of one region. */
const grid = (count: number, cols: number): Spot[] =>
  Array.from({ length: count }, (_, i) => ({
    key: `s${i}`,
    rect: { x: (i % cols) * 384, y: Math.floor(i / cols) * 264, w: 360, h: 240 },
  }));

describe('the level', () => {
  test('follows the zoom', () => {
    expect([0.1, 0.32, 0.33, 0.73, 0.75, 2.5].map((z) => levelAt(null, z, 10))).toEqual([
      'far',
      'far',
      'mid',
      'mid',
      'near',
      'near',
    ]);
  });

  test('does not flicker at a border', () => {
    expect(levelAt('mid', 0.31, 10)).toBe('mid');
    expect(levelAt('mid', 0.29, 10)).toBe('far');
    expect(levelAt('far', 0.31, 10)).toBe('far');
    expect(levelAt('near', 0.71, 10)).toBe('near');
    expect(levelAt('near', 0.69, 10)).toBe('mid');
    expect(levelAt('mid', 0.71, 10)).toBe('mid');
  });

  test('is never near on a phone, where a sheet shows one session instead', () => {
    expect([0.3, 0.75, 2.5].map((z) => levelAt(null, z, 10, 'mid'))).toEqual(['far', 'mid', 'mid']);
  });

  test('no stop of the zoom lies where the level depends on the way one came', () => {
    for (const stop of STOPS) {
      const ways = [null, 'far', 'mid', 'near'] as const;
      expect([stop, new Set(ways.map((from) => levelAt(from, stop, 10))).size]).toEqual([stop, 1]);
    }
  });

  test('is far while more are in view than may be cards, and for a little fewer after that', () => {
    expect(levelAt('mid', 0.4, MOST_CARDS)).toBe('mid');
    expect(levelAt('mid', 0.4, MOST_CARDS + 1)).toBe('far');
    expect(levelAt('far', 0.4, MOST_CARDS)).toBe('far');
    expect(levelAt('far', 0.4, 100)).toBe('mid');
  });

  test('letters grow by less than a third between two sizes, and never shrink but at the least', () => {
    for (let zoom = 0.33; zoom <= 2.5; zoom += 0.01) {
      const scale = zoom / textStep(zoom);
      expect(scale).toBeGreaterThan(0.99);
      expect(scale).toBeLessThan(1.3);
    }
    expect(textStep(0.3)).toBe(TEXT_STEPS[0]);
  });
});

describe('cards in the page', () => {
  test('are ready outside the window too, on a phone not as far', () => {
    expect([393, 864, 1440].map(readyAround)).toEqual([98.25, 160, 160]);
  });

  test('are those in view and a margin round it', () => {
    const spots = grid(300, 20);
    const part = { x: 0, y: 0, w: 1440, h: 860 };
    expect(seen(spots, part).length).toBe(16);
    const cards = cardsFor(spots, part, 200);
    expect(cards.length).toBeGreaterThan(16);
    expect(cards.length).toBeLessThan(30);
  });

  test('are never more than the number allowed, those in view first', () => {
    const spots = grid(300, 20);
    const part = { x: 1000, y: 800, w: 4000, h: 2200 };
    const inView = seen(spots, part).length;
    const cards = cardsFor(spots, part, 3000);
    expect(cards.length).toBe(MOST_CARDS);
    expect(inView).toBeLessThanOrEqual(MOST_CARDS);
    expect(cards.filter((c) => touches(c.rect, part)).length).toBe(inView);
  });
});

test('what lies under the pointer', () => {
  const spots = grid(6, 3);
  expect(under(spots, { x: 400, y: 10 })?.key).toBe('s1');
  expect(under(spots, { x: 370, y: 10 })).toBeNull();
});

describe('an arrow key', () => {
  const spots = grid(12, 4);
  const go = (from: number, arrow: Parameters<typeof neighbour>[2]) =>
    neighbour(spots, spots[from] as Spot, arrow)?.key ?? null;

  test('walks along a row and a column', () => {
    expect(go(5, 'ArrowRight')).toBe('s6');
    expect(go(5, 'ArrowLeft')).toBe('s4');
    expect(go(5, 'ArrowUp')).toBe('s1');
    expect(go(5, 'ArrowDown')).toBe('s9');
  });

  test('stops at the map’s edge', () => {
    expect(go(3, 'ArrowRight')).toBeNull();
    expect(go(0, 'ArrowUp')).toBeNull();
  });

  test('crosses to the next region, also where it stands a little lower', () => {
    const other = { key: 'far', rect: { x: 1700, y: 100, w: 360, h: 240 } };
    expect(neighbour([...spots, other], spots[3] as Spot, 'ArrowRight')?.key).toBe('far');
  });
});

test('who waits out of view is named at the edge it lies beyond, the nearest first', () => {
  const spots = grid(300, 20);
  const part = { x: 3000, y: 1500, w: 1440, h: 860 };
  const waiting = [spots[0], spots[165], spots[179], spots[290]].filter((s) => s !== undefined);
  const out = beyond(waiting, part);
  expect(out.left.map((s) => s.key)).toEqual(['s165', 's0']);
  expect(out.right.map((s) => s.key)).toEqual(['s179']);
  expect(out.bottom.map((s) => s.key)).toEqual(['s290']);
  expect(out.top).toEqual([]);
});

describe('lines', () => {
  const line = (i: number, over: Partial<MapLine> = {}): MapLine => ({
    kind: 'started',
    from: `a${i}`,
    to: `b${i}`,
    at: i,
    waits: false,
    ...over,
  });
  const both = new Set(['started', 'files'] as const);

  test('at rest are at most sixty: those that wait first, then the newest', () => {
    const all = Array.from({ length: 100 }, (_, i) => line(i, i === 3 ? { waits: true } : {}));
    const { lines, more } = linesFor(all, both, null);
    expect(lines.length).toBe(MOST_LINES);
    expect(more).toBe(40);
    expect(lines.slice(0, 3).map((l) => l.from)).toEqual(['a3', 'a99', 'a98']);
  });

  test('of a kind switched off, or one shown for a single session, are not drawn at rest', () => {
    const all = [line(1), line(2, { kind: 'files' }), line(3, { kind: 'ticket' })];
    expect(linesFor(all, new Set(['files']), null).lines.map((l) => l.kind)).toEqual(['files']);
    expect(linesFor(all, both, null).lines.length).toBe(2);
  });

  test('of a chosen session are all drawn, whatever is switched on', () => {
    const all = [line(1), line(2), line(3, { kind: 'ticket', to: 'a1' })];
    const { lines, more } = linesFor(all, new Set(), 'a1');
    expect(lines.map((l) => l.kind)).toEqual(['started', 'ticket']);
    expect(more).toBe(0);
  });

  test('between two regions are one with its number, seen from far', () => {
    const region = (key: string) => (key.startsWith('a') ? 'left' : 'right');
    const all = [
      line(1),
      line(2, { waits: true }),
      line(3, { from: 'b3', to: 'a3' }),
      line(4, { from: 'a4', to: 'a5' }),
      line(5, { kind: 'files' }),
      line(6, { kind: 'files', from: 'b6', to: 'a6' }),
    ];
    expect(bundled(all, region)).toEqual([
      { kind: 'started', from: 'left', to: 'right', count: 2, waits: true, only: null },
      {
        kind: 'started',
        from: 'right',
        to: 'left',
        count: 1,
        waits: false,
        only: { from: 'b3', to: 'a3' },
      },
      { kind: 'files', from: 'left', to: 'right', count: 2, waits: false, only: null },
    ]);
    // Either way round, a single one ends at its own two sessions.
    const back = line(7, { kind: 'files', from: 'b7', to: 'a7' });
    expect(bundled([back], region)).toMatchObject([
      { from: 'left', to: 'right', only: { from: 'a7', to: 'b7' } },
    ]);
  });
});

test('a pass while moving makes only a few new cards, and keeps those there are', () => {
  const before = new Set(['a', 'd']);
  expect(aFewNew(before, ['a', 'b', 'c', 'd', 'e'], 2)).toEqual(['a', 'b', 'c', 'd']);
  expect(aFewNew(before, ['b'], 0)).toEqual([]);
});

test('a line ends on the edge that faces where it comes from', () => {
  const card = { x: 0, y: 0, w: 360, h: 240 };
  expect(edgeToward(card, { x: 1180, y: 120 })).toEqual({ x: 360, y: 120 });
  expect(edgeToward(card, { x: 180, y: -500 }, 10)).toEqual({ x: 180, y: -10 });
  expect(edgeToward(card, { x: 180, y: 120 })).toEqual({ x: 180, y: 120 });
});

test('a region keeps its name at the top of the window while its head is above it', () => {
  // At 100% the head is 96 high, its name a little under the middle of it.
  expect(stripOf({ x: 100, y: 0, w: 800, h: 900 }, 1, 1000)).toBeNull();
  expect(stripOf({ x: 100, y: -48, w: 800, h: 900 }, 1, 1000)).toBeNull();
  expect(stripOf({ x: 100, y: -56, w: 800, h: 900 }, 1, 1000)).toEqual({
    x: 100,
    y: 0,
    w: 800,
    h: STRIP,
  });
  // Only as wide as what shows of it, and none once hardly more than the strip would be left.
  expect(stripOf({ x: -300, y: -500, w: 800, h: 560 }, 1, 400)).toEqual({
    x: 0,
    y: 0,
    w: 400,
    h: STRIP,
  });
  expect(stripOf({ x: -300, y: -500, w: 800, h: 540 }, 1, 400)).toBeNull();
  // A hand's breadth of a region beside the one that fills the window has none.
  expect(stripOf({ x: 950, y: -500, w: 800, h: 900 }, 1, 1000)).toBeNull();
  // On a phone a quarter of the window is enough for the beginning of its name.
  expect(stripOf({ x: 290, y: -500, w: 800, h: 900 }, 1, 393)?.w).toBe(103);
});

test('from far a region has room for its name, and its tiles stay under it and inside', () => {
  const region = { x: 0, y: 100, w: 100, h: 0 };
  for (const rows of [1, 2, 5]) {
    for (const zoom of [0.05, 0.08, 0.12, 0.16, 0.3, 1]) {
      const r = { ...region, h: (96 + rows * 264) * zoom };
      const head = headHeight(r, zoom);
      expect(head).toBeGreaterThanOrEqual(96 * zoom);
      // So many rows as most regions have leave it what a line of text needs.
      if (zoom >= 0.12) expect(head).toBeGreaterThanOrEqual(16);
      const tiles = Array.from({ length: rows }, (_, row) =>
        underHead({ x: 3, y: r.y + (96 + row * 264) * zoom, w: 43, h: 240 * zoom }, r, zoom),
      );
      expect(tiles[0]?.y).toBeCloseTo(r.y + head);
      for (const [row, t] of tiles.entries()) {
        const next = tiles[row + 1];
        expect(t.h).toBeGreaterThan(0.75 * 240 * zoom);
        expect(t.y + t.h).toBeLessThanOrEqual((next?.y ?? r.y + r.h) + 1e-6);
      }
    }
  }
  const tile = { x: 3, y: 148, w: 180, h: 120 };
  expect(underHead(tile, { ...region, h: 180 }, 0.5)).toBe(tile);
});

describe('what stands beside a session', () => {
  const window = { width: 1200, height: 800 };
  const size = { width: 500, height: 300 };
  const at = (x: number, y: number) =>
    beside({ x, y, w: 360, h: 240 }, { x: 0, y: 0, zoom: 1 }, window, size);

  test('at its right, at its left where there is no room', () => {
    expect(at(100, 50)).toEqual({ x: 472, y: 50 });
    expect(at(700, 50)).toEqual({ x: 188, y: 50 });
  });

  test('under it or above it where neither side has room, and over it where nothing has', () => {
    expect(at(420, 50)).toEqual({ x: 420, y: 302 });
    expect(at(420, 480)).toEqual({ x: 420, y: 168 });
    expect(at(420, 300)).toEqual({ x: 420, y: 300 });
  });

  test('the camera makes room for both with the least move, and none where they have it', () => {
    const cam = { x: 0, y: 0, zoom: 1 };
    const room = (x: number, y: number, w = window) =>
      roomBeside({ x, y, w: 360, h: 240 }, cam, w, size);
    expect(room(100, 50)).toBe(cam);
    // 24 px down for a place above it are less than the 104 that its right needs.
    expect(room(420, 300)).toEqual({ x: 0, y: 24, zoom: 1 });
    const moved = room(420, 300);
    expect(beside({ x: 420, y: 300, w: 360, h: 240 }, moved, window, size)).toEqual({
      x: 420,
      y: 12,
    });
    expect(room(20, 20, { width: 520, height: 500 })).toBe(cam);
  });

  test('whole in the window, also for a session at its edge or out of it', () => {
    expect(at(100, 700).y).toBe(488);
    expect(at(100, -400).y).toBe(12);
    expect(at(-900, 50).x).toBe(12);
  });
});
