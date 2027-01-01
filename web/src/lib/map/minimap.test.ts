import { expect, test } from 'bun:test';
import { coversIt, frameIn, SMALL_MAP, smallMap } from './minimap';

test('the whole map stands in the middle of the small one, and a point leads back to where it is', () => {
  for (const bounds of [
    { x: -2400, y: 480, w: 9000, h: 3000 },
    { x: 0, y: 0, w: 800, h: 6000 },
  ]) {
    const { rect, back } = smallMap(bounds);
    const all = rect(bounds);
    expect(all.x).toBeGreaterThanOrEqual(6 - 1e-9);
    expect(all.y).toBeGreaterThanOrEqual(6 - 1e-9);
    expect(all.x * 2 + all.w).toBeCloseTo(SMALL_MAP.width);
    expect(all.y * 2 + all.h).toBeCloseTo(SMALL_MAP.height);
    const p = back(rect({ x: 120, y: 960, w: 0, h: 0 }));
    expect(p.x).toBeCloseTo(120);
    expect(p.y).toBeCloseTo(960);
  }
});

test('the frame round what one sees keeps its four sides in the picture', () => {
  const { width, height } = SMALL_MAP;
  const inside = { x: 20, y: 30, w: 40, h: 25 };
  expect(frameIn(inside)).toEqual(inside);
  // The window shows the whole height and more: the sides above and below stay in sight.
  expect(frameIn({ x: 20, y: -15, w: 40, h: height + 30 })).toEqual({
    x: 20,
    y: 1,
    w: 40,
    h: height - 2,
  });
  const beyond = frameIn({ x: width + 50, y: 10, w: 40, h: 40 });
  expect(beyond.x + beyond.w).toBeLessThanOrEqual(width - 1);
});

test('it gives way to what lies in its corner and to nothing else', () => {
  const size = { width: 1200, height: 800 };
  expect(coversIt({ x: 900, y: 600, w: 270, h: 180 }, size)).toBe(true);
  expect(coversIt({ x: 700, y: 600, w: 270, h: 180 }, size)).toBe(false);
  expect(coversIt({ x: 900, y: 400, w: 270, h: 180 }, size)).toBe(false);
  // Beside the window it covers nothing.
  expect(coversIt({ x: 1300, y: 700, w: 270, h: 180 }, size)).toBe(false);
});
