// All screens: every session of the map as a tile that shows its screen, in a grid that fills the
// window, as a desktop shows its windows at a glance (docs/map.md, "All screens"). The same map laid
// out another way: the groups stay together under their names, those that wait for the person come
// first, and a tile is as large as their number allows. Where none could be read any more the grid is
// higher than the window and scrolls. Nothing here is kept: the sessions' own places stay as they are.
// Measures are px of the window, turned into the map's own at the end, where a tile is as wide as a
// card. Pure.
import { NODE_W, type Rect } from '@shared/map-layout';
import type { Size } from '../zoom';
import { type Camera, centred, filled, MAX_ZOOM, zoomTo } from './camera';
import { type Level, MOST_CARDS, NEAR_FROM } from './levels';
import type { MapNode, Scene } from './scene';
import { type Spot, touches } from './view';

/** A tile from this width on is read: its screen is words. Under it, a picture of lines. */
export const READ_FROM = 200;
/** No tile of a desk's window is narrower: more of them than fit so scroll. */
const TILE_LEAST = 160;
const TILE_MOST = 900;
/** Tiles in the window at once, at most: under the number of cards the page may hold. */
const MOST_SHOWN = MOST_CARDS * 0.75;

/** Round the whole grid, between two tiles, round a group's tiles and between two groups. */
const MARGIN = 8;
const GAP = 8;
const PAD = 6;
const BETWEEN = 8;
/** A group's name over its tiles. */
const HEAD = 24;
const AROUND = HEAD + PAD;

/** How much wider than high a tile may be; the one that fills the window best is taken. */
const DESK = [1.5, 1.6, 1.4, 1.7, 1.3, 1.8, 1.9];
/** On a phone two stand beside each other, as high as there is room for. */
const PHONE = [1, 1.15, 1.3, 1.5];
const SCROLLED = 1.5;
/** At this zoom a tile is as large as the map's own cards from near, and shows as much. */
const NEAR_SURELY = 1.35;
const PHONE_SCROLLED = 1.3;

/** The sessions of one group, in the order of their tiles. */
export interface ScreenGroup {
  key: string;
  nodes: readonly string[];
}

export interface Screens {
  /** A tile in the window, in px, when all of the grid's width shows. */
  width: number;
  height: number;
  /** The camera's zoom for that; from here on one only goes nearer. */
  zoom: number;
  /** The zoom at which one tile is looked at, and the one from which on a tile is so near. */
  close: number;
  near: number;
  /** All of it shows at once. */
  fits: boolean;
  /** On the map: the tiles, the groups, a group's head and the space beside its tiles, all of it. */
  tiles: ReadonlyMap<string, Rect>;
  groups: ReadonlyMap<string, Rect>;
  head: number;
  pad: number;
  bounds: Rect;
}

// ------------------------------------------------------------------------------------- the order

/**
 * The groups and their tiles: first those with sessions that wait for the person, the longest first,
 * then by who last did something. With `before`, the order as it was: nothing changes places while
 * one looks. Who came meanwhile is at the end of its group, and a new group after the others.
 */
export function orderOf(
  nodes: readonly Pick<MapNode, 'key' | 'region' | 'waits' | 'at'>[],
  before: readonly ScreenGroup[] | null,
): ScreenGroup[] {
  const first = [...nodes].sort(
    (a, b) =>
      Number(b.waits) - Number(a.waits) ||
      (a.waits ? a.at - b.at : b.at - a.at) ||
      (a.key < b.key ? -1 : 1),
  );
  const groups = new Map<string, string[]>();
  for (const n of first) {
    const own = groups.get(n.region);
    if (own) own.push(n.key);
    else groups.set(n.region, [n.key]);
  }
  const fresh = [...groups].map(([key, keys]): ScreenGroup => ({ key, nodes: keys }));
  if (!before) return fresh;
  const kept = before.flatMap((was): ScreenGroup[] => {
    const now = groups.get(was.key);
    if (!now) return [];
    const here = new Set(now);
    const old = new Set(was.nodes);
    return [
      {
        key: was.key,
        nodes: [...was.nodes.filter((k) => here.has(k)), ...now.filter((k) => !old.has(k))],
      },
    ];
  });
  const known = new Set(before.map((g) => g.key));
  return [...kept, ...fresh.filter((g) => !known.has(g.key))];
}

/** Says whether two orders are the same: a grid is laid out again only when this changed. */
export const orderSign = (groups: readonly ScreenGroup[]): string =>
  groups.map((g) => `${g.key}\n${g.nodes.join('\n')}`).join('\n\n');

