// Where each session stands on the map: regions (a team, a project, a linked computer) and the cells
// in them. Placed once, then it stays: whoever comes, goes or grows, nothing else moves. Pure, and
// the same input gives the same answer, so the server (src/core/map/places.ts), which keeps the
// places, and a page that meets a session with none yet agree. docs/map.md.

/** A session's card at 100%, and the space between two. Every measure is a multiple of 24. */
export const NODE_W = 360;
export const NODE_H = 240;
export const NODE_GAP = 24;
/** A region's head, where its name stands, and the space round its cells. */
export const REGION_HEAD = 96;
export const REGION_PAD = 24;
/** Between two regions, at least. */
export const REGION_GAP = 48;
/**
 * The whole map grows in this shape: between the page beside the Sessions list on a laptop's screen
 * (1.24) and in half of that screen (about 1).
 */
const SHAPE = 1.15;

/** Whether the map itself put it there, or a person did. */
export type PlacedBy = 'auto' | 'person';

/** A region: its top left corner on the map, and its cells across and down. */
export interface RegionPlace {
  key: string;
  x: number;
  y: number;
  cols: number;
  rows: number;
  by?: PlacedBy;
}

/** A session: its region, and its cell there, counted from 0. */
export interface NodePlace {
  key: string;
  region: string;
  col: number;
  row: number;
  by?: PlacedBy;
}

export interface MapPlaces {
  regions: RegionPlace[];
  nodes: NodePlace[];
}

/** A session that belongs on the map. */
export interface ToPlace {
  key: string;
  region: string;
  /** The lead of its team takes the first cell of a region laid out anew. */
  lead?: boolean;
  /** When it was made: the older one is placed first. */
  since: number;
}

