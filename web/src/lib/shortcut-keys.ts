// The Settings page's shortcut field: what a key pressed in it means, from the event as plain data.
// What counts as a combination is src/shared/shortcut.ts, which the server asks too.
import { readShortcut, SHORTCUT_MODIFIERS, shortcutWords } from '@shared/shortcut';

/** The part of a keyboard event that is read. */
export interface KeyPress {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

export type Recorded =
  /** The browser's own: Tab goes on to the next control. */
  | { kind: 'pass' }
  /** Escape: the combination there stays. */
  | { kind: 'keep' }
  /** Backspace: back to the default. */
  | { kind: 'clear' }
  /** Not a full combination yet: the modifiers held, as this keyboard names them. */
  | { kind: 'held'; held: string }
  | { kind: 'refused'; why: string }
  | { kind: 'full'; shortcut: string };

const MODIFIER_KEYS = [
  'Control',
  'Alt',
  'AltGraph',
  'Shift',
  'Meta',
  'OS',
  'Super',
  'Fn',
  'CapsLock',
];

/**
 * The key by its place, as Option turns what a Mac's key types into another sign. X11 finds a
 * shortcut's letter by what the key types, so there the letter counts, not the place.
 */
function keyName({ key, code }: KeyPress, mac: boolean): string {
  if (!mac && /^[a-z]$/i.test(key)) return key.toUpperCase();
  return code.replace(/^(Key|Digit|Arrow)/, '');
}

function modifiers(press: KeyPress): string[] {
  const held = {
    Ctrl: press.ctrlKey,
    Option: press.altKey,
    Shift: press.shiftKey,
    Command: press.metaKey,
  };
  return SHORTCUT_MODIFIERS.filter((name) => held[name]);
}

/** The modifiers held now; empty for none. */
export const heldKeys = (press: KeyPress, mac: boolean): string =>
  shortcutWords(modifiers(press).join('+'), mac);

export function recordKey(press: KeyPress, mac: boolean): Recorded {
  if (press.key === 'Tab') return { kind: 'pass' };
  if (press.key === 'Escape') return { kind: 'keep' };
  const held = modifiers(press);
  if (press.key === 'Backspace' && held.length === 0) return { kind: 'clear' };
  if (MODIFIER_KEYS.includes(press.key)) return { kind: 'held', held: heldKeys(press, mac) };
  const read = readShortcut([...held, keyName(press, mac)].join('+'));
  return 'refused' in read
    ? { kind: 'refused', why: read.refused }
    : { kind: 'full', shortcut: read.shortcut };
}
