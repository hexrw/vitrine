import { describe, expect, test } from 'bun:test';
import { type TerminalKeyPress, terminalKey } from './terminal-keys';

const press = (key: string, code: string, mods: Partial<TerminalKeyPress> = {}) => ({
  key,
  code,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});
const ctrl = { ctrlKey: true };
const shift = { shiftKey: true };
const sent = (bytes: string) => ({ send: bytes });

describe('terminalKey', () => {
  test('Shift+Enter and Ctrl+Enter go as CSI u, not as the Enter that submits', () => {
    for (const mac of [true, false]) {
      expect(terminalKey(press('Enter', 'Enter', shift), mac)).toEqual(sent('\x1b[13;2u'));
      expect(terminalKey(press('Enter', 'Enter', ctrl), mac)).toEqual(sent('\x1b[13;5u'));
      expect(terminalKey(press('Enter', 'Enter', { ...ctrl, ...shift }), mac)).toEqual(
        sent('\x1b[13;6u'),
      );
    }
  });

  test('Enter alone, with Alt or with ⌘ stays xterm’s', () => {
    expect(terminalKey(press('Enter', 'Enter'), true)).toBeNull();
    expect(terminalKey(press('Enter', 'Enter', { altKey: true }), true)).toBeNull();
    expect(terminalKey(press('Enter', 'Enter', { metaKey: true }), true)).toBeNull();
  });

  test('Ctrl+- and Ctrl+Shift+- are Ctrl+_ (undo)', () => {
    expect(terminalKey(press('-', 'Minus', ctrl), true)).toEqual(sent('\x1f'));
    expect(terminalKey(press('_', 'Minus', { ...ctrl, ...shift }), false)).toEqual(sent('\x1f'));
    // A layout with the minus elsewhere: the character counts, not the place.
    expect(terminalKey(press('-', 'Slash', ctrl), true)).toEqual(sent('\x1f'));
    expect(terminalKey(press('-', 'Minus'), true)).toBeNull();
  });

  test('Ctrl+Shift+letter goes as CSI u with the letter, which legacy bytes cannot carry', () => {
    expect(terminalKey(press('B', 'KeyB', { ...ctrl, ...shift }), true)).toEqual(
      sent('\x1b[98;6u'),
    );
    expect(terminalKey(press('O', 'KeyO', { ...ctrl, ...shift }), false)).toEqual(
      sent('\x1b[111;6u'),
    );
    // A layout without Latin letters: the key's place.
    expect(terminalKey(press('И', 'KeyB', { ...ctrl, ...shift }), true)).toEqual(
      sent('\x1b[98;6u'),
    );
  });

  test('Ctrl+letter, Ctrl+X Ctrl+S included, stays xterm’s legacy bytes', () => {
    for (const letter of 'abcdefghijklmnopqrstuvwxy') {
      expect(terminalKey(press(letter, `Key${letter.toUpperCase()}`, ctrl), true)).toBeNull();
    }
  });

  test('Ctrl+Z is held back: nothing could bring a suspended Claude back', () => {
    expect(terminalKey(press('z', 'KeyZ', ctrl), true)).toEqual({ hold: 'suspend' });
    expect(terminalKey(press('z', 'KeyZ', ctrl), false)).toEqual({ hold: 'suspend' });
    // AZERTY: the key that types z.
    expect(terminalKey(press('z', 'KeyW', ctrl), true)).toEqual({ hold: 'suspend' });
    expect(terminalKey(press('z', 'KeyZ'), true)).toBeNull();
  });

  test('on a Mac, ⌘← ⌘→ ⌘⌫ go to the line’s start and end and delete back to its start', () => {
    const cmd = { metaKey: true };
    expect(terminalKey(press('ArrowLeft', 'ArrowLeft', cmd), true)).toEqual(sent('\x01'));
    expect(terminalKey(press('ArrowRight', 'ArrowRight', cmd), true)).toEqual(sent('\x05'));
    expect(terminalKey(press('Backspace', 'Backspace', cmd), true)).toEqual(sent('\x15'));
    // Not elsewhere (the Windows or Super key), and not with another modifier.
    expect(terminalKey(press('ArrowLeft', 'ArrowLeft', cmd), false)).toBeNull();
    expect(terminalKey(press('ArrowLeft', 'ArrowLeft', { ...cmd, ...shift }), true)).toBeNull();
    // Every other ⌘ key stays the browser's and the app's.
    expect(terminalKey(press('k', 'KeyK', cmd), true)).toBeNull();
  });

  test('keys xterm already sends as a terminal does are left to it', () => {
    expect(terminalKey(press('Tab', 'Tab', shift), true)).toBeNull();
    expect(terminalKey(press('Escape', 'Escape'), true)).toBeNull();
    expect(terminalKey(press('ArrowLeft', 'ArrowLeft', { altKey: true }), true)).toBeNull();
    expect(terminalKey(press('Backspace', 'Backspace', { altKey: true }), true)).toBeNull();
    expect(terminalKey(press('π', 'KeyP', { altKey: true }), true)).toBeNull();
  });

  test('a key typed while an input method composes is left alone', () => {
    expect(terminalKey({ ...press('Enter', 'Enter', shift), isComposing: true }, true)).toBeNull();
  });
});