// ------------------------------------------------------------------------------------ the layout

/** Groups beside each other, `rows` tiles high. */
interface Shelf {
  from: number;
  to: number;
  rows: number;
}

const wideOf = (cols: number, tile: number): number => 2 * PAD + cols * tile + (cols - 1) * GAP;
const highOf = (rows: number, tile: number): number => AROUND + rows * tile + (rows - 1) * GAP;

/** How many rows the groups `from` to `to` need to stand beside each other in this width, if they can. */
function rowsFor(counts: readonly number[], from: number, to: number, tile: number, wide: number) {
  let most = 1;
  for (let i = from; i <= to; i++) most = Math.max(most, counts[i] as number);
  for (let rows = 1; rows <= most; rows++) {
    let sum = (to - from) * BETWEEN;
    for (let i = from; i <= to && sum <= wide; i++) {
      sum += wideOf(Math.ceil((counts[i] as number) / rows), tile);
    }
    if (sum <= wide) return rows;
  }
  return null;
}

/** The groups in shelves, in their order, as low as they can be with tiles of this size. */
function shelvesOf(
  counts: readonly number[],
  tile: { w: number; h: number },
  wide: number,
): { shelves: Shelf[]; high: number } | null {
  const n = counts.length;
  /** For the groups from `i` on: how high, and where the first shelf ends. */
  const best: { high: number; to: number; rows: number }[] = new Array(n + 1);
  best[n] = { high: 0, to: n, rows: 0 };
  // Narrower than this no more groups stand beside each other.
  const most = Math.floor((wide + BETWEEN) / (wideOf(1, tile.w) + BETWEEN));
  for (let i = n - 1; i >= 0; i--) {
    let least: { high: number; to: number; rows: number } | null = null;
    for (let j = i; j < Math.min(n, i + most); j++) {
      const rows = rowsFor(counts, i, j, tile.w, wide);
      if (rows === null) break;
      const after = best[j + 1];
      if (!after) break;
      const high = highOf(rows, tile.h) + (j + 1 < n ? BETWEEN + after.high : 0);
      if (!least || high <= least.high) least = { high, to: j, rows };
    }
    if (!least) return null;
    best[i] = least;
  }
  const shelves: Shelf[] = [];
  for (let i = 0; i < n; ) {
    const { to, rows } = best[i] as { to: number; rows: number };
    shelves.push({ from: i, to, rows });
    i = to + 1;
  }
  return { shelves, high: best[0]?.high ?? 0 };
}

interface Tiled {
  w: number;
  h: number;
  shelves: Shelf[];
  high: number;
  fits: boolean;
}

/** The widest tiles of this form with which everything fits; narrower ones always need less height. */
function widest(
  counts: readonly number[],
  form: number,
  room: { w: number; h: number },
  least: number,
): Tiled | null {
  const tried = (w: number): Tiled | null => {
    const h = Math.floor(w / form);
    const laid = shelvesOf(counts, { w, h }, room.w);
    return laid && laid.high <= room.h ? { w, h, ...laid, fits: true } : null;
  };
  let low = least;
  let found = tried(low);
  if (!found) return null;
  let high = Math.min(TILE_MOST, room.w - 2 * PAD) + 1;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    const next = tried(mid);
    if (next) [low, found] = [mid, next];
    else high = mid;
  }
  return found;
}

/** More than fit: the narrow tiles that leave the least of the width empty. */
function scrolled(
  counts: readonly number[],
  room: { w: number; h: number },
  least: number,
): Tiled | null {
  const cols = Math.max(1, Math.floor((room.w - 2 * PAD + GAP) / (least + GAP)));
  const most = Math.floor((room.w - 2 * PAD + GAP) / cols - GAP);
  let best: Tiled | null = null;
  for (let w = most; w >= Math.min(least, most); w -= 4) {
    const h = Math.round(w / SCROLLED);
    const laid = shelvesOf(counts, { w, h }, room.w);
    if (laid && (!best || (w * h) / laid.high > (best.w * best.h) / best.high)) {
      best = { w, h, ...laid, fits: false };
    }
  }
  return best;
}

function onPhone(counts: readonly number[], room: { w: number; h: number }): Tiled | null {
  const w = Math.floor((room.w - BETWEEN - 4 * PAD) / 2);
  const tiled = (form: number): Tiled | null => {
    const h = Math.round(w / form);
    const laid = shelvesOf(counts, { w, h }, room.w);
    return laid && { w, h, ...laid, fits: laid.high <= room.h };
  };
  for (const form of PHONE) {
    const laid = tiled(form);
    if (laid?.fits) return laid;
  }
  return tiled(PHONE_SCROLLED);
}

