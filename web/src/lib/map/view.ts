// What of the map is in the window: which cards are in the page, what lies under the pointer, which
// session an arrow key goes to, at which edge those wait that are out of sight, and where a region's
// name is held once its head is above the window. Plain data.
import { REGION_HEAD, REGION_PAD, type Rect } from '@shared/map-layout';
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

/** Cards are ready this far outside the window, in px: on a phone not half as many again as show. */
export const readyAround = (width: number): number => Math.min(160, width / 4);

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

type Box = { width: number; height: number };
type View = { x: number; y: number; zoom: number };

/** A session in the window, and the four places beside it: right, left, under it and above it. */
function sides(rect: Rect, cam: View, size: Box): { at: Rect; places: Point[] } {
  const at = {
    x: cam.x + rect.x * cam.zoom,
    y: cam.y + rect.y * cam.zoom,
    w: rect.w * cam.zoom,
    h: rect.h * cam.zoom,
  };
  return {
    at,
    places: [
      { x: at.x + at.w + GAP, y: at.y },
      { x: at.x - GAP - size.width, y: at.y },
      { x: at.x, y: at.y + at.h + GAP },
      { x: at.x, y: at.y - GAP - size.height },
    ],
  };
}

const within = (at: number, length: number, room: number): number =>
  Math.max(GAP, Math.min(at, room - length - GAP));

/**
 * Where something of its own size stands beside a session: at its right, else at its left, under it
 * or above it, else over it, and always whole in the window as far as it fits. In px of the window.
 */
export function beside(rect: Rect, cam: View, window: Box, size: Box): Point {
  const { at, places } = sides(rect, cam, size);
  const held = (p: Point): Point => ({
    x: within(p.x, size.width, window.width),
    y: within(p.y, size.height, window.height),
  });
  const clear = places
    .map(held)
    .find((p) => !touches(at, { x: p.x, y: p.y, w: size.width, h: size.height }));
  return clear ?? held({ x: at.x, y: at.y });
}

/**
 * The camera moved by the least that lets both stand whole in the window, beside each other; the
 * same one when they do, or when the window is too small for it.
 */
export function roomBeside<T extends View>(rect: Rect, cam: T, window: Box, size: Box): T {
  const { at, places } = sides(rect, cam, size);
  let least: { x: number; y: number; far: number } | null = null;
  for (const p of places) {
    const [left, top] = [Math.min(at.x, p.x), Math.min(at.y, p.y)];
    const wide = Math.max(at.x + at.w, p.x + size.width) - left;
    const high = Math.max(at.y + at.h, p.y + size.height) - top;
    if (wide + 2 * GAP > window.width || high + 2 * GAP > window.height) continue;
    const x = within(left, wide, window.width) - left;
    const y = within(top, high, window.height) - top;
    const far = Math.abs(x) + Math.abs(y);
    if (!least || far < least.far) least = { x, y, far };
  }
  return least && least.far > 0 ? { ...cam, x: cam.x + least.x, y: cam.y + least.y } : cam;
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

/** From far a region's head is at least so high on the screen, in px: its name needs that. */
const HEAD_LEAST = 16;

/**
 * How high a region's head is in the window: its own height, from far a little of its rows' too.
 * `head`: that height on the map, where all screens show and it is another.
 */
export function headHeight(region: Rect, zoom: number, head: number = REGION_HEAD): number {
  const own = head * zoom;
  const rows = region.h - own - REGION_PAD * zoom;
  return own >= HEAD_LEAST ? own : Math.min(HEAD_LEAST, own + Math.max(0, rows) * 0.2);
}

/**
 * Where a tile is drawn, under its region's head: from far a few px lower and flatter than its place,
 * where the head takes some of the rows' height. All three in px of the window.
 */
export function underHead(
  tile: Rect,
  region: Rect,
  zoom: number,
  head: number = REGION_HEAD,
): Rect {
  const own = head * zoom;
  const high = headHeight(region, zoom, head);
  if (high <= own) return tile;
  const k = 1 - (high - own) / (region.h - own - REGION_PAD * zoom);
  return { ...tile, y: region.y + high + (tile.y - region.y - own) * k, h: tile.h * k };
}

/**
 * The middle of a region's name, so far under its upper edge. In a high head it stands nearer to the
 * cards than to that edge: it is their heading.
 */
export const nameMiddle = (height: number): number => height / 2 + Math.max(0, height - 32) * 0.15;

/** The strip at the window's top that holds a region's name while its head is above the window. */
export const STRIP = 28;
/** Less of a region than this beside another's gets none. */
const STRIP_FROM = 72;

/**
 * Where that strip is for a region at `at` in the window; null while its head shows, or hardly any
 * of the region does.
 */
export function stripOf(
  at: Rect,
  zoom: number,
  width: number,
  head: number = REGION_HEAD,
): Rect | null {
  const [left, right] = [Math.max(at.x, 0), Math.min(at.x + at.w, width)];
  const under = at.y + at.h - STRIP;
  // Once the name in the head is cut, the strip has it.
  if (at.y + nameMiddle(head * zoom) >= 7 || under < 16 || right - left < STRIP_FROM) {
    return null;
  }
  return { x: left, y: 0, w: right - left, h: STRIP };
}
