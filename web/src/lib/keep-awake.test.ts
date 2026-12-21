// Keep this Mac awake's words on the Settings page (web/src/lib/keep-awake.ts): the line under its
// rows for each state, Remote access's quiet line, and the link's words from the registry.
import { describe, expect, test } from 'bun:test';
import type { KeepAwakeState } from '@shared/types';
import { LIFECYCLE } from './glossary-terminal';
import {
  KEEP_MAC_AWAKE_ANCHOR,
  KEEP_MAC_AWAKE_LABEL,
  keepAwakeLine,
  remoteMacSleeps,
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

describe('the line under the rows', () => {
  test('what holds now, or why not', () => {
    expect(keepAwakeLine(OFF)).toBe('Off: Vitrine does not keep this Mac awake.');
    expect(
      keepAwakeLine(state({ choice: 'sessions', holding: true, why: 'working', working: 2 })),
    ).toBe('Keeping this Mac awake: 2 sessions working.');
    expect(
      keepAwakeLine(state({ choice: 'both', holding: true, why: 'working', working: 1 })),
    ).toBe('Keeping this Mac awake: 1 session working.');
    expect(keepAwakeLine(state({ choice: 'remote', holding: true, why: 'remote' }))).toBe(
      'Keeping this Mac awake: remote access is on.',
    );
    expect(keepAwakeLine(state({ choice: 'always', holding: true, why: 'always' }))).toBe(
      'Keeping this Mac awake: always.',
    );
    expect(keepAwakeLine(state({ choice: 'always', why: 'battery', power: 'battery' }))).toBe(
      'Not holding: on battery.',
    );
    expect(keepAwakeLine(state({ choice: 'always', why: 'battery', power: 'unknown' }))).toBe(
      'Not holding: the power source is not known, so it counts as battery.',
    );
    expect(keepAwakeLine(state({ choice: 'sessions', why: 'idle' }))).toBe(
      'Not holding: nothing is working.',
    );
    expect(keepAwakeLine(state({ choice: 'remote', why: 'idle' }))).toBe(
      'Not holding: remote access is off.',
    );
    expect(keepAwakeLine(state({ choice: 'both', why: 'idle' }))).toBe(
      'Not holding: nothing is working and remote access is off.',
    );
    expect(
      keepAwakeLine(
        state({ choice: 'always', why: 'unsupported', problem: 'not supported on win32' }),
      ),
    ).toBe('Could not hold: not supported on win32.');
    expect(keepAwakeLine(state({ choice: 'always', why: 'failed', problem: 'it stopped.' }))).toBe(
      'Could not hold: it stopped.',
    );
  });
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
