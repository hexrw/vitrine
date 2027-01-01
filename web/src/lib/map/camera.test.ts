import { describe, expect, test } from 'bun:test';
import {
  between,
  type Camera,
  centred,
  filled,
  fit,
  fromAddress,
  held,
  MAX_ZOOM,
  MIN_ZOOM,
  pinch,
  rectInWindow,
  resized,
  reveal,
  seenOf,
  toAddress,
  toMap,
  zoomTo,
} from './camera';

const desk = { width: 1440, height: 860 };
const map = { x: 0, y: 0, w: 9000, h: 5400 };
const cam: Camera = { x: -300, y: 120, zoom: 0.5 };
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

describe('zooming', () => {
  test('what is under the pointer stays under it', () => {
    const at = { x: 700, y: 300 };
    const before = toMap(cam, at);
    const after = toMap(zoomTo(cam, 1.7, at), at);
    near(after.x, before.x);
    near(after.y, before.y);
  });

  test('it ends at its limits, and there the map does not slide either', () => {
    const most = zoomTo(cam, 99, { x: 10, y: 10 });
    expect(most.zoom).toBe(MAX_ZOOM);
    expect(zoomTo(most, 99, { x: 900, y: 700 })).toEqual(most);
    expect(zoomTo(cam, 0, { x: 10, y: 10 }).zoom).toBe(MIN_ZOOM);
  });

  test('what is between two fingers stays between them', () => {
    const from = [
      { x: 100, y: 100 },
      { x: 300, y: 100 },
    ] as const;
    const to = [
      { x: 150, y: 200 },
      { x: 550, y: 200 },
    ] as const;
    const after = pinch(cam, from, to);
    expect(after.zoom).toBe(1);
    const [was, is] = [toMap(cam, { x: 200, y: 100 }), toMap(after, { x: 350, y: 200 })];
    near(is.x, was.x);
    near(is.y, was.y);
  });
});

describe('where the window stands', () => {
  test('all of the map fits, in the middle', () => {
    const all = fit(map, desk);
    const r = rectInWindow(all, map);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    near(r.x + r.w / 2, 720);
    near(r.y + r.h / 2, 430);
  });

  test('a map of one session is not blown up', () => {
    expect(fit({ x: 0, y: 0, w: 408, h: 336 }, desk).zoom).toBe(1);
  });

  test('the map cannot be pushed out of the window', () => {
    for (const x of [-1e6, 1e6]) {
      const kept = held({ x, y: x, zoom: 0.5 }, map, desk);
      const r = rectInWindow(kept, map);
      expect(r.x < desk.width && r.x + r.w > 0 && r.y < desk.height && r.y + r.h > 0).toBe(true);
    }
    expect(held(cam, map, desk)).toEqual(cam);
  });

  test('a card in view moves nothing; one half out moves the least that shows it', () => {
    const at = seenOf(cam, desk);
    const inside = { x: at.x + 200, y: at.y + 200, w: 360, h: 240 };
    expect(reveal(cam, inside, desk)).toEqual(cam);
    const right = { ...inside, x: at.x + at.w - 100 };
    const moved = reveal(cam, right, desk);
    const r = rectInWindow(moved, right);
    near(r.x + r.w, desk.width - 24);
    expect(moved.y).toBe(cam.y);
  });
});

describe('a flight', () => {
  test('starts and ends where it should, and what it goes to never leaves the window', () => {
    const all = fit(map, desk);
    const card = { x: 7000, y: 4000, w: 360, h: 240 };
    const there = centred(card, 1, desk);
    expect(between(all, there, 0, desk)).toEqual(all);
    expect(between(all, there, 1, desk)).toEqual(there);
    for (let t = 0; t <= 1; t += 0.05) {
      const r = rectInWindow(between(all, there, t, desk), card);
      expect(r.x > -1 && r.y > -1 && r.x + r.w < 1441 && r.y + r.h < 861).toBe(true);
    }
  });

  test('at one zoom it goes straight', () => {
    const to = { ...cam, x: cam.x - 400 };
    expect(between(cam, to, 0.5, desk).y).toBe(cam.y);
  });
});

describe('going to a session near the edge of the map', () => {
  const room = { width: 1000, height: 800 };
  const map = { x: 0, y: 0, w: 3000, h: 400 };

  test('the map fills the window where it is larger, and stands in its middle where it is not', () => {
    const first = filled(centred({ x: 0, y: 0, w: 360, h: 240 }, 1, room), map, room);
    expect(first).toEqual({ x: 48, y: 200, zoom: 1 });
    const last = filled(centred({ x: 2640, y: 0, w: 360, h: 240 }, 1, room), map, room);
    expect(last.x + map.w).toBe(room.width - 48);
  });

  test('one well inside stays in the middle', () => {
    const inside = centred({ x: 1400, y: 0, w: 360, h: 240 }, 1, room);
    expect(filled(inside, map, room).x).toBe(inside.x);
    expect(filled(inside, null, room)).toBe(inside);
  });
});

test('in a window of another size the same place is in the middle, and back again all is as it was', () => {
  const upright = { width: 393, height: 700 };
  const turned = { width: 852, height: 290 };
  const there = resized(cam, upright, turned);
  const before = toMap(cam, { x: upright.width / 2, y: upright.height / 2 });
  const after = toMap(there, { x: turned.width / 2, y: turned.height / 2 });
  near(after.x, before.x);
  near(after.y, before.y);
  expect(resized(there, turned, upright)).toEqual(cam);
});

describe('the address', () => {
  test('gives the same view back, also in a window of another size', () => {
    const back = fromAddress(toAddress(cam, desk), desk);
    expect(Math.abs((back?.x ?? 0) - cam.x)).toBeLessThan(1);
    expect(back?.zoom).toBe(cam.zoom);
    const small = { width: 800, height: 600 };
    const there = fromAddress(toAddress(cam, desk), small);
    const middle = there && toMap(there, { x: 400, y: 300 });
    expect(Math.abs((middle?.x ?? 0) - toMap(cam, { x: 720, y: 430 }).x)).toBeLessThan(1);
  });

  test('one that names no place is none', () => {
    for (const at of [undefined, '', '1,2', '1,2,x', '1,2,0', '1,2,-5', '1,2,3,4']) {
      expect(fromAddress(at, desk)).toBeNull();
    }
    expect(fromAddress('1,2,9000', desk)?.zoom).toBe(MAX_ZOOM);
  });
});
