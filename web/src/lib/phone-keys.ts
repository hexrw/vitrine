// The key row on a phone's terminal (docs/web.md, "On a phone"): the keys a phone's keyboard lacks,
// over the on-screen keyboard, and the sheet of the rest behind its "more" button. Every key sends
// what the desk's key sends, from the one table in lib/terminal-keys.ts (`keyBytes`, `ctrlByte`).
// Ctrl is sticky: tapped, the next key typed (on the phone's keyboard or in the row) goes with
// Ctrl, then it lets go. Pure, for phone-keys.test.ts; features/terminal/key-row.tsx draws it.
import { KEY_ROW, PHONE_FIT } from './glossary-terminal';
import { KEYBOARD_MIN } from './phone';
import type { MenuEntry } from './row-menu';
import { CTRL_UNDO, ctrlByte, type KeyMods, keyBytes, type NamedKey } from './terminal-keys';

/** A key of the row or its sheet. */
export type RowKey =
  | 'esc'
  | 'tab'
  | 'ctrl'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'enter'
  | 'more'
  | 'ctrlC'
  | 'ctrlD'
  | 'ctrlL'
  | 'ctrlR'
  | 'shiftTab'
  | 'pageUp'
  | 'pageDown'
  | 'home'
  | 'end'
  | 'paste';

/** What a key does: send a named key, send Ctrl with a letter, or something the row does itself. */
export type KeyDoes =
  | { named: NamedKey; mods?: KeyMods }
  | { ctrl: string }
  | { row: 'ctrl' | 'more' | 'paste' };

export interface RowEntry {
  id: RowKey;
  label: string;
  /** What a screen reader says. */
  name: string;
  does: KeyDoes;
  /** Held down, it repeats (the arrows). */
  repeats?: boolean;
}

const entry = (id: RowKey, does: KeyDoes, repeats = false): RowEntry => ({
  id,
  label: KEY_ROW[id].label,
  name: KEY_ROW[id].name,
  does,
  ...(repeats ? { repeats } : {}),
});

/** The row, in order: Esc, Tab, Ctrl, the four arrows, Enter, and the button of the sheet. */
export const ROW_KEYS: readonly RowEntry[] = [
  entry('esc', { named: 'Escape' }),
  entry('tab', { named: 'Tab' }),
  entry('ctrl', { row: 'ctrl' }),
  entry('left', { named: 'ArrowLeft' }, true),
  entry('up', { named: 'ArrowUp' }, true),
  entry('down', { named: 'ArrowDown' }, true),
  entry('right', { named: 'ArrowRight' }, true),
  entry('enter', { named: 'Enter' }),
  entry('more', { row: 'more' }),
];

/**
 * The sheet behind "more", in order; Fit to this phone follows them there, from the session's
 * menu (lib/session-menu.ts), on a paired device.
 */
export const SHEET_KEYS: readonly RowEntry[] = [
  entry('ctrlC', { ctrl: 'c' }),
  entry('ctrlD', { ctrl: 'd' }),
  entry('ctrlL', { ctrl: 'l' }),
  entry('ctrlR', { ctrl: 'r' }),
  entry('shiftTab', { named: 'Tab', mods: { shiftKey: true } }),
  entry('pageUp', { named: 'PageUp' }),
  entry('pageDown', { named: 'PageDown' }),
  entry('home', { named: 'Home' }),
  entry('end', { named: 'End' }),
  entry('paste', { row: 'paste' }),
];

/** What sending gives: bytes, or nothing with the reason the desk gives (Ctrl+Z held back). */
export type Sent = { send: string } | { hold: 'suspend' };

/**
 * The bytes a key of the row or the sheet sends; null for the row's own (Ctrl, more, Paste).
 * `ctrl`: the sticky Ctrl is on, so a named key goes with Ctrl, as the desk sends Ctrl with it.
 * `appCursor`: the program asked for application cursor keys (xterm's modes).
 */
export function rowKeyBytes(e: RowEntry, ctrl: boolean, appCursor: boolean): Sent | null {
  const does = e.does;
  if ('row' in does) return null;
  if ('ctrl' in does) return ctrlLetter(does.ctrl);
  // Ctrl with Esc or Tab sends them as they are: a browser keeps Ctrl+Tab, Ctrl+Esc is Esc.
  const withCtrl = ctrl && does.named !== 'Escape' && does.named !== 'Tab';
  const mods: KeyMods = { ...does.mods, ...(withCtrl ? { ctrlKey: true } : {}) };
  return { send: keyBytes(does.named, mods, appCursor) };
}

/** Ctrl with a letter as the desk sends it: Ctrl+Z is held back, as there. */
function ctrlLetter(letter: string): Sent {
  return letter.toLowerCase() === 'z' ? { hold: 'suspend' } : { send: ctrlByte(letter) };
}

/**
 * What the phone's keyboard typed becomes while the sticky Ctrl is on: a letter its Ctrl byte
 * (Ctrl+Z held back), Space 0x00, [ Esc, - and _ Ctrl+_ (undo), as the desk sends them; anything
 * else (a digit, a word the keyboard put in at once) goes as typed.
 */
export function withCtrl(typed: string): Sent {
  if (typed.length !== 1) return { send: typed };
  if (/^[a-z]$/i.test(typed)) return ctrlLetter(typed);
  if (typed === ' ') return { send: '\x00' };
  if (typed === '[') return { send: '\x1b' };
  if (typed === '-' || typed === '_') return { send: CTRL_UNDO };
  return { send: typed };
}

/**
 * The sticky Ctrl: tapped, it is on; tapped again, off; anything sent (a key typed, a key of the
 * row or the sheet, a paste) lets it go. Opening the sheet leaves it as it is.
 */
export type CtrlEvent = 'tap' | 'sent';
export function ctrlAfter(on: boolean, event: CtrlEvent): boolean {
  return event === 'tap' ? !on : false;
}

/** A held arrow: the first repeat after this long (ms), then one every REPEAT_EVERY. */
export const REPEAT_DELAY = 400;
export const REPEAT_EVERY = 70;

/** A touch target's least size (px), on the row and in its sheet. */
export const TOUCH_TARGET = 44;

/**
 * How far the on-screen keyboard covers the layout from below (px), from the visual viewport:
 * the layout's height less where the visual viewport ends. 0 while it is down (under KEYBOARD_MIN,
 * a browser's toolbars), so the row sits on the page's bottom then.
 */
export function keyboardInset(
  layoutHeight: number,
  visualHeight: number,
  visualTop: number,
  min = KEYBOARD_MIN,
): number {
  const covered = Math.round(layoutHeight - (visualHeight + visualTop));
  return layoutHeight - visualHeight > min && covered > 0 ? covered : 0;
}

/** An entry of the "more" sheet: a key, or Fit to this phone on a paired device. */
export type SheetId = RowKey | 'fitPhone';

/**
 * The sheet's entries as menu entries (components/sheet-menu.tsx draws them): the keys, then Fit
 * to this phone with the label it has now when `fit` is given (a paired device), else not there.
 */
export function sheetEntries(fit: { fitted: boolean } | null): MenuEntry<SheetId>[] {
  const keys: MenuEntry<SheetId>[] = SHEET_KEYS.map((e) => ({
    id: e.id,
    label: e.label,
    name: e.name,
    group: 'other',
  }));
  if (!fit) return keys;
  return [
    ...keys,
    {
      id: 'fitPhone',
      label: fit.fitted ? PHONE_FIT.back : PHONE_FIT.fit,
      name: PHONE_FIT.fit,
      group: 'other',
    },
  ];
}
