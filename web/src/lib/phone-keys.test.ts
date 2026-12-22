import { describe, expect, test } from 'bun:test';
import { KEY_ROW, PHONE_FIT } from './glossary-terminal';
import {
  ctrlAfter,
  keyboardInset,
  ROW_KEYS,
  type RowEntry,
  type RowKey,
  rowKeyBytes,
  SHEET_KEYS,
  sheetEntries,
  withCtrl,
} from './phone-keys';
import { keyBytes, type NamedKey } from './terminal-keys';

const hex = (bytes: string) =>
  [...bytes].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join(' ');

const byId = (id: RowKey): RowEntry => {
  const found = [...ROW_KEYS, ...SHEET_KEYS].find((e) => e.id === id);
  if (!found) throw new Error(`no key ${id}`);
  return found;
};

/** What a key of the row or the sheet sends, in hex, Ctrl off, normal cursor keys. */
const sends = (id: RowKey, ctrl = false, appCursor = false) => {
  const got = rowKeyBytes(byId(id), ctrl, appCursor);
  if (!got) return null;
  return 'send' in got ? hex(got.send) : got;
};

describe('the one key table (lib/terminal-keys.ts keyBytes)', () => {
  // The bytes the desk's keys send, as tests/e2e/terminal.e2e.ts reads them from a program.
  test('each named key, alone and with modifiers, as the desk sends it', () => {
    const cases: [NamedKey, Parameters<typeof keyBytes>[1], string][] = [
      ['Escape', {}, '1b'],
      ['Tab', {}, '09'],
      ['Tab', { shiftKey: true }, '1b 5b 5a'],
      ['Enter', {}, '0d'],
      ['Enter', { shiftKey: true }, '1b 5b 31 33 3b 32 75'],
      ['Enter', { ctrlKey: true }, '1b 5b 31 33 3b 35 75'],
      ['Enter', { altKey: true }, '1b 0d'],
      ['ArrowUp', {}, '1b 5b 41'],
      ['ArrowDown', {}, '1b 5b 42'],
      ['ArrowRight', {}, '1b 5b 43'],
      ['ArrowLeft', {}, '1b 5b 44'],
      ['ArrowUp', { shiftKey: true }, '1b 5b 31 3b 32 41'],
      ['ArrowLeft', { altKey: true }, '1b 5b 31 3b 33 44'],
      ['ArrowDown', { ctrlKey: true }, '1b 5b 31 3b 35 42'],
      ['Home', {}, '1b 5b 48'],
      ['End', {}, '1b 5b 46'],
      ['Home', { ctrlKey: true }, '1b 5b 31 3b 35 48'],
      ['End', { ctrlKey: true }, '1b 5b 31 3b 35 46'],
      ['PageUp', {}, '1b 5b 35 7e'],
      ['PageDown', {}, '1b 5b 36 7e'],
      ['PageUp', { ctrlKey: true }, '1b 5b 35 3b 35 7e'],
    ];
    for (const [key, mods, bytes] of cases) {
      expect(`${key} ${JSON.stringify(mods)} ${hex(keyBytes(key, mods))}`).toBe(
        `${key} ${JSON.stringify(mods)} ${bytes}`,
      );
    }
  });

  test('with application cursor keys on, a plain arrow, Home or End goes as SS3', () => {
    expect(hex(keyBytes('ArrowUp', {}, true))).toBe('1b 4f 41');
    expect(hex(keyBytes('Home', {}, true))).toBe('1b 4f 48');
    // With a modifier the CSI form stays, as xterm.js sends it.
    expect(hex(keyBytes('ArrowUp', { ctrlKey: true }, true))).toBe('1b 5b 31 3b 35 41');
    expect(hex(keyBytes('PageUp', {}, true))).toBe('1b 5b 35 7e');
  });
});

