import { describe, expect, test } from 'bun:test';
import { fingerDown, fingerUp, NO_TAPS, type Taps } from './taps';

const at = { x: 148, y: 258 };
/** Down and up at the same spot, `when` ms in; what it is, and what is known after it. */
const tap = (was: Taps, when: number, where = at) => fingerUp(fingerDown(was, where, 1), when);

describe('a finger on the map', () => {
  test('that lifts where it came down is a press, also right after one that moved the map', () => {
    const swiped = fingerUp(NO_TAPS, 1000);
    expect(swiped.presses).toBe(0);
    expect(tap(swiped.taps, 1020).presses).toBe(1);
  });

  test('is a press once: nothing is left for a lift that has no finger of its own', () => {
    const first = tap(NO_TAPS, 1000);
    expect(first.presses).toBe(1);
    expect(fingerUp(first.taps, 1010).presses).toBe(0);
  });

  test('is none beside a second one, whichever lifts first', () => {
    const two = fingerDown(fingerDown(NO_TAPS, at, 1), { x: 250, y: 300 }, 2);
    const one = fingerUp(two, 1000);
    expect([one.presses, fingerUp(one.taps, 1010).presses]).toEqual([0, 0]);
  });

  test('twice at one spot is the second of a pair, and a third time a press of its own', () => {
    const first = tap(NO_TAPS, 1000);
    const second = tap(first.taps, 1250, { x: 155, y: 262 });
    expect(second.presses).toBe(2);
    expect(tap(second.taps, 1500).presses).toBe(1);
  });

  test('later, or on another card, is a press of its own', () => {
    const first = tap(NO_TAPS, 1000);
    expect(tap(first.taps, 1400).presses).toBe(1);
    expect(tap(first.taps, 1100, { x: 148, y: 320 }).presses).toBe(1);
  });

  test('that moved the map between two taps parts them', () => {
    const first = tap(NO_TAPS, 1000);
    expect(first.taps.last).not.toBeNull();
    expect(tap(fingerUp(NO_TAPS, 1150).taps, 1300).presses).toBe(1);
  });
});
