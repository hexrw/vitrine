import { describe, expect, test } from 'bun:test';
import type { Rect } from '@shared/map-layout';
import { toMap } from './camera';
import { MOST_CARDS } from './levels';
import type { MapNode, Scene } from './scene';
import {
  asScreens,
  atGrid,
  closeTo,
  gridLevel,
  heldIn,
  liveAround,
  opensWithScreens,
  orderOf,
  orderSign,
  READ_FROM,
  type ScreenGroup,
  type Screens,
  screensOf,
  scrolledAs,
  shownIn,
  wholeGrid,
} from './screens';

const LAPTOP = { width: 1440, height: 900 };
const HALF = { width: 720, height: 900 };
const PHONE = { width: 393, height: 852 };
/** The map beside the Sessions list on a laptop. */
const BESIDE = { width: 1080, height: 850 };

/** `count` sessions in groups of 5, 1, 3, 8, 2 and so on. */
function groupsOf(count: number): ScreenGroup[] {
  const sizes = [5, 1, 3, 8, 2];
  const groups: ScreenGroup[] = [];
  for (let n = 0; n < count; ) {
    const size = Math.min(sizes[groups.length % sizes.length] ?? 1, count - n);
    const key = `p:${groups.length}`;
    groups.push({ key, nodes: Array.from({ length: size }, (_, i) => `${key}:${i}`) });
    n += size;
  }
  return groups;
}

const laid = (count: number, size: typeof LAPTOP, phone = false): Screens => {
  const screens = screensOf(groupsOf(count), size, phone);
  if (!screens) throw new Error('no grid');
  return screens;
};

/** In px of the window, with the grid's first row at its top. */
const px = ({ zoom }: Screens, r: Rect) => ({
  left: r.x * zoom,
  top: r.y * zoom,
  right: (r.x + r.w) * zoom,
  bottom: (r.y + r.h) * zoom,
});

const apart = (a: Rect, b: Rect) =>
  a.x + a.w <= b.x + 1e-6 ||
  b.x + b.w <= a.x + 1e-6 ||
  a.y + a.h <= b.y + 1e-6 ||
  b.y + b.h <= a.y + 1e-6;

