// Which lift of a finger is a press on the map, told from how it came down and what it did since.
// Not left to the browser: it may take a tap soon after a swipe for the end of that swipe and make
// no click of it, though the finger came down and lifted. Plain data. docs/map.md, "On a phone".
import type { Point } from '../zoom';

/** Two taps of a finger so close together are one that was meant twice. */
export const DOUBLE_TAP_MS = 400;
/** So far apart they are still at one spot, in px. */
const ONE_SPOT = 24;

export interface Taps {
  /** Where the finger came down, while its lift may still be a press. */
  down: Point | null;
  /** The press before, while a second one would make a pair with it. */
  last: { at: Point; when: number } | null;
}

/** Also once the finger moves the map, or the browser takes it away: its lift is no press then. */
export const NO_TAPS: Taps = { down: null, last: null };

/** A finger comes down, one of `fingers`: two of them pinch, and neither is a press. */
export const fingerDown = (was: Taps, at: Point, fingers: number): Taps =>
  fingers === 1 ? { ...was, down: at } : NO_TAPS;

/** It lifts, `when` in ms: no press, a press, or the second of a pair. */
export function fingerUp({ down, last }: Taps, when: number): { taps: Taps; presses: 0 | 1 | 2 } {
  if (!down) return { taps: { down, last }, presses: 0 };
  const pair =
    last !== null &&
    when - last.when < DOUBLE_TAP_MS &&
    Math.hypot(down.x - last.at.x, down.y - last.at.y) <= ONE_SPOT;
  return pair
    ? { taps: NO_TAPS, presses: 2 }
    : { taps: { down: null, last: { at: down, when } }, presses: 1 };
}
