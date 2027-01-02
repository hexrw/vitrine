// The sums of the map in the corner (features/map/map-minimap.tsx): the whole map in a small picture,
// and from a point of that picture back to the map. Plain numbers.
import type { Rect } from '@shared/map-layout';
import type { Point, Size } from '../zoom';

/** About as wide as it is high, like the map, which the layout lets grow to both sides alike. */
export const SMALL_MAP = { width: 136, height: 120 } as const;
/** In a window narrower than this it would hide too much of the map itself. */
export const SMALL_FROM = 640;
const PAD = 6;
/** So far from the window's corner it stands, and its own edge, in px (map-minimap.tsx). */
const FROM_CORNER = 8;
const EDGE = 2;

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

/** The frame round what one sees, kept inside the picture: beyond it two of its sides were gone. */
export function frameIn(r: Rect): Rect {
  const axis = (at: number, long: number, room: number): [number, number] => {
    const from = Math.min(room - 3, Math.max(1, at));
    return [from, Math.max(2, Math.min(room - 1, at + long) - from)];
  };
  const [x, w] = axis(r.x, r.w, SMALL_MAP.width);
  const [y, h] = axis(r.y, r.h, SMALL_MAP.height);
  return { x, y, w, h };
}

/** Whether it would lie on this rectangle of the window: what one works with is not covered. */
export const coversIt = (r: Rect, window: Size): boolean =>
  r.x + r.w > window.width - FROM_CORNER - EDGE - SMALL_MAP.width &&
  r.y + r.h > window.height - FROM_CORNER - EDGE - SMALL_MAP.height &&
  r.x < window.width - FROM_CORNER &&
  r.y < window.height - FROM_CORNER;
