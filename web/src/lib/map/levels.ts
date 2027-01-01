// How much of a session the map shows at each zoom: far, a tile with its state's mark, drawn on the
// canvas; mid, a card; near, a card with room for what the session says. The numbers are those
// measured in docs/map.md.

export type Level = 'far' | 'mid' | 'near';

/** Cards in the page at most. */
export const MOST_CARDS = 120;
/** With so many fewer in view a map that was far for their number shows cards again. */
const CARDS_AGAIN = 100;
/** A card is about 120 px wide here, the least a title can be read in. */
export const MID_FROM = 0.33;
const MID_UNTIL = 0.3;
/**
 * A card is 266 px wide here. Both are under the zoom's own step of 75 %, so that step is the same
 * map whether one comes to it from nearer, from further out or back from a session.
 */
export const NEAR_FROM = 0.74;
export const NEAR_UNTIL = 0.7;

/**
 * The level at this zoom with so many sessions in view. Each starts later than the one before it
 * ends, so a zoom that rests on the border does not flicker. A phone has no `near`: a card that
 * shows a chat would take the whole window, so there one session opens in a sheet (map-sheet.tsx).
 */
export function levelAt(
  before: Level | null,
  zoom: number,
  inView: number,
  most: 'mid' | 'near' = 'near',
): Level {
  const crowded = inView > (before === 'far' ? CARDS_AGAIN : MOST_CARDS);
  if (crowded || zoom < (before === null || before === 'far' ? MID_FROM : MID_UNTIL)) return 'far';
  return most === 'near' && zoom >= (before === 'near' ? NEAR_UNTIL : NEAR_FROM) ? 'near' : 'mid';
}

/**
 * The sizes a card's inside is laid out at. While the fingers move it is only scaled; at rest it is
 * laid out at the nearest of these, so its letters are 12 to 14 px again and the lines more.
 */
export const TEXT_STEPS = [0.33, 0.4, 0.5, 0.63, 0.75, 0.85, 1, 1.25, 1.6, 2, 2.5] as const;

/** The largest step that is no larger than the zoom, so letters only ever grow a little. */
export const textStep = (zoom: number): number =>
  [...TEXT_STEPS].reverse().find((step) => step <= zoom + 1e-3) ?? TEXT_STEPS[0];

export const percentOf = (zoom: number): number => Math.round(zoom * 100);
