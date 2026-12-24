import { expect, test } from 'bun:test';
import { COMING_EVERY_MS, COMING_TRIES, isComing } from './session-coming';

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

test('it is asked for half a minute at most', () => {
  expect(isComing({ state: 'running' }, true, COMING_TRIES - 1)).toBe(true);
  expect(isComing({ state: 'running' }, true, COMING_TRIES)).toBe(false);
  expect(COMING_TRIES * COMING_EVERY_MS).toBe(30_000);
});
