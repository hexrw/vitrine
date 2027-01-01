// Putting a session or a region elsewhere on the map by hand (docs/map.md, "Arranging"): where what one
// holds would land, and why not there. A session goes into another cell of its own region, since its
// region says whose it is; onto a team's it is asked whether it joins. A region goes where no other
// is. The sums are the server's (src/shared/map-layout.ts), so the page shows at once what the
// server will write. Plain data.
import {
  cellAt,
  inTheWay,
  type MapPlaces,
  moveNode,
  moveRegion,
  NODE_H,
  NODE_W,
  nodeRect,
  type Rect,
  type RegionPlace,
  regionRect,
  type Shown,
  STEP,
  snapped,
} from '@shared/map-layout';
import { teamRegion } from '@shared/map-regions';
import type { MapChange } from '@shared/types';
import type { Point, Size } from '../zoom';
import type { Arrow } from './view';

/** What the hand has hold of, and where in it: from its upper left corner, in the map's units. */
export interface Held {
  what: 'node' | 'region';
  key: string;
  grip: Point;
}

/** One thing put elsewhere: what the server is told, and the places as they are then. */
export interface Put {
  change: MapChange;
  places: MapPlaces;
  at: Rect;
}

export type Landing =
  /** `swaps`: the session that stands there, which goes where this one was. */
  | ({ can: true; swaps: string | null } & Put)
  /** On the map's ground or where it was: nothing changes. */
  | { can: false; why: 'back' }
  /** A region on others, or too near them. */
  | { can: false; why: 'taken'; at: Rect; others: Rect[] }
  /** A session over a team it is not in: it may join. Here and below `at` is the region one sees. */
  | { can: false; why: 'team'; team: string; at: Rect }
  /** A session over a project or a computer that is not its own. */
  | { can: false; why: 'other'; at: Rect };

const BACK: Landing = { can: false, why: 'back' };

/** The regions as they are drawn: no further down than their last session. */
export type Drawn = ReadonlyMap<string, { rect: Rect }>;

const inside = (r: Rect, p: Point): boolean =>
  p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

function nodeLanding(
  places: MapPlaces,
  drawn: Drawn,
  key: string,
  corner: Point,
  joins: boolean,
): Landing {
  const node = places.nodes.find((n) => n.key === key);
  const own = places.regions.find((r) => r.key === node?.region);
  if (!node || !own) return BACK;
  // Where most of the card is, wherever it is held.
  const middle = { x: corner.x + NODE_W / 2, y: corner.y + NODE_H / 2 };
  const cell = cellAt(own, middle);
  if (cell) {
    const next = moveNode(places, key, cell);
    if (!next || (cell.col === node.col && cell.row === node.row)) return BACK;
    const there = places.nodes.find(
      (n) => n.region === own.key && n.col === cell.col && n.row === cell.row,
    );
    return {
      can: true,
      change: { node: key, ...cell },
      places: next,
      at: nodeRect(own, cell),
      swaps: there?.key ?? null,
    };
  }
  // The rows a region keeps free for more are the map's ground to whoever looks at it.
  const over = [...drawn].find(([other, { rect }]) => other !== own.key && inside(rect, middle));
  if (!over) return BACK;
  const [other, { rect: at }] = over;
  const team = teamRegion('');
  // One of a linked computer joins no team of this one.
  return joins && other.startsWith(team) && key.startsWith('s:')
    ? { can: false, why: 'team', team: other.slice(team.length), at }
    : { can: false, why: 'other', at };
}

function regionLanding(
  places: MapPlaces,
  shown: Shown,
  region: RegionPlace,
  corner: Point,
): Landing {
  const to = snapped(corner);
  if (to.x === region.x && to.y === region.y) return BACK;
  const at = regionRect({ ...region, ...to });
  const next = moveRegion(places, region.key, to, shown);
  if (next) {
    return { can: true, change: { region: region.key, ...to }, places: next, at, swaps: null };
  }
  const others = inTheWay(places, region.key, to)
    .filter((r) => shown.has(r.key))
    .map(regionRect);
  return { can: false, why: 'taken', at, others };
}

/**
 * Where what is held lands when it is let go with the pointer at this point of the map. `joins`: a
 * session may be put into a team here, which the simple mode leaves out.
 */
export function landingOf(
  places: MapPlaces,
  drawn: Drawn,
  { what, key, grip }: Held,
  p: Point,
  joins = true,
): Landing {
  const corner = { x: p.x - grip.x, y: p.y - grip.y };
  if (what === 'node') return nodeLanding(places, drawn, key, corner, joins);
  const region = places.regions.find((r) => r.key === key);
  return region ? regionLanding(places, drawn, region, corner) : BACK;
}

const WAY: Record<Arrow, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** A session one cell that way; null at its region's edge. */
export function nodeStep(places: MapPlaces, key: string, arrow: Arrow): Put | null {
  const node = places.nodes.find((n) => n.key === key);
  const region = places.regions.find((r) => r.key === node?.region);
  if (!node || !region) return null;
  const cell = { col: node.col + WAY[arrow].x, row: node.row + WAY[arrow].y };
  const next = moveNode(places, key, cell);
  return next && { change: { node: key, ...cell }, places: next, at: nodeRect(region, cell) };
}

/** A region moved by a key goes so far at least, in the map's units. */
const REGION_STEP = 4 * STEP;
/** And looks so far for room beyond what is in the way: across the largest map there is. */
const FARTHEST = 2000;

/** A region a little that way, or to the next place that way with room for it. */
export function regionStep(places: MapPlaces, shown: Shown, key: string, arrow: Arrow): Put | null {
  const region = places.regions.find((r) => r.key === key);
  if (!region) return null;
  for (let by = REGION_STEP, tries = 0; tries < FARTHEST; by += STEP, tries++) {
    const to = { x: region.x + WAY[arrow].x * by, y: region.y + WAY[arrow].y * by };
    const next = moveRegion(places, key, to, shown);
    if (next) {
      const at = snapped(to);
      return { change: { region: key, ...at }, places: next, at: regionRect({ ...region, ...at }) };
    }
  }
  return null;
}

/** So near the window's edge a thing that is held takes the map along, and so fast at most, in px. */
const EDGE = 32;
const FASTEST = 14;

/** How far the map moves in one frame under a hand that holds something at the window's edge. */
export function creep(at: Point, size: Size): Point | null {
  const axis = (p: number, room: number) => {
    const share = (deep: number) => Math.min(1, deep / EDGE) * FASTEST;
    if (p < EDGE) return share(EDGE - p);
    return p > room - EDGE ? -share(p - room + EDGE) : 0;
  };
  const by = { x: axis(at.x, size.width), y: axis(at.y, size.height) };
  return by.x === 0 && by.y === 0 ? null : by;
}