/** Every group's sessions as tiles in a window of this size; null while there is none. */
export function screensOf(
  groups: readonly ScreenGroup[],
  size: Size,
  phone = false,
): Screens | null {
  const counts = groups.map((g) => g.nodes.length);
  const room = { w: size.width - 2 * MARGIN, h: size.height - 2 * MARGIN };
  if (groups.length === 0 || room.w < 2 * PAD + 40 || room.h < AROUND + 40) return null;
  let tiled: Tiled | null = null;
  if (phone) tiled = onPhone(counts, room);
  else {
    const least = Math.min(
      room.w - 2 * PAD,
      Math.max(TILE_LEAST, Math.ceil(Math.sqrt((SCROLLED * room.w * room.h) / MOST_SHOWN))),
    );
    for (const form of DESK) {
      const laid = widest(counts, form, room, least);
      // By how much of the window the tiles cover: the first form, a card's own, wins a draw.
      if (laid && (!tiled || laid.w * laid.h > tiled.w * tiled.h * 1.02)) tiled = laid;
    }
    tiled ??= scrolled(counts, room, least);
  }
  return tiled && placed(groups, tiled, size);
}

/** The tiles' and the groups' places on the map. What fits stands in the middle of the window. */
function placed(groups: readonly ScreenGroup[], t: Tiled, size: Size): Screens {
  const zoom = t.w / NODE_W;
  const onMap = (x: number, y: number, w: number, h: number): Rect => ({
    x: x / zoom,
    y: y / zoom,
    w: w / zoom,
    h: h / zoom,
  });
  const tiles = new Map<string, Rect>();
  const fields = new Map<string, Rect>();
  const colsOf = (g: ScreenGroup, rows: number) => Math.ceil(g.nodes.length / rows);
  const wide = (s: Shelf) =>
    groups
      .slice(s.from, s.to + 1)
      .reduce((sum, g) => sum + wideOf(colsOf(g, s.rows), t.w) + BETWEEN, -BETWEEN);
  const widestShelf = Math.max(...t.shelves.map(wide));
  const left = Math.floor((size.width - widestShelf) / 2);
  let y = t.fits ? Math.floor((size.height - t.high) / 2) : MARGIN;
  for (const shelf of t.shelves) {
    let x = left;
    for (const g of groups.slice(shelf.from, shelf.to + 1)) {
      const cols = colsOf(g, shelf.rows);
      const rows = Math.ceil(g.nodes.length / cols);
      fields.set(g.key, onMap(x, y, wideOf(cols, t.w), highOf(rows, t.h)));
      g.nodes.forEach((key, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        tiles.set(key, onMap(x + PAD + col * (t.w + GAP), y + HEAD + row * (t.h + GAP), t.w, t.h));
      });
      x += wideOf(cols, t.w) + BETWEEN;
    }
    y += highOf(shelf.rows, t.h) + BETWEEN;
  }
  // Large enough for a chat in its own letters, with a little of the other tiles round it.
  const close = Math.min(
    MAX_ZOOM,
    Math.max(zoom, Math.min(2, (size.width * 0.76) / NODE_W, (size.height * 0.84 * zoom) / t.h)),
  );
  return {
    width: t.w,
    height: t.h,
    zoom,
    close,
    near: Math.min(close, Math.max(NEAR_FROM, Math.min(zoom * 1.25, NEAR_SURELY))),
    fits: t.fits,
    tiles,
    groups: fields,
    head: HEAD / zoom,
    pad: PAD / zoom,
    bounds: onMap(0, 0, size.width, t.fits ? size.height : t.high + 2 * MARGIN),
  };
}

/**
 * The map with its sessions in the grid: the same ones, elsewhere. In the order of the tiles, which a
 * reader's list and Tab follow. No lines: between tiles that stand side by side they say nothing.
 */
export function asScreens(scene: Scene, groups: readonly ScreenGroup[], screens: Screens): Scene {
  const nodes = groups.flatMap((g) =>
    g.nodes.flatMap((key) => {
      const [node, rect] = [scene.node.get(key), screens.tiles.get(key)];
      return node && rect ? [{ ...node, rect }] : [];
    }),
  );
  const regions = groups.flatMap((g) => {
    const [region, rect] = [scene.region.get(g.key), screens.groups.get(g.key)];
    return region && rect ? [{ ...region, rect, head: screens.head, pad: screens.pad }] : [];
  });
  return {
    ...scene,
    regions,
    nodes,
    node: new Map(nodes.map((n) => [n.key, n])),
    region: new Map(regions.map((r) => [r.key, r])),
    lines: [],
    bounds: screens.bounds,
  };
}

