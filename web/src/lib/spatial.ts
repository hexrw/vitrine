// Moving between cards with the keyboard: through the board's sections of grids, down a
// column and across to the next in the columns layout, along the list.

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A column of cards on the board (or the one list), in viewport pixels. */
export interface Lane {
  /** The column's own box, cards or not. */
  box: Box;
  /** Its cards, top to bottom. */
  keys: readonly string[];
  /** Where the cards on screen are; cards a virtual list has not rendered are missing. */
  boxes: ReadonlyMap<string, Box>;
}

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Place {
  lane: number;
  index: number;
}

const acrossOverlap = (a: Box, b: Box) => a.left < b.right && b.left < a.right;
const downOverlap = (a: Box, b: Box) => a.top < b.bottom && b.top < a.bottom;

export function locate(lanes: readonly Lane[], key: string): Place | null {
  for (const [lane, l] of lanes.entries()) {
    const index = l.keys.indexOf(key);
    if (index >= 0) return { lane, index };
  }
  return null;
}

/** The nearest non-empty lane that passes `test`, by `score` (lower is nearer). */
function nearestLane(
  lanes: readonly Lane[],
  from: number,
  test: (lane: Lane) => boolean,
  score: (lane: Lane) => number,
): number | null {
  let best: number | null = null;
  lanes.forEach((lane, i) => {
    if (i === from || lane.keys.length === 0 || !test(lane)) return;
    const current = best === null ? undefined : lanes[best];
    if (!current || score(lane) < score(current)) best = i;
  });
  return best;
}

/** The card in a lane nearest a height on screen. */
function nearestCard(lane: Lane, y: number | null, fallback: number): number {
  const last = lane.keys.length - 1;
  if (y === null) return Math.min(fallback, last);
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  lane.keys.forEach((key, i) => {
    const box = lane.boxes.get(key);
    if (!box) return;
    const distance = y < box.top ? box.top - y : y > box.bottom ? y - box.bottom : 0;
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  });
  if (best >= 0) return best;
  if (y > lane.box.bottom) return last;
  if (y < lane.box.top) return 0;
  return Math.min(fallback, last);
}

/**
 * Where a key press moves the focus. Down and up go along the column and on
 * into the column below or above it; left and right go to the card at the same
 * height in the next column of the same row. Null where there is nowhere to go.
 */
export function move(
  lanes: readonly Lane[],
  from: Place,
  direction: Direction,
  fromBox: Box | null,
): Place | null {
  const here = lanes[from.lane];
  if (!here) return null;
  const own = here.box;

  if (direction === 'down' || direction === 'up') {
    const index = from.index + (direction === 'down' ? 1 : -1);
    if (index >= 0 && index < here.keys.length) return { lane: from.lane, index };
    const below = direction === 'down';
    const lane = nearestLane(
      lanes,
      from.lane,
      (l) =>
        acrossOverlap(l.box, own) &&
        (below ? l.box.top >= own.bottom - 1 : l.box.bottom <= own.top + 1),
      (l) => (below ? l.box.top : -l.box.bottom),
    );
    if (lane === null) return null;
    return { lane, index: below ? 0 : (lanes[lane]?.keys.length ?? 1) - 1 };
  }

  const left = direction === 'left';
  const lane = nearestLane(
    lanes,
    from.lane,
    (l) =>
      downOverlap(l.box, own) && (left ? l.box.right <= own.left + 1 : l.box.left >= own.right - 1),
    (l) => (left ? -l.box.right : l.box.left),
  );
  const target = lane === null ? undefined : lanes[lane];
  if (lane === null || !target) return null;
  const y = fromBox ? (fromBox.top + fromBox.bottom) / 2 : null;
  return { lane, index: nearestCard(target, y, from.index) };
}

/** Where keyboard movement starts when nothing is focused: the topmost card in view, leftmost first. */
export function firstInView(lanes: readonly Lane[], top: number, bottom: number): Place | null {
  const shown = lanes.flatMap((lane, l) =>
    lane.keys.flatMap((key, index) => {
      const box = lane.boxes.get(key);
      return box ? [{ place: { lane: l, index }, box }] : [];
    }),
  );
  const order = (a: { box: Box }, b: { box: Box }) =>
    a.box.top - b.box.top || a.box.left - b.box.left;
  const whole = shown.filter(({ box }) => box.top >= top && box.bottom <= bottom).sort(order);
  const part = shown.filter(({ box }) => box.bottom > top && box.top < bottom).sort(order);
  return (whole[0] ?? part[0])?.place ?? null;
}

