import { expect, test } from 'bun:test';
import { sleepReason } from '../src/shared/sleep-reason.ts';

const s = (over: Partial<Parameters<typeof sleepReason>[0]> = {}) => ({
  state: 'sleeping' as const,
  sleptWhy: null,
  exitReason: null,
  startedAt: 1,
  ...over,
});

test('why a session that does not run sleeps: one answer for the pages and the command', () => {
  expect(sleepReason(s({ state: 'running' }))).toBeNull();
  expect(sleepReason(s({ sleptWhy: 'idle' }))).toBe('idle');
  expect(sleepReason(s({ sleptWhy: 'archived' }))).toBe('archived');
  expect(sleepReason(s({ sleptWhy: 'wake-up' }))).toBe('wake-up');
  expect(sleepReason(s({ sleptWhy: 'asked' }))).toBe('asked');
  expect(sleepReason(s({ state: 'exited', exitReason: 'stopped' }))).toBe('stopped');
  expect(sleepReason(s({ state: 'exited', exitReason: 'untrusted' }))).toBe('untrusted');
  expect(sleepReason(s({ state: 'exited', exitReason: 'crashed' }))).toBe('crashed');
  expect(sleepReason(s({ state: 'exited', exitReason: 'exited' }))).toBe('exited');
  expect(sleepReason(s({ state: 'exited' }))).toBe('exited');
});

test('a rule’s stop is the rule’s, and the daemon’s own stop is nobody’s', () => {
  expect(sleepReason(s({ state: 'exited', exitReason: 'stopped', sleptWhy: 'idle' }))).toBe('idle');
  expect(sleepReason(s({ exitReason: 'stopped' }))).toBe('restart');
  expect(sleepReason(s({ startedAt: null }))).toBe('never');
});
