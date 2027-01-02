// Keep this Mac awake's words on the Settings page (web/src/lib/keep-awake.ts): the line beside it,
// its explanation, the time it ends, Remote access's quiet line, and the link's words.
import { describe, expect, test } from 'bun:test';
import { untilText } from '@shared/keep-awake';
import type { KeepAwakeState } from '@shared/types';
import { LIFECYCLE } from './glossary-terminal';
import {
  KEEP_MAC_AWAKE_ANCHOR,
  KEEP_MAC_AWAKE_LABEL,
  keepAwakeExplained,
  keepAwakeLine,
  remoteMacSleeps,
  untilChoice,
  untilWords,
} from './keep-awake';

const OFF: KeepAwakeState = {
  choice: 'off',
  onBattery: false,
  holding: false,
  why: 'off',
  working: 0,
  remote: false,
  power: 'unknown',
  problem: null,
  pid: null,
  since: null,
};
const state = (s: Partial<KeepAwakeState>): KeepAwakeState => ({ ...OFF, ...s });

const NOW = new Date(2027, 0, 1, 14, 0).getTime();
const HOUR = 3_600_000;

// Every state's reason: tests/awake-rule.test.ts, which the doctor's line shares.
describe('the line beside it', () => {
  const line = (s: Partial<KeepAwakeState>) => keepAwakeLine(state(s), NOW, 'en-GB');
  test('what holds now and when it lets go, or why not', () => {
    expect(line({})).toBe('Off: Vitrine does not keep the Mac awake.');
    expect(line({ choice: 'sessions', holding: true, why: 'working', working: 3 })).toBe(
      'Awake: 3 sessions working; lets go 5 min after they rest.',
    );
    expect(line({ choice: 'always', holding: true, why: 'always', until: NOW + HOUR })).toBe(
      'Awake now; ends at 15:00.',
    );
    expect(line({ choice: 'always', holding: true, why: 'always' })).toBe('Awake now.');
    expect(line({ choice: 'always', why: 'battery', power: 'battery' })).toBe(
      'Not holding: on battery.',
    );
    expect(line({ choice: 'both', why: 'idle' })).toBe(
      'Not holding: nothing is working and remote access is off.',
    );
    expect(line({ choice: 'always', why: 'failed', problem: 'it stopped.' })).toBe(
      'Could not hold: it stopped.',
    );
  });
});

test('its explanation: what it does, does not, costs, and what it does now', () => {
  const said = keepAwakeExplained(state({ choice: 'sessions', why: 'idle' }), NOW);
  expect(said.map(([lead]) => lead)).toEqual(['Does', 'Does not', 'Costs', 'Now']);
  expect(said[1]?.[1]).toContain('closed lid');
  expect(said[3]?.[1]).toBe('Not holding: nothing is working.');
  expect(keepAwakeExplained(undefined, NOW)[3]?.[1]).toBe('Reading what it does now…');
});

test('the time it ends, as the chooser shows it', () => {
  const words = (at: number) => untilWords(untilText(at), NOW, 'en-GB');
  expect(untilChoice('')).toBe('none');
  expect(untilWords('', NOW)).toBe('No end');
  expect(untilChoice(untilText(NOW))).toBe('set');
  expect(words(NOW + 2 * HOUR)).toBe('Until 16:00');
  expect(words(NOW + 18 * HOUR)).toContain('2 Jan');
  expect(words(NOW - HOUR)).toBe('Ended 13:00');
});

describe("Remote access's quiet line", () => {
  test('only while remote access is on and nothing keeps this Mac awake', () => {
    expect(remoteMacSleeps(true, OFF)).toBe(true);
    expect(remoteMacSleeps(true, state({ choice: 'remote', why: 'battery' }))).toBe(true);
    expect(remoteMacSleeps(true, state({ holding: true, why: 'remote' }))).toBe(false);
    expect(remoteMacSleeps(false, OFF)).toBe(false);
    // Not before the state is read.
    expect(remoteMacSleeps(true, undefined)).toBe(false);
  });

  test("the link is named by the setting's label, never a session's Keep awake", () => {
    expect(KEEP_MAC_AWAKE_LABEL).toBe('Keep this Mac awake');
    expect(KEEP_MAC_AWAKE_LABEL).not.toBe(LIFECYCLE.keepAwake);
    expect(KEEP_MAC_AWAKE_ANCHOR).toBe('keep-mac-awake');
  });
});
