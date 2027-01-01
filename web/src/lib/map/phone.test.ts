import { describe, expect, test } from 'bun:test';
import { nodeRect, type RegionPlace, regionRect } from '@shared/map-layout';
import { rectInWindow } from './camera';
import { MID_FROM } from './levels';
import { firstLook } from './phone';
import type { MapNode, MapRegion, Scene } from './scene';

const PHONE = { width: 393, height: 700 };

const region = (key: string, x: number, cols: number, rows: number): RegionPlace => ({
  key,
  x,
  y: 0,
  cols,
  rows,
  by: 'auto',
});
const A = region('a', 0, 3, 2);
const B = region('b', 2400, 2, 1);
const WIDE = region('wide', 4800, 9, 1);

const node = (key: string, r: RegionPlace, col: number, over: Partial<MapNode> = {}) =>
  ({
    key,
    region: r.key,
    rect: nodeRect(r, { col, row: 0 }),
    waits: false,
    at: 1,
    ...over,
  }) as MapNode;

const scene = (nodes: MapNode[]): Scene =>
  ({
    nodes,
    region: new Map([A, B, WIDE].map((r) => [r.key, { rect: regionRect(r) } as MapRegion])),
  }) as Scene;

describe('where the map opens on a phone', () => {
  test('on the region that waits longest, at the width of the window', () => {
    const cam = firstLook(
      scene([
        node('newest', B, 0, { at: 9 }),
        node('since a minute', B, 1, { waits: true, at: 8 }),
        node('since an hour', A, 1, { waits: true, at: 2 }),
      ]),
      PHONE,
    );
    if (!cam) throw new Error('nowhere');
    const at = rectInWindow(cam, regionRect(A));
    expect([Math.round(at.x), Math.round(at.w)]).toEqual([0, PHONE.width]);
    // All of it, also from top to bottom: three cards side by side can be read.
    expect(cam.zoom).toBeGreaterThanOrEqual(MID_FROM);
    expect(at.y >= 0 && at.y + at.h <= PHONE.height).toBe(true);
  });

  test('else on the region of the session that last did something', () => {
    const cam = firstLook(scene([node('old', A, 0), node('newest', B, 0, { at: 9 })]), PHONE);
    if (!cam) throw new Error('nowhere');
    expect(Math.round(rectInWindow(cam, regionRect(B)).x)).toBe(0);
  });

  test('one that is too wide for that shows the session’s own part of it', () => {
    const last = node('last', WIDE, 8, { waits: true });
    const cam = firstLook(scene([node('first', WIDE, 0), last]), PHONE);
    if (!cam) throw new Error('nowhere');
    expect(cam.zoom).toBe(MID_FROM);
    const at = rectInWindow(cam, last.rect);
    expect(at.x >= 0 && at.x + at.w <= PHONE.width).toBe(true);
  });

  test('nowhere when no session is there', () => {
    expect(firstLook(scene([]), PHONE)).toBeNull();
  });
});
