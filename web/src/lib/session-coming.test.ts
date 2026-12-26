import { expect, test } from 'bun:test';
import { COMING_FOR_MS, comingWait, isComing } from './session-coming';

test('not found is not yet, while the Sessions list has it running', () => {
  expect(isComing({ state: 'running' }, true, 1)).toBe(true);
  // Found, or failed another way: nothing to wait for.
  expect(isComing({ state: 'running' }, false, 0)).toBe(false);
});

test('a session no record runs is gone: removed, asleep, or never there', () => {
  expect(isComing(null, true, 1)).toBe(false);
  expect(isComing({ state: 'sleeping' }, true, 1)).toBe(false);
  expect(isComing({ state: 'exited' }, true, 1)).toBe(false);
});

test('it is asked soon at first, then every 3 s', () => {
  expect([1, 2, 3, 4, 5, 11].map(comingWait)).toEqual([500, 1000, 2000, 3000, 3000, 3000]);
  // Not told anything yet counts as the first time.
  expect(comingWait(0)).toBe(500);
});

test('it is asked for half a minute at most, a dozen times', () => {
  const waits: number[] = [];
  for (let tries = 1; tries < 100; tries++) {
    const wait = comingWait(tries);
    if (wait === false) break;
    waits.push(wait);
  }
  expect(waits).toHaveLength(11);
  const all = waits.reduce((sum, wait) => sum + wait, 0);
  expect(all).toBe(27_500);
  // One more wait would pass the half minute, and it stays given up after that.
  expect(all + 3000).toBeGreaterThan(COMING_FOR_MS);
  expect([12, 13, 500].map(comingWait)).toEqual([false, false, false]);
  expect(isComing({ state: 'running' }, true, 11)).toBe(true);
  expect(isComing({ state: 'running' }, true, 12)).toBe(false);
});
