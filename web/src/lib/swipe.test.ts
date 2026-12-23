import { describe, expect, test } from 'bun:test';
import { LONG_PRESS_MS } from './menu-keys';
import {
  SWIPE_ACT,
  SWIPE_OPEN,
  type Swipe,
  swipeEnd,
  swipeMove,
  swipePast,
  swipeStart,
} from './swipe';

const WIDTH = 358;

/** A finger's way from 300,400: each step's distance from the start, 16 ms apart. */
const swipe = (way: readonly (readonly [number, number])[], acts = true, from = 0): Swipe =>
  way.reduce<Swipe>(
    (s, [dx, dy], i) =>
      swipeMove(s, { x: 300 + dx, y: 400 + dy, at: (i + 1) * 16 }, { acts, width: WIDTH }),
    swipeStart({ x: 300, y: 400, at: 0 }, from),
  );

describe('a row swiped to the left', () => {
  test('nothing moves within 10 px of the start', () => {
    const s = swipe([
      [-4, 1],
      [-10, 0],
    ]);
    expect(s).toMatchObject({ step: 'waiting', shift: 0 });
    expect(swipeEnd(s, true)).toBe('back');
  });

  test('it follows the finger; let go past the threshold, the action is done', () => {
    const short = swipe([
      [-12, 2],
      [-SWIPE_ACT + 1, 6],
    ]);
    expect(short).toMatchObject({ step: 'moving', shift: -SWIPE_ACT + 1 });
    expect(swipePast(short, true)).toBe(false);
    expect(swipeEnd(short, true)).toBe('back');
    const far = swipe([
      [-12, 2],
      [-SWIPE_ACT, 6],
    ]);
    expect(swipePast(far, true)).toBe(true);
    expect(swipeEnd(far, true)).toBe('act');
  });

  test('brought back before the release, it does nothing', () => {
    const s = swipe([
      [-60, 0],
      [-200, 0],
      [-20, 0],
    ]);
    expect(swipeEnd(s, true)).toBe('back');
  });

  test('a scroll is never caught: decided once, whatever the finger does after', () => {
    for (const first of [
      [-3, 14],
      [-11, 11],
      [2, -30],
    ] as const) {
      const s = swipe([first, [-250, 14]]);
      expect(s).toMatchObject({ step: 'off', shift: 0 });
      expect(swipeEnd(s, true)).toBe('back');
    }
  });

  test('once it moves, going down with it does not stop it', () => {
    expect(
      swipe([
        [-14, 3],
        [-SWIPE_ACT, 200],
      ]),
    ).toMatchObject({ step: 'moving', shift: -SWIPE_ACT });
  });

  test('to the right nothing happens', () => {
    expect(
      swipe([
        [40, 0],
        [-200, 0],
      ]),
    ).toMatchObject({ step: 'off', shift: 0 });
  });

  test('a finger that rested opened the menu: no swipe', () => {
    const s = swipeMove(
      swipeStart({ x: 300, y: 400, at: 0 }),
      { x: 100, y: 400, at: LONG_PRESS_MS },
      { acts: true, width: WIDTH },
    );
    expect(s.step).toBe('off');
  });

  test('the row never leaves by more than its width', () => {
    expect(swipe([[-900, 0]]).shift).toBe(-WIDTH);
  });
});

describe('a row whose action has no undo', () => {
  test('the swipe never does it: it stays open on its button', () => {
    const s = swipe([[-300, 0]], false);
    expect(swipePast(s, false)).toBe(false);
    expect(swipeEnd(s, false)).toBe('open');
    // It gives way slowly past the button.
    expect(s.shift).toBeLessThan(-SWIPE_OPEN);
    expect(s.shift).toBeGreaterThan(-300);
  });

  test('less than half the button springs back', () => {
    expect(swipeEnd(swipe([[-SWIPE_OPEN / 2 + 1, 0]], false), false)).toBe('back');
    expect(swipeEnd(swipe([[-SWIPE_OPEN / 2, 0]], false), false)).toBe('open');
  });

  test('open, it closes to the right, and with a tap', () => {
    const s = swipe([[120, 0]], false, -SWIPE_OPEN);
    expect(s.shift).toBe(-SWIPE_OPEN + 120);
    expect(swipeEnd(s, false)).toBe('back');
    expect(swipeEnd(swipe([], false, -SWIPE_OPEN), false)).toBe('back');
  });
});