describe('the grid', () => {
  const windows = [
    ['a laptop', LAPTOP, false],
    ['half of it', HALF, false],
    ['a phone', PHONE, true],
  ] as const;
  for (const [name, size, phone] of windows) {
    for (const count of [1, 5, 12, 40, 300]) {
      test(`${count} on ${name}: each has a tile, none outside or over another`, () => {
        const groups = groupsOf(count);
        const s = laid(count, size, phone);
        expect(s.tiles.size).toBe(count);
        expect(s.width).toBeCloseTo(360 * s.zoom, 6);
        const end = s.bounds.h * s.zoom;
        for (const r of s.tiles.values()) {
          const at = px(s, r);
          expect(at.left).toBeGreaterThanOrEqual(8);
          expect(at.top).toBeGreaterThanOrEqual(8);
          expect(at.right).toBeLessThanOrEqual(size.width - 8 + 1e-6);
          expect(at.bottom).toBeLessThanOrEqual(end - 8 + 1e-6);
        }
        if (s.fits) expect(end).toBeCloseTo(size.height, 6);
        else expect(end).toBeGreaterThan(size.height);

        // A group's tiles lie in its own field, and no field on another.
        const fields = [...s.groups.values()];
        fields.forEach((a, i) => {
          for (const b of fields.slice(i + 1)) expect(apart(a, b)).toBe(true);
        });
        for (const g of groups) {
          const field = s.groups.get(g.key) as Rect;
          const own = g.nodes.map((key) => s.tiles.get(key) as Rect);
          own.forEach((a, i) => {
            expect(a.y - field.y).toBeGreaterThanOrEqual(s.head - 1e-6);
            expect(a.x).toBeGreaterThan(field.x);
            expect(a.x + a.w).toBeLessThan(field.x + field.w);
            expect(a.y + a.h).toBeLessThan(field.y + field.h);
            for (const b of own.slice(i + 1)) expect(apart(a, b)).toBe(true);
          });
        }
      });
    }
  }

  test('the fewer, the larger', () => {
    const wide = [1, 5, 12, 40].map((n) => laid(n, LAPTOP).width);
    expect([...wide].sort((a, b) => b - a)).toEqual(wide);
    expect(new Set(wide).size).toBe(4);
    expect(laid(1, LAPTOP).width).toBeGreaterThan(800);
    expect(laid(5, LAPTOP).width).toBeGreaterThan(330);
    expect(laid(12, LAPTOP).width).toBeGreaterThan(260);
  });

  test('tiles cover most of the window, whatever its form', () => {
    for (const size of [LAPTOP, HALF, BESIDE]) {
      for (const count of [12, 20, 40]) {
        const s = laid(count, size);
        const share = (count * s.width * s.height) / (size.width * size.height);
        expect(`${count}: ${share > 0.45}`).toBe(`${count}: true`);
      }
    }
  });

  test('300 scroll: as many as the page may hold, and no more', () => {
    for (const size of [
      LAPTOP,
      HALF,
      { width: 2560, height: 1440 },
      { width: 3440, height: 1440 },
    ]) {
      const s = laid(300, size);
      expect(s.fits).toBe(false);
      expect(s.width).toBeGreaterThanOrEqual(160);
      const part = { x: 0, y: 0, w: size.width / s.zoom, h: size.height / s.zoom };
      const nodes = [...s.tiles].map(([key, rect]) => ({ key, rect }));
      const shown = shownIn(nodes, part);
      expect(shown).toBeGreaterThan(15);
      expect(shown).toBeLessThan(MOST_CARDS);
    }
  });

  test('a phone has two across, whoever they belong to', () => {
    for (const count of [1, 5, 12, 40, 300]) {
      const s = laid(count, PHONE, true);
      expect(s.width).toBeGreaterThan(165);
      expect(s.width).toBeLessThan(185);
    }
    const two = screensOf(
      [
        { key: 'a', nodes: ['a1'] },
        { key: 'b', nodes: ['b1'] },
      ],
      PHONE,
      true,
    );
    expect(two?.tiles.get('a1')?.y).toBe(two?.tiles.get('b1')?.y as number);
  });

  test('none without sessions or without a window', () => {
    expect(screensOf([], LAPTOP)).toBeNull();
    expect(screensOf(groupsOf(3), { width: 0, height: 0 })).toBeNull();
  });

  test('it is quick enough for each frame of a window that changes its size', () => {
    const groups = groupsOf(300);
    const from = performance.now();
    for (let i = 0; i < 20; i++) screensOf(groups, { width: 1000 + i * 20, height: 900 });
    expect((performance.now() - from) / 20).toBeLessThan(40);
  });
});

describe('the order', () => {
  const node = (key: string, region: string, at: number, waits = false) => ({
    key,
    region,
    at,
    waits,
  });
  const nodes = [
    node('old', 'shop', 10),
    node('new', 'shop', 90),
    node('asks', 'site', 50, true),
    node('beside', 'site', 99),
    node('asked', 'docs', 20, true),
  ];

  test('who waits longest, then who last did something; a group stays together', () => {
    expect(orderOf(nodes, null)).toEqual([
      { key: 'docs', nodes: ['asked'] },
      { key: 'site', nodes: ['asks', 'beside'] },
      { key: 'shop', nodes: ['new', 'old'] },
    ]);
  });

  test('nothing changes places while one looks; who comes stands at the end', () => {
    const was = orderOf(nodes, null);
    const later = [
      ...nodes.filter((n) => n.key !== 'asked' && n.key !== 'new'),
      node('old', 'shop', 500, true),
      node('fresh', 'site', 600, true),
      node('first', 'blog', 700, true),
    ].filter((n, i, all) => all.findLastIndex((m) => m.key === n.key) === i);
    const now = orderOf(later, was);
    expect(now).toEqual([
      { key: 'site', nodes: ['asks', 'beside', 'fresh'] },
      { key: 'shop', nodes: ['old'] },
      { key: 'blog', nodes: ['first'] },
    ]);
    expect(orderSign(orderOf(later, now))).toBe(orderSign(now));
    expect(orderSign(now)).not.toBe(orderSign(was));
  });

  test('a session that joined a team stands with it', () => {
    const was = orderOf(nodes, null);
    const moved = nodes.map((n) => (n.key === 'old' ? { ...n, region: 'site' } : n));
    expect(orderOf(moved, was).find((g) => g.key === 'site')?.nodes).toEqual([
      'asks',
      'beside',
      'old',
    ]);
  });
});

