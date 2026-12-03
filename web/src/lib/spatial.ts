// Moving between cards with the keyboard: down a column, across to the next, in a list.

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