describe("the phone's key row", () => {
  test('the row: Esc, Tab, Ctrl, the four arrows, Enter and more, named by the glossary', () => {
    expect(ROW_KEYS.map((e) => e.id)).toEqual([
      'esc',
      'tab',
      'ctrl',
      'left',
      'up',
      'down',
      'right',
      'enter',
      'more',
    ]);
    for (const e of [...ROW_KEYS, ...SHEET_KEYS]) {
      expect(e.label).toBe(KEY_ROW[e.id].label);
      expect(e.name).toBe(KEY_ROW[e.id].name);
    }
  });

  test('the sheet: Ctrl+C, D, L, R, Shift+Tab, Page Up, Page Down, Home, End, Paste', () => {
    expect(SHEET_KEYS.map((e) => e.id)).toEqual([
      'ctrlC',
      'ctrlD',
      'ctrlL',
      'ctrlR',
      'shiftTab',
      'pageUp',
      'pageDown',
      'home',
      'end',
      'paste',
    ]);
  });

  test('only the arrows repeat when held', () => {
    expect(ROW_KEYS.filter((e) => e.repeats).map((e) => e.id)).toEqual([
      'left',
      'up',
      'down',
      'right',
    ]);
    expect(SHEET_KEYS.some((e) => e.repeats)).toBe(false);
  });

  test('each key sends the bytes the desk’s key sends', () => {
    const expected: Partial<Record<RowKey, string>> = {
      esc: '1b',
      tab: '09',
      up: '1b 5b 41',
      down: '1b 5b 42',
      left: '1b 5b 44',
      right: '1b 5b 43',
      enter: '0d',
      ctrlC: '03',
      ctrlD: '04',
      ctrlL: '0c',
      ctrlR: '12',
      shiftTab: '1b 5b 5a',
      pageUp: '1b 5b 35 7e',
      pageDown: '1b 5b 36 7e',
      home: '1b 5b 48',
      end: '1b 5b 46',
    };
    for (const [id, bytes] of Object.entries(expected)) {
      expect(`${id} ${sends(id as RowKey)}`).toBe(`${id} ${bytes}`);
    }
    // The row's own buttons send nothing themselves.
    expect(sends('ctrl')).toBeNull();
    expect(sends('more')).toBeNull();
    expect(sends('paste')).toBeNull();
  });

  test('the arrows follow application cursor keys', () => {
    expect(sends('up', false, true)).toBe('1b 4f 41');
    expect(sends('end', false, true)).toBe('1b 4f 46');
  });

  test('with the sticky Ctrl on, a key of the row goes with Ctrl as the desk sends it', () => {
    expect(sends('up', true)).toBe('1b 5b 31 3b 35 41');
    expect(sends('home', true)).toBe('1b 5b 31 3b 35 48');
    expect(sends('pageDown', true)).toBe('1b 5b 36 3b 35 7e');
    // Ctrl+Enter sends what is queued now.
    expect(sends('enter', true)).toBe('1b 5b 31 33 3b 35 75');
    // Esc and Tab go as they are.
    expect(sends('esc', true)).toBe('1b');
    expect(sends('tab', true)).toBe('09');
    expect(sends('ctrlC', true)).toBe('03');
  });
});

describe('the sticky Ctrl', () => {
  test('a tap turns it on, another off; anything sent lets it go', () => {
    expect(ctrlAfter(false, 'tap')).toBe(true);
    expect(ctrlAfter(true, 'tap')).toBe(false);
    expect(ctrlAfter(true, 'sent')).toBe(false);
    expect(ctrlAfter(false, 'sent')).toBe(false);
  });

  test('the next letter typed goes with Ctrl: c is 0x03, a capital too', () => {
    expect(withCtrl('c')).toEqual({ send: '\x03' });
    expect(withCtrl('C')).toEqual({ send: '\x03' });
    expect(withCtrl('a')).toEqual({ send: '\x01' });
    expect(withCtrl('y')).toEqual({ send: '\x19' });
  });

  test('Ctrl+Z is held back as at the desk; Space, [ and - as the desk sends them', () => {
    expect(withCtrl('z')).toEqual({ hold: 'suspend' });
    expect(withCtrl(' ')).toEqual({ send: '\x00' });
    expect(withCtrl('[')).toEqual({ send: '\x1b' });
    expect(withCtrl('-')).toEqual({ send: '\x1f' });
    expect(withCtrl('_')).toEqual({ send: '\x1f' });
  });

  test('anything else goes as typed: a digit, a word the keyboard put in', () => {
    expect(withCtrl('5')).toEqual({ send: '5' });
    expect(withCtrl('hello')).toEqual({ send: 'hello' });
  });
});

describe('the keyboard’s inset', () => {
  test('0 while the keyboard is down, the covered part while it is up', () => {
    expect(keyboardInset(844, 844, 0)).toBe(0);
    // A toolbar's worth is not a keyboard.
    expect(keyboardInset(844, 760, 0)).toBe(0);
    expect(keyboardInset(844, 500, 0)).toBe(344);
    // The visual viewport scrolled down by the browser covers less from below.
    expect(keyboardInset(844, 500, 100)).toBe(244);
  });
});

describe('the "more" sheet’s entries', () => {
  test('the keys, then Fit to this phone on a paired device, named as it stands', () => {
    expect(sheetEntries(null).map((e) => e.id)).toEqual(SHEET_KEYS.map((e) => e.id));
    const unfitted = sheetEntries({ fitted: false });
    expect(unfitted.at(-1)).toMatchObject({ id: 'fitPhone', label: PHONE_FIT.fit });
    const fitted = sheetEntries({ fitted: true });
    expect(fitted.at(-1)).toMatchObject({
      id: 'fitPhone',
      label: PHONE_FIT.back,
      name: PHONE_FIT.fit,
    });
  });
});