test('the same sessions, elsewhere: in the order of the tiles, and without lines', () => {
  const at = { x: 1, y: 1, w: 360, h: 240 };
  const nodes = ['b', 'a'].map((key) => ({ key, region: 'p', title: key, rect: at }));
  const scene = {
    nodes,
    node: new Map(nodes.map((n) => [n.key, n])),
    regions: [{ key: 'p', rect: at, name: 'shop' }],
    region: new Map([['p', { key: 'p', rect: at, name: 'shop' }]]),
    lines: [{ from: 'a', to: 'b' }],
    waiting: 3,
  } as unknown as Scene;
  const groups = [{ key: 'p', nodes: ['a', 'b', 'gone'] }];
  const screens = screensOf(groups, LAPTOP) as Screens;
  const all = asScreens(scene, groups, screens);
  expect(all.nodes.map((n: MapNode) => [n.key, n.title])).toEqual([
    ['a', 'a'],
    ['b', 'b'],
  ]);
  expect(all.node.get('a')?.rect).toEqual(screens.tiles.get('a') as Rect);
  expect(all.region.get('p')).toMatchObject({ name: 'shop', head: screens.head });
  expect([all.lines, all.waiting, all.bounds]).toEqual([[], 3, screens.bounds]);
  expect(nodes[0]?.rect).toBe(at);
});

describe('when the map opens with all screens', () => {
  test('by the size of a tile, never by a number of sessions', () => {
    expect(opensWithScreens(null)).toBe(false);
    expect(opensWithScreens(laid(1, LAPTOP))).toBe(true);
    expect(opensWithScreens(laid(20, BESIDE))).toBe(true);
    expect(opensWithScreens(laid(20, LAPTOP))).toBe(true);
    // The same twenty in a window too narrow for them.
    expect(laid(20, { width: 500, height: 700 }).fits).toBe(false);
    expect(opensWithScreens(laid(20, { width: 500, height: 700 }))).toBe(false);
    expect(laid(40, LAPTOP).width).toBeLessThan(READ_FROM);
    expect(opensWithScreens(laid(40, LAPTOP))).toBe(false);
    expect(opensWithScreens(laid(300, LAPTOP))).toBe(false);
    expect(opensWithScreens(laid(5, PHONE, true))).toBe(false);
  });
});