// ------------------------------------------------------------------ the board's sections
//
// The board stacks its sections top to bottom; inside one, cards fill a grid of `cols` columns
// row by row. Where a card sits follows from its index, so moving needs no measuring.

/** One section of the board for the keyboard: its cards in reading order, shown or not. */
export interface GridSection {
  id: string;
  cols: number;
  /** Closed sections show their header only. */
  open: boolean;
  keys: readonly string[];
}

/** A card of a section, or (index HEADER) its header. */
export interface GridPlace {
  section: number;
  index: number;
}

export const HEADER = -1;

export type GridMove = Direction | 'next' | 'prev';

const shows = (s: GridSection | undefined): s is GridSection => !!s?.open && s.keys.length > 0;

/** Where a section starts and ends for the keyboard: its cards when open, else its header. */
function edge(sections: readonly GridSection[], section: number, last: boolean): GridPlace | null {
  const s = sections[section];
  if (!s) return null;
  if (!shows(s)) return { section, index: HEADER };
  return { section, index: last ? s.keys.length - 1 : 0 };
}

/** The first card or closed header, where movement starts when nothing is focused. */
export function firstStop(sections: readonly GridSection[]): GridPlace | null {
  return sections.length > 0 ? edge(sections, 0, false) : null;
}

/** A card of an open section; closed sections show none. */
export function gridLocate(sections: readonly GridSection[], key: string): GridPlace | null {
  for (const [section, s] of sections.entries()) {
    if (!shows(s)) continue;
    const index = s.keys.indexOf(key);
    if (index >= 0) return { section, index };
  }
  return null;
}

/** The same column in a section's first row (down into it) or its last row (up into it). */
function columnIn(sections: readonly GridSection[], section: number, col: number, last: boolean) {
  const s = sections[section];
  if (!s) return null;
  if (!shows(s)) return { section, index: HEADER };
  const cols = Math.max(1, s.cols);
  const n = s.keys.length;
  const start = last ? Math.floor((n - 1) / cols) * cols : 0;
  return { section, index: Math.min(start + Math.min(col, cols - 1), n - 1) };
}

/**
 * Where a key moves the focus on the board. j and k (next, prev) read in order, row by row
 * and on into the next section, stopping on a closed section's header. Down and up keep the
 * column, into the section below or above; left and right go along the row and stop at its
 * ends. Null where there is nowhere to go.
 */
export function gridStep(
  sections: readonly GridSection[],
  from: GridPlace,
  move: GridMove,
): GridPlace | null {
  const here = sections[from.section];
  if (!here) return null;
  const header = from.index === HEADER;
  const n = here.keys.length;
  const cols = Math.max(1, here.cols);
  const col = header ? 0 : from.index % cols;

  switch (move) {
    case 'next':
      if (header && shows(here)) return { section: from.section, index: 0 };
      if (!header && from.index + 1 < n) return { section: from.section, index: from.index + 1 };
      return edge(sections, from.section + 1, false);
    case 'prev':
      if (!header && from.index > 0) return { section: from.section, index: from.index - 1 };
      return edge(sections, from.section - 1, true);
    case 'down': {
      if (header && shows(here)) return { section: from.section, index: 0 };
      if (!header) {
        const below = from.index + cols;
        if (below < n) return { section: from.section, index: below };
        const nextRow = (Math.floor(from.index / cols) + 1) * cols;
        if (nextRow < n) return { section: from.section, index: n - 1 };
      }
      return columnIn(sections, from.section + 1, col, false);
    }
    case 'up':
      if (!header && from.index >= cols) return { section: from.section, index: from.index - cols };
      return columnIn(sections, from.section - 1, col, true);
    case 'left':
      if (header || col === 0) return null;
      return { section: from.section, index: from.index - 1 };
    case 'right':
      if (header || col === cols - 1 || from.index + 1 >= n) return null;
      return { section: from.section, index: from.index + 1 };
  }
}

/** [ and ]: the previous or next section's first card, or its header when it is closed. */
export function sectionStep(
  sections: readonly GridSection[],
  from: GridPlace,
  direction: 'next' | 'prev',
): GridPlace | null {
  return edge(sections, from.section + (direction === 'next' ? 1 : -1), false);
}

/**
 * How far to scroll so a box shows between `view.top` (under the sticky bars)
 * and `view.bottom`: nothing when it already does, just enough otherwise, and
 * its top when it is taller than the view.
 */
export function revealDelta(
  box: Pick<Box, 'top' | 'bottom'>,
  view: { top: number; bottom: number },
): number {
  if (box.top < view.top) return box.top - view.top;
  if (box.bottom > view.bottom) return Math.min(box.bottom - view.bottom, box.top - view.top);
  return 0;
}
