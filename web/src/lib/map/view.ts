// What of the map is in the window: which cards are in the page, what lies under the pointer, which
// session an arrow key goes to, at which edge those wait that are out of sight, and where a region's
// name is held once its head is above the window. Plain data.
import { REGION_HEAD, type Rect } from '@shared/map-layout';
import type { Point } from '../zoom';
import { MOST_CARDS } from './levels';

/** A session or a region with its place on the map. */
export interface Spot {
  key: string;
  rect: Rect;
}

export const touches = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const inflate = (r: Rect, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  w: r.w + 2 * by,
  h: r.h + 2 * by,
});

const middleOf = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Those that show in this part of the map. */
export const seen = <T extends Spot>(spots: readonly T[], part: Rect): T[] =>
  spots.filter((s) => touches(s.rect, part));

/**
 * The sessions that are cards in the page: those in view, and as many of those just outside it as
 * the number allows, the nearest to its middle first, so that moving on finds them there.
 */
export function cardsFor<T extends Spot>(
  spots: readonly T[],
  part: Rect,
  margin: number,
  most = MOST_CARDS,
): T[] {
  const near = seen(spots, inflate(part, margin));
  if (near.length <= most) return near;
  const from = middleOf(part);
  const far = (s: T) => {
    const at = middleOf(s.rect);
    // Out of view counts after everything in it.
    return Math.hypot(at.x - from.x, at.y - from.y) + (touches(s.rect, part) ? 0 : 1e9);
  };
  const kept = new Set(
    near
      .map((s) => ({ s, d: far(s) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, most)
      .map(({ s }) => s.key),
  );
  return near.filter((s) => kept.has(s.key));
}

/** What lies under a point of the map; the last drawn first. */
export function under<T extends Spot>(spots: readonly T[], p: Point): T | null {
  for (let i = spots.length - 1; i >= 0; i--) {
    const s = spots[i];
    if (!s) continue;
    const { x, y, w, h } = s.rect;
    if (p.x >= x && p.x < x + w && p.y >= y && p.y < y + h) return s;
  }
  return null;
}

const GAP = 12;

/**
 * Where something of its own size stands beside a session: at its right, else at its left, else over
 * it, and always whole in the window as far as it fits. In px of the window.
 */
export function beside(
  rect: Rect,
  cam: { x: number; y: number; zoom: number },
  window: { width: number; height: number },
  size: { width: number; height: number },
): Point {
  const left = cam.x + rect.x * cam.zoom;
  const right = left + rect.w * cam.zoom;
  const within = (at: number, room: number) => Math.max(GAP, Math.min(at, room - GAP));
  const x =
    right + GAP + size.width <= window.width - GAP
      ? right + GAP
      : left - GAP - size.width >= GAP
        ? left - GAP - size.width
        : within(left, window.width - size.width);
  return {
    x: within(x, window.width - size.width),
    y: within(cam.y + rect.y * cam.zoom, window.height - size.height),
  };
}

export type Arrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

/**
 * The nearest session that way: what is straight ahead comes before what is nearer but aside, so
 * an arrow walks along a row or a column. Null at the map's edge.
 */
export function neighbour<T extends Spot>(spots: readonly T[], from: T, arrow: Arrow): T | null {
  const at = middleOf(from.rect);
  let best: { spot: T; cost: number } | null = null;
  for (const s of spots) {
    if (s.key === from.key) continue;
    const to = middleOf(s.rect);
    const [dx, dy] = [to.x - at.x, to.y - at.y];
    const across = arrow === 'ArrowLeft' || arrow === 'ArrowRight';
    const ahead = (across ? dx : dy) * (arrow === 'ArrowLeft' || arrow === 'ArrowUp' ? -1 : 1);
    const aside = Math.abs(across ? dy : dx);
    // Within 45 degrees or so of straight ahead.
    if (ahead <= 0 || aside > ahead * 1.2) continue;
    const cost = ahead + aside * 2;
    if (!best || cost < best.cost) best = { spot: s, cost };
  }
  return best?.spot ?? null;
}

export type Edge = 'left' | 'right' | 'top' | 'bottom';

/** Those out of view, by the edge they lie beyond, the nearest to the view first. */
export function beyond<T extends Spot>(spots: readonly T[], part: Rect): Record<Edge, T[]> {
  const found: Record<Edge, { spot: T; d: number }[]> = {
    left: [],
    right: [],
    top: [],
    bottom: [],
  };
  for (const spot of spots) {
    if (touches(spot.rect, part)) continue;
    const at = middleOf(spot.rect);
    const away: Record<Edge, number> = {
      left: part.x - at.x,
      right: at.x - (part.x + part.w),
      top: part.y - at.y,
      bottom: at.y - (part.y + part.h),
    };
    // In shares of the view, so that a corner goes to the edge it is furthest beyond.
    const edge = (Object.keys(away) as Edge[]).reduce((a, b) => {
      const share = (e: Edge) => away[e] / (e === 'left' || e === 'right' ? part.w : part.h);
      return share(b) > share(a) ? b : a;
    });
    found[edge].push({ spot, d: away[edge] });
  }
  const nearest = (list: { spot: T; d: number }[]) =>
    list.sort((a, b) => a.d - b.d).map(({ spot }) => spot);
  return {
    left: nearest(found.left),
    right: nearest(found.right),
    top: nearest(found.top),
    bottom: nearest(found.bottom),
  };
}

/**
 * The next set of cards, no more than `most` new ones at a time: while the fingers move, a pass that
 * makes forty cards at once is felt. Those left out stand as tiles until the next pass.
 */
export function aFewNew(
  before: ReadonlySet<string>,
  next: readonly string[],
  most: number,
): string[] {
  let fresh = 0;
  return next.filter((key) => before.has(key) || ++fresh <= most);
}

/** Where a line between two cards begins or ends: on the edge that faces the other's middle. */
export function edgeToward(rect: Rect, to: Point, gap = 0): Point {
  const from = middleOf(rect);
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  if (dx === 0 && dy === 0) return from;
  const share = Math.min(
    dx === 0 ? Number.POSITIVE_INFINITY : (rect.w / 2 + gap) / Math.abs(dx),
    dy === 0 ? Number.POSITIVE_INFINITY : (rect.h / 2 + gap) / Math.abs(dy),
  );
  return { x: from.x + dx * share, y: from.y + dy * share };
}

/** The strip at the window's top that holds a region's name while its head is above the window. */
export const STRIP = 28;
/** Less of a region than this beside another's gets none. */
const STRIP_FROM = 120;

/**
 * Where that strip is for a region at `at` in the window; null while its head shows, or hardly any
 * of the region does.
 */
export function stripOf(at: Rect, zoom: number, width: number): Rect | null {
  const [left, right] = [Math.max(at.x, 0), Math.min(at.x + at.w, width)];
  const under = at.y + at.h - STRIP;
  // The name stands in the middle of the head: once it is cut, the strip has it.
  if (at.y + (REGION_HEAD / 2) * zoom >= 7 || under < 16 || right - left < STRIP_FROM) {
    return null;
  }
  return { x: left, y: 0, w: right - left, h: STRIP };
}