describe('the camera in it', () => {
  const tall = laid(300, LAPTOP);
  const small = laid(5, LAPTOP);

  test('it scrolls from the first row to the last, and sideways not at all', () => {
    const top = wholeGrid(tall);
    expect(heldIn(tall, { ...top, x: 300, y: 500 }, LAPTOP)).toEqual(top);
    const end = heldIn(tall, { ...top, y: -1e6 }, LAPTOP);
    expect(end.y).toBeCloseTo(900 - tall.bounds.h * tall.zoom, 6);
    const some = heldIn(tall, { ...top, x: -40, y: -700 }, LAPTOP);
    expect([some.x, some.y].map((n) => Math.round(n) + 0)).toEqual([0, -700]);
  });

  test('what fits stands still, and nobody goes further out', () => {
    const held = heldIn(small, { x: 90, y: -90, zoom: small.zoom }, LAPTOP);
    expect([held.x, held.y].map((n) => Math.round(n) + 0)).toEqual([0, 0]);
    expect(heldIn(tall, { x: 0, y: 0, zoom: 0.1 }, LAPTOP).zoom).toBe(tall.zoom);
  });

  test('a press goes to one tile from near, which then stands about in the middle', () => {
    for (const key of ['p:0:0', 'p:20:1']) {
      const tile = tall.tiles.get(key) as Rect;
      const cam = closeTo(tall, tile, LAPTOP);
      expect(cam.zoom).toBeGreaterThanOrEqual(1);
      expect(atGrid(cam, tall)).toBe(false);
      const middle = toMap(cam, { x: 720, y: 450 });
      expect(middle.x).toBeGreaterThan(tile.x);
      expect(middle.x).toBeLessThan(tile.x + tile.w);
      expect(middle.y).toBeGreaterThan(tile.y);
      expect(middle.y).toBeLessThan(tile.y + tile.h);
    }
    // One that fills the window already is as near as it gets.
    const one = laid(1, LAPTOP);
    expect(atGrid(closeTo(one, one.tiles.get('p:0:0') as Rect, LAPTOP), one)).toBe(true);
  });

  test('a tile is a picture of lines, then words, and from near the session itself', () => {
    expect(gridLevel(tall.zoom, tall, false)).toBe('far');
    expect(gridLevel(small.zoom, small, false)).toBe('mid');
    expect(gridLevel(laid(12, LAPTOP).zoom, laid(12, LAPTOP), false)).toBe('mid');
    // Alone it is near at once, and a phone never is.
    expect(gridLevel(laid(1, LAPTOP).zoom, laid(1, LAPTOP), false)).toBe('near');
    expect(gridLevel(laid(5, PHONE, true).zoom, laid(5, PHONE, true), true)).toBe('far');
    expect(gridLevel(2, laid(5, PHONE, true), true)).toBe('mid');
    // Where one goes with a press is always near, however narrow the window.
    for (const size of [LAPTOP, HALF, BESIDE, { width: 420, height: 800 }]) {
      for (const count of [1, 3, 20, 300]) {
        const s = laid(count, size);
        expect(gridLevel(s.close, s, false)).toBe('near');
      }
    }
  });

  test('laid out anew, it is as far down as before', () => {
    const narrow = laid(300, HALF);
    const cam = heldIn(tall, { x: 0, y: -1000, zoom: tall.zoom }, LAPTOP);
    const now = scrolledAs(cam, tall, narrow, HALF);
    expect(-now.y / (narrow.bounds.h * narrow.zoom)).toBeCloseTo(
      1000 / (tall.bounds.h * tall.zoom),
      3,
    );
    expect(now.zoom).toBe(narrow.zoom);
  });
});

describe('which tiles are live', () => {
  const nodes = Array.from({ length: 48 }, (_, i) => ({
    key: `n${i}`,
    waits: i === 47 || i === 40,
    rect: { x: (i % 8) * 400, y: Math.floor(i / 8) * 260, w: 360, h: 240 },
  }));
  const part = { x: 0, y: 0, w: 3200, h: 1300 };
  const keys = (list: readonly { key: string }[]) => list.map((n) => n.key);

  test('the one pointed at and those round it, twelve at most, of those in view', () => {
    const live = keys(liveAround(nodes, part, 'n9', 12));
    expect(live).toHaveLength(12);
    expect(live[0]).toBe('n9');
    for (const beside of ['n0', 'n1', 'n2', 'n8', 'n10', 'n16', 'n17', 'n18']) {
      expect(live).toContain(beside);
    }
    expect(live).not.toContain('n47');
  });

  test('with none pointed at, those that wait and then the middle', () => {
    expect(
      keys(liveAround(nodes, { ...part, h: 1600 }, null, 3))
        .slice(0, 2)
        .sort(),
    ).toEqual(['n40', 'n47']);
    expect(keys(liveAround(nodes, { x: 0, y: 0, w: 390, h: 250 }, null, 12))).toEqual(['n0']);
  });

  test('a hand that wanders among them asks for no others', () => {
    const before = new Set(keys(liveAround(nodes, part, 'n9', 12)));
    expect(new Set(keys(liveAround(nodes, part, 'n10', 12, before)))).toEqual(before);
    expect(keys(liveAround(nodes, part, 'n31', 12, before))).toContain('n31');
    // And once it left them they stay, until the grid moved.
    expect(new Set(keys(liveAround(nodes, part, null, 12, before)))).toEqual(before);
    const down = { ...part, y: 900 };
    expect(keys(liveAround(nodes, down, null, 12, before))).not.toContain('n1');
  });
});
