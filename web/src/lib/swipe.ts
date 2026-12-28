// A row swiped to the left on a phone (docs/web.md, "On a phone"): the gesture's state from the
// finger's points, pure, so it is tested without a browser; components/row-swipe.tsx draws it. The
// row moves with the finger over a strip that names its one main action. Let go past the threshold,
// the action is done (it has an undo) or, when nothing takes it back, the row stays open on its
// button and a tap does it; let go before, the row springs back.
import { LONG_PRESS_MS, LONG_PRESS_SLOP } from './menu-keys';

/** How far (px) the row must be moved for the release to do its action. */
export const SWIPE_ACT = 140;
/** How far (px) the row stays moved while it shows its button. */
export const SWIPE_OPEN = 160;
/** How long the toast after a swipe offers Undo (ms). */
export const UNDO_TOAST_MS = 5000;
/** The same at a desk, where its key takes it back too. */
export const UNDO_DESK_MS = 10_000;

/** Where the finger is, and when (ms). */
export interface SwipePoint {
  x: number;
  y: number;
  at: number;
}

export interface Swipe {
  /**
   * waiting: too close to the start to tell a swipe from a tap or a long press; moving: the row
   * follows the finger; off: this touch is the page's scroll, a long press or a move to the right.
   */
  step: 'waiting' | 'moving' | 'off';
  start: SwipePoint;
  /** Where the row stood when the finger came down: 0, or open on its button. */
  from: number;
  /** Where the row stands now, in px from its place: 0 or less. */
  shift: number;
}

export interface SwipeRow {
  /** The release past the threshold does the action; false: the swipe only shows its button. */
  acts: boolean;
  /** The row's width in px. */
  width: number;
}

export const swipeStart = (start: SwipePoint, from = 0): Swipe => ({
  step: 'waiting',
  start,
  from,
  shift: from,
});

/**
 * The finger moved. The direction is decided once it is more than 10 px from its start, and never
 * again: more sideways than down, and to the left unless the row is open.
 */
export function swipeMove(s: Swipe, point: SwipePoint, row: SwipeRow): Swipe {
  if (s.step === 'off') return s;
  const dx = point.x - s.start.x;
  const dy = point.y - s.start.y;
  if (s.step === 'waiting') {
    // A finger that rested this long opened the row's menu.
    if (point.at - s.start.at >= LONG_PRESS_MS) return { ...s, step: 'off' };
    if (Math.hypot(dx, dy) <= LONG_PRESS_SLOP) return s;
    if (Math.abs(dx) <= Math.abs(dy) || (dx > 0 && s.from === 0)) return { ...s, step: 'off' };
  }
  const wanted = Math.min(0, s.from + dx);
  // A row that only shows its button gives way slowly past it.
  const shift =
    row.acts || wanted >= -SWIPE_OPEN ? wanted : -SWIPE_OPEN + (wanted + SWIPE_OPEN) / 4;
  return { ...s, step: 'moving', shift: Math.max(-row.width, shift) };
}

/** Whether letting go now would do the action. */
export const swipePast = (s: Swipe, acts: boolean): boolean =>
  acts && s.step === 'moving' && s.shift <= -SWIPE_ACT;

/** What the release does: the action, the row left open on its button, or the row back in place. */
export function swipeEnd(s: Swipe, acts: boolean): 'act' | 'open' | 'back' {
  if (s.step !== 'moving') return 'back';
  if (acts) return swipePast(s, acts) ? 'act' : 'back';
  return s.shift <= -SWIPE_OPEN / 2 ? 'open' : 'back';
}
