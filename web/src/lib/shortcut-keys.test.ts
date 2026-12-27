// What a key pressed in the shortcut field means (web/src/lib/shortcut-keys.ts).
import { describe, expect, test } from 'bun:test';
import { SHORTCUT_REFUSED } from '@shared/shortcut';
import { heldKeys, type KeyPress, recordKey } from './shortcut-keys';

const press = (key: string, code: string, held: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...held,
});
const full = (shortcut: string) => ({ kind: 'full' as const, shortcut });

describe('recordKey', () => {
  test('modifiers alone are not a combination yet, and say what is held', () => {
    const both = press('Alt', 'AltLeft', { ctrlKey: true, altKey: true });
    expect(recordKey(both, true)).toEqual({ kind: 'held', held: 'Ctrl+Option' });
    expect(recordKey(both, false)).toEqual({ kind: 'held', held: 'Ctrl+Alt' });
    expect(heldKeys(press('Alt', 'AltLeft'), true)).toBe('');
  });

  test('a full one, by the key’s place whatever Option makes it type on a Mac', () => {
    expect(recordKey(press('˚', 'KeyK', { ctrlKey: true, altKey: true }), true)).toEqual(
      full('Ctrl+Option+K'),
    );
    expect(recordKey(press(' ', 'Space', { ctrlKey: true, altKey: true }), true)).toEqual(
      full('Ctrl+Option+Space'),
    );
    expect(recordKey(press('!', 'Digit1', { metaKey: true, shiftKey: true }), true)).toEqual(
      full('Shift+Command+1'),
    );
    expect(recordKey(press('ArrowUp', 'ArrowUp', { ctrlKey: true, metaKey: true }), true)).toEqual(
      full('Ctrl+Command+Up'),
    );
    expect(recordKey(press('F5', 'F5', { ctrlKey: true }), false)).toEqual(full('Ctrl+F5'));
  });

  test('on Linux a letter is the one the key types, as X11 finds it', () => {
    const z = press('z', 'KeyY', { ctrlKey: true, altKey: true });
    expect(recordKey(z, false)).toEqual(full('Ctrl+Option+Z'));
    expect(recordKey(z, true)).toEqual(full('Ctrl+Option+Y'));
  });

  test('Escape keeps, Backspace clears, Tab goes on', () => {
    expect(recordKey(press('Escape', 'Escape'), true)).toEqual({ kind: 'keep' });
    expect(recordKey(press('Backspace', 'Backspace'), true)).toEqual({ kind: 'clear' });
    expect(recordKey(press('Tab', 'Tab', { shiftKey: true }), true)).toEqual({ kind: 'pass' });
  });

  test('a key alone, with one modifier, or outside the list is refused with why', () => {
    const few = { kind: 'refused' as const, why: SHORTCUT_REFUSED.few };
    expect(recordKey(press('k', 'KeyK'), true)).toEqual(few);
    expect(recordKey(press('K', 'KeyK', { shiftKey: true }), true)).toEqual(few);
    expect(recordKey(press('c', 'KeyC', { metaKey: true }), true)).toEqual(few);
    expect(recordKey(press('v', 'KeyV', { ctrlKey: true }), false)).toEqual(few);
    expect(recordKey(press('F5', 'F5', { shiftKey: true }), true)).toEqual(few);
    const key = { kind: 'refused' as const, why: SHORTCUT_REFUSED.key };
    expect(recordKey(press(',', 'Comma', { metaKey: true }), true)).toEqual(key);
    expect(recordKey(press('Backspace', 'Backspace', { ctrlKey: true }), true)).toEqual(key);
    expect(recordKey(press('Enter', 'NumpadEnter', { ctrlKey: true }), true)).toEqual(key);
  });
});
