// This computer's line on the Settings page (web/src/lib/machine.ts): what was detected and whether
// you are at it, for each word.
import { describe, expect, test } from 'bun:test';
import { SETTINGS } from '@shared/settings-registry';
import type { MachineState } from '@shared/types';
import { machineLine } from './machine';

const HERE: MachineState = {
  choice: 'auto',
  kind: 'own',
  detected: 'own',
  why: 'battery',
  word: 'here',
  idleSeconds: 12,
  lid: 'open',
  locked: false,
  power: 'mains',
  batteryPercent: 81,
  keptAwake: false,
  advice: '',
  at: 0,
};
const line = (s: Partial<MachineState>) => machineLine({ ...HERE, ...s });

describe('the line under This computer', () => {
  test('your own computer, by how long ago the last input was', () => {
    expect(line({})).toBe('Detected: your own computer. You are here, last input 12 s ago.');
    expect(line({ word: 'near', idleSeconds: 300 })).toBe(
      'Detected: your own computer. You were here a moment ago, last input 5 min ago.',
    );
    expect(line({ word: 'away', idleSeconds: 7200 })).toBe(
      'Detected: your own computer. You are away, last input 2 h ago.',
    );
  });

  test('away by the lid or the lock says so; no time known, none said', () => {
    expect(line({ word: 'away', lid: 'closed', locked: true, idleSeconds: null })).toBe(
      'Detected: your own computer. You are away, the lid is closed, the screen is locked.',
    );
  });

  test('a server, by itself or by the setting, and what could not be read', () => {
    expect(line({ detected: 'server', kind: 'server', word: 'nobody', why: 'none' })).toBe(
      'Detected: a server. Nobody sits at it.',
    );
    expect(line({ choice: 'server', kind: 'server', word: 'nobody' })).toBe(
      'Set to a server, so nobody is taken to sit at it. Detected: your own computer.',
    );
    expect(line({ choice: 'own', kind: 'own', detected: 'server', why: 'none' })).toBe(
      'Set to your own computer. Detected: a server. You are here, last input 12 s ago.',
    );
    expect(line({ why: 'unread', word: 'unknown', idleSeconds: null })).toBe(
      'Not detected, so it counts as your own computer. Whether you are here cannot be read.',
    );
  });
});

test('the setting it stands under is in the registry, never the helper’s', () => {
  const def = SETTINGS.find((s) => s.key === 'thisComputer');
  expect(def).toMatchObject({ label: 'This computer', default: 'auto', helper: 'never' });
});
