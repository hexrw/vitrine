import { expect, test } from 'bun:test';
import { SMALL_MAP, smallMap } from './minimap';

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