// ------------------------------------------------------------------------------------ the camera

/** All screens, or as many as fit, from the first on. */
export const wholeGrid = ({ zoom }: Pick<Screens, 'zoom'>): Camera => ({ x: 0, y: 0, zoom });

/** One looks at the grid as a whole, and at no tile from near. */
export const atGrid = (cam: Camera, { zoom }: Pick<Screens, 'zoom'>): boolean =>
  cam.zoom <= zoom * 1.02;

/**
 * Where the camera may be: never further out than the grid's own size, and there only up and down, as
 * a page scrolls, from its first row to its last. The nearer, the more may show beyond the edge, so
 * that a tile in a corner can stand in the middle.
 */
export function heldIn(
  { zoom, bounds }: Pick<Screens, 'zoom' | 'bounds'>,
  cam: Camera,
  size: Size,
): Camera {
  const near = cam.zoom < zoom ? zoomTo(cam, zoom, { x: size.width / 2, y: size.height / 2 }) : cam;
  const share = Math.min(1, (near.zoom / zoom - 1) * 2);
  return filled(near, bounds, size, share * 0.4 * Math.min(size.width, size.height));
}

/** One tile from near, in the middle of the window as far as the grid's edge lets it. */
export const closeTo = (screens: Screens, tile: Rect, size: Size): Camera =>
  heldIn(screens, centred(tile, screens.close, size), size);

/**
 * What a tile shows at this zoom: from near its chat or its terminal and a box to write in, as a card
 * of the map does; else its screen, in words where they can be read and as a picture of lines where
 * not. A phone has no near: a tap opens the session's sheet there.
 */
export function gridLevel(zoom: number, { near }: Pick<Screens, 'near'>, phone: boolean): Level {
  if (!phone && zoom >= near * 0.995) return 'near';
  return zoom * NODE_W >= READ_FROM - 1 ? 'mid' : 'far';
}

/** The camera after the grid was laid out anew, as far down as it was before. */
export function scrolledAs(cam: Camera, was: Screens, now: Screens, size: Size): Camera {
  const down = was.bounds.h > 0 ? -cam.y / cam.zoom / was.bounds.h : 0;
  return heldIn(now, { x: 0, y: -down * now.bounds.h * now.zoom, zoom: now.zoom }, size);
}

/** How many tiles stand in this part of the map with more than half of them. */
export const shownIn = (nodes: readonly Spot[], part: Rect): number =>
  nodes.filter(({ rect: r }) => {
    const [x, y] = [r.x + r.w / 2, r.y + r.h / 2];
    return x >= part.x && x < part.x + part.w && y >= part.y && y < part.y + part.h;
  }).length;

// ------------------------------------------------------------------------------- what opens, what lives

/** The map opens with all screens when they all stand in the window and can be read there. */
export const opensWithScreens = (screens: Screens | null): boolean =>
  screens?.fits === true && screens.width >= READ_FROM;

/**
 * The tiles to follow live, `most` at once: the one pointed at or in focus and those nearest to it;
 * with neither, those that wait and then the nearest to the window's middle. Those followed already
 * stay while the one pointed at is among them: a hand that moves over the grid does not ask anew at
 * each tile.
 */
export function liveAround<T extends Spot & { waits: boolean }>(
  nodes: readonly T[],
  part: Rect,
  on: string | null,
  most: number,
  before: ReadonlySet<string> = new Set(),
): T[] {
  const here = nodes.filter((n) => touches(n.rect, part));
  const at = here.find((n) => n.key === on)?.rect ?? null;
  const same = here.filter((n) => before.has(n.key));
  if (same.length === Math.min(most, here.length) && (!at || before.has(on ?? ''))) return same;
  const mid = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  const from = mid(at ?? part);
  const far = (n: T) => Math.hypot(mid(n.rect).x - from.x, mid(n.rect).y - from.y);
  return here
    .map((n) => ({ n, far: far(n), first: !at && n.waits }))
    .sort((a, b) => Number(b.first) - Number(a.first) || a.far - b.far)
    .slice(0, most)
    .map(({ n }) => n);
}