export interface Placed extends MapPlaces {
  /** Regions that had to go elsewhere, since they were full and hemmed in. */
  moved: string[];
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const NO_PLACES: MapPlaces = { regions: [], nodes: [] };

export const regionSize = (cols: number, rows: number): { w: number; h: number } => ({
  w: 2 * REGION_PAD + cols * NODE_W + (cols - 1) * NODE_GAP,
  h: REGION_HEAD + REGION_PAD + rows * NODE_H + (rows - 1) * NODE_GAP,
});

export const regionRect = (r: RegionPlace): Rect => ({
  x: r.x,
  y: r.y,
  ...regionSize(r.cols, r.rows),
});

/** Where a card stands on the map. */
export const nodeRect = (region: RegionPlace, node: Pick<NodePlace, 'col' | 'row'>): Rect => ({
  x: region.x + REGION_PAD + node.col * (NODE_W + NODE_GAP),
  y: region.y + REGION_HEAD + node.row * (NODE_H + NODE_GAP),
  w: NODE_W,
  h: NODE_H,
});

/** Whether two rectangles are nearer than two regions may be. */
const tooNear = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w + REGION_GAP &&
  b.x < a.x + a.w + REGION_GAP &&
  a.y < b.y + b.h + REGION_GAP &&
  b.y < a.y + a.h + REGION_GAP;

/** The next size up: 2 x 1, 2 x 2, 3 x 2, 3 x 3, 4 x 3 and on. */
export const grown = (cols: number, rows: number): { cols: number; rows: number } =>
  cols > rows ? { cols, rows: rows + 1 } : { cols: cols + 1, rows };

/**
 * The size a region starts with for so many sessions: one cell stays free. That halves how often a
 * region has to move as sessions come, for a view one or two percent further out (docs/map.md).
 */
export function sizeFor(count: number): { cols: number; rows: number } {
  let size = { cols: 2, rows: 1 };
  while (size.cols * size.rows <= count) size = grown(size.cols, size.rows);
  return size;
}

/**
 * The free spot for a region of this size that keeps the whole smallest in its shape; of equal
 * ones the highest, then the one furthest left. Only spots at another region's edge are tried.
 */
export function freeSpot(
  taken: readonly Rect[],
  cols: number,
  rows: number,
): { x: number; y: number } {
  const size = regionSize(cols, rows);
  const xs = [...new Set([0, ...taken.map((r) => r.x + r.w + REGION_GAP)])];
  const ys = [...new Set([0, ...taken.map((r) => r.y + r.h + REGION_GAP)])];
  const cost = (x: number, y: number) => Math.max(x + size.w, (y + size.h) * SHAPE);
  let best: { x: number; y: number; cost: number } | null = null;
  for (const y of ys.sort((a, b) => a - b)) {
    for (const x of xs.sort((a, b) => a - b)) {
      const here = cost(x, y);
      if (best && here >= best.cost) continue;
      const rect = { x, y, ...size };
      if (!taken.some((r) => tooNear(rect, r))) best = { x, y, cost: here };
    }
  }
  // Right of everything is always free, so there is a best.
  return best ? { x: best.x, y: best.y } : { x: 0, y: 0 };
}

const byAge = (a: ToPlace, b: ToPlace): number =>
  Number(b.lead ?? false) - Number(a.lead ?? false) ||
  a.since - b.since ||
  (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

const cellKey = (col: number, row: number): string => `${col}:${row}`;

/** The first free cell in reading order; null when the region is full. */
function freeCell(region: RegionPlace, used: ReadonlySet<string>) {
  for (let row = 0; row < region.rows; row++) {
    for (let col = 0; col < region.cols; col++) {
      if (!used.has(cellKey(col, row))) return { col, row };
    }
  }
  return null;
}

/**
 * The places once these sessions, and no others, are on the map. A session keeps its cell while it
 * stays in its region; one that is gone leaves its cell free; a region nobody is in goes, unless a
 * person put it there. A region that is full grows to the right or down, whichever keeps its shape
 * and is free, else it alone moves (`moved`).
 */
export function place(before: MapPlaces, sessions: readonly ToPlace[]): Placed {
  const wanted = new Map(sessions.map((s) => [s.key, s]));
  const nodes = before.nodes.filter((n) => wanted.get(n.key)?.region === n.region);
  const stays = new Set(nodes.map((n) => n.key));
  const coming = new Map<string, ToPlace[]>();
  for (const s of sessions) {
    if (stays.has(s.key)) continue;
    const list = coming.get(s.region);
    if (list) list.push(s);
    else coming.set(s.region, [s]);
  }
  const inUse = new Set(nodes.map((n) => n.region));
  const regions = before.regions
    .filter((r) => r.by === 'person' || inUse.has(r.key) || coming.has(r.key))
    .map((r) => ({ ...r }));
  const byKey = new Map(regions.map((r) => [r.key, r]));
  const used = new Map<string, Set<string>>();
  for (const n of nodes) {
    const cells = used.get(n.region) ?? new Set<string>();
    used.set(n.region, cells.add(cellKey(n.col, n.row)));
  }
  const moved: string[] = [];
  const others = (key: string): Rect[] => regions.filter((r) => r.key !== key).map(regionRect);

  const grow = (region: RegionPlace): void => {
    const next = grown(region.cols, region.rows);
    const wider = { cols: region.cols + 1, rows: region.rows };
    const taller = { cols: region.cols, rows: region.rows + 1 };
    const round = others(region.key);
    for (const size of next.cols > region.cols ? [wider, taller] : [taller, wider]) {
      const rect = regionRect({ ...region, ...size });
      if (round.some((r) => tooNear(rect, r))) continue;
      Object.assign(region, size);
      return;
    }
    Object.assign(region, next, freeSpot(round, next.cols, next.rows));
    if (!moved.includes(region.key)) moved.push(region.key);
  };

  // Those that have a region first, so a new region does not take the room they grow into; then
  // the new ones, the largest first, which leaves the smallest gaps.
  const order = [...coming.entries()].sort(
    ([a, x], [b, y]) =>
      Number(byKey.has(b)) - Number(byKey.has(a)) || y.length - x.length || (a < b ? -1 : 1),
  );
  for (const [key, list] of order) {
    let region = byKey.get(key);
    if (!region) {
      const size = sizeFor(list.length);
      region = { key, ...size, ...freeSpot(others(key), size.cols, size.rows) };
      regions.push(region);
      byKey.set(key, region);
    }
    const cells = used.get(key) ?? new Set<string>();
    used.set(key, cells);
    for (const s of list.sort(byAge)) {
      let cell = freeCell(region, cells);
      while (!cell) {
        grow(region);
        cell = freeCell(region, cells);
      }
      cells.add(cellKey(cell.col, cell.row));
      nodes.push({ key: s.key, region: key, ...cell });
    }
  }
  return { regions, nodes, moved };
}

/** What all regions take up together; null while there is none. */
export function boundsOf(rects: readonly Rect[]): Rect | null {
  const [first] = rects;
  if (!first) return null;
  let [left, top, right, bottom] = [first.x, first.y, first.x + first.w, first.y + first.h];
  for (const r of rects) {
    left = Math.min(left, r.x);
    top = Math.min(top, r.y);
    right = Math.max(right, r.x + r.w);
    bottom = Math.max(bottom, r.y + r.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}
