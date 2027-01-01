// The sums of the map in the corner (features/map/map-minimap.tsx): the whole map in a small picture,
// and from a point of that picture back to the map. Plain numbers.
import type { Rect } from '@shared/map-layout';
import type { Point } from '../zoom';

export const SMALL_MAP = { width: 180, height: 120 } as const;
const PAD = 6;

export interface SmallMap {
  /** A rectangle of the map, in the picture. */
  rect: (r: Rect) => Rect;
  /** A point of the picture, on the map. */
  back: (p: Point) => Point;
}

/** The whole of `bounds` in the middle of the picture. */
export function smallMap(bounds: Rect): SmallMap {
  const k = Math.min(
    (SMALL_MAP.width - 2 * PAD) / Math.max(1, bounds.w),
    (SMALL_MAP.height - 2 * PAD) / Math.max(1, bounds.h),
  );
  const x = (SMALL_MAP.width - bounds.w * k) / 2 - bounds.x * k;
  const y = (SMALL_MAP.height - bounds.h * k) / 2 - bounds.y * k;
  return {
    rect: (r) => ({ x: r.x * k + x, y: r.y * k + y, w: r.w * k, h: r.h * k }),
    back: (p) => ({ x: (p.x - x) / k, y: (p.y - y) / k }),
  };
}
