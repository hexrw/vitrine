import { describe, expect, test } from 'bun:test';
import { chordLabel, keyLabel, PALETTE_CHORD } from './key-label';
import { bindingKeys } from './row-menu';

describe('how a key is written', () => {
  test('a key as the platform’s keyboard prints it', () => {
    expect([keyLabel('Mod', true), keyLabel('Mod', false)]).toEqual(['⌘', 'Ctrl']);
    expect([keyLabel('Shift', true), keyLabel('Shift', false)]).toEqual(['⇧', 'Shift']);
    expect(keyLabel('k')).toBe('K');
  });

  test('the palette’s key under the rail’s Search: ⌘K on a Mac, Ctrl K elsewhere', () => {
    expect(bindingKeys('palette')).toContain(PALETTE_CHORD);
    expect(chordLabel(PALETTE_CHORD, true)).toBe('⌘K');
    expect(chordLabel(PALETTE_CHORD, false)).toBe('Ctrl K');
  });
});
