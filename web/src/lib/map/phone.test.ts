import { describe, expect, test } from 'bun:test';
import { boundsOf, nodeRect, type RegionPlace, regionRect } from '@shared/map-layout';
import { rectInWindow } from './camera';
import { MID_FROM } from './levels';
import { firstLook, lookAt, overSheet, tooSmall, withoutState } from './phone';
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

const scene = (nodes: MapNode[], regions = [A, B, WIDE]): Scene =>
  ({
    nodes,
    region: new Map(regions.map((r) => [r.key, { rect: regionRect(r) } as MapRegion])),
    bounds: boundsOf(regions.map(regionRect)),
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
    expect(at.y >= 0 && at.y + at.h <= PHONE.height + 1e-6).toBe(true);
  });

  test('else on the region of the session that last did something', () => {
    const cam = firstLook(scene([node('old', A, 0), node('newest', B, 0, { at: 9 })]), PHONE);
    if (!cam) throw new Error('nowhere');
    const at = rectInWindow(cam, regionRect(B));
    expect(at.x >= 0 && at.x + at.w <= PHONE.width).toBe(true);
  });

  test('a small region is no larger than three cards side by side, with the map round it', () => {
    const one = region('one', 0, 1, 1);
    const beside = region('beside', regionRect(one).w + 48, 1, 1);
    const last = region('last', beside.x + regionRect(beside).w + 48, 1, 1);
    const few = scene([node('only', one, 0), node('b', beside, 0, { at: 0 })], [one, beside, last]);
    const cam = firstLook(few, PHONE);
    if (!cam) throw new Error('nowhere');
    const card = rectInWindow(cam, nodeRect(one, { col: 0, row: 0 }));
    expect(card.w).toBeLessThan(PHONE.width / 3);
    // Nothing of the window is left empty to the left, and its neighbour is in sight.
    expect(Math.round(rectInWindow(cam, regionRect(one)).x)).toBe(0);
    expect(rectInWindow(cam, regionRect(beside)).x).toBeLessThan(PHONE.width / 2);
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

describe('a tap', () => {
  test('on a tile too narrow for a finger goes to its region, where each can be told', () => {
    expect([tooSmall(0.1), tooSmall(0.13), tooSmall(MID_FROM)]).toEqual([true, false, false]);
    const on = node('on', WIDE, 4);
    const cam = lookAt(scene([on]), on, PHONE);
    if (!cam) throw new Error('nowhere');
    expect(tooSmall(cam.zoom)).toBe(false);
    const at = rectInWindow(cam, on.rect);
    expect(at.x >= 0 && at.x + at.w <= PHONE.width).toBe(true);
  });

  test('on a card brings its head over the sheet, and moves nothing that is there already', () => {
    const on = node('on', A, 1);
    const low = { x: 0, y: 500, zoom: 0.4 };
    const over = overSheet(low, on, PHONE.width, 80);
    expect(over.zoom).toBe(low.zoom);
    const at = rectInWindow(over, on.rect);
    expect(at.y).toBeGreaterThanOrEqual(8 - 1e-6);
    expect(at.y + 64).toBeLessThanOrEqual(80 - 8 + 1e-6);
    expect(overSheet(over, on, PHONE.width, 80).y).toBeCloseTo(over.y);
    // A page too low for a strip stays as it is.
    expect(overSheet(low, on, PHONE.width, 20)).toBe(low);
  });
});

test('under its state a session says only what the state does not', () => {
  const state = 'Asking now';
  expect(withoutState('Asking now · permission prompt', state)).toBe('Permission prompt');
  expect(withoutState('Asking now: an answer', state)).toBe('An answer');
  expect(withoutState('Run the tests?', state)).toBe('Run the tests?');
  expect(withoutState('Asking now', state)).toBe('');
});
