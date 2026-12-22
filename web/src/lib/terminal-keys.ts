// The keys a hosted terminal sends in place of xterm.js's own encoding.
//
// Claude Code reads keys in one of two ways. In a terminal that speaks the kitty keyboard protocol
// it turns that on and every key comes as its own escape sequence. xterm.js does not speak it (nor
// modifyOtherKeys), so here Claude Code reads the legacy bytes a terminal sends: Ctrl+S is 0x13,
// Ctrl+X Ctrl+S is 0x18 0x13. It also takes CSI u for a key at any time, which is how the keys the
// legacy bytes cannot tell apart get through: xterm.js sends Shift+Enter and Ctrl+Enter as a plain
// Enter (which submits) and Ctrl+- or Ctrl+Shift+letter as nothing. ⌘ with the arrows and Delete
// go as a Mac terminal sends them. Ctrl+Z is kept back: Claude Code would suspend itself, and a
// hosted terminal has no shell to bring it back.
import type { KeyPress } from './keys';

/** A keydown, as plain data. */
export interface TerminalKeyPress extends KeyPress {
  /** The physical key (`KeyZ`), for a letter typed on a layout without Latin letters. */
  code: string;
}

export type TerminalKeyAction =
  /** Bytes to send instead of xterm's. */
  | { send: string }
  /** Sent nowhere, for this reason (said in a note). */
  | { hold: 'suspend' };

/** The letter a Ctrl key means: the Latin letter it types, else its key's place on a US layout. */
function letterOf(press: TerminalKeyPress): string | null {
  if (/^[a-z]$/i.test(press.key)) return press.key.toLowerCase();
  const place = /^Key([A-Z])$/.exec(press.code);
  return place?.[1] ? place[1].toLowerCase() : null;
}

/** Shift, Option (Alt) and Ctrl, held with a key. */
export interface KeyMods {
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
}

/** The modifiers as a terminal counts them in a sequence: 1 plus Shift 1, Alt 2, Ctrl 4. */
function modsValue(mods: KeyMods): number {
  return 1 + (mods.shiftKey ? 1 : 0) + (mods.altKey ? 2 : 0) + (mods.ctrlKey ? 4 : 0);
}

/** CSI <code> ; <modifiers> u, the modifiers counted as the kitty keyboard protocol counts them. */
function csiU(codepoint: number, mods: KeyMods): string {
  return `\x1b[${codepoint};${modsValue(mods)}u`;
}

/** Ctrl with a Latin letter: 0x01 for a to 0x1a for z, as every terminal sends it. */
export function ctrlByte(letter: string): string {
  return String.fromCharCode(letter.toLowerCase().charCodeAt(0) - 96);
}

/** Ctrl+- and Ctrl+Shift+- (Ctrl+_): undo in Claude Code. */
export const CTRL_UNDO = '\x1f';

/** The keys with names that the desk's keyboard and the phone's key row both send. */
export type NamedKey =
  | 'Escape'
  | 'Tab'
  | 'Enter'
  | 'ArrowUp'
  | 'ArrowDown'
  | 'ArrowLeft'
  | 'ArrowRight'
  | 'Home'
  | 'End'
  | 'PageUp'
  | 'PageDown';

/** The final letter of the cursor keys' sequences. */
const CURSOR: Partial<Record<NamedKey, string>> = {
  ArrowUp: 'A',
  ArrowDown: 'B',
  ArrowRight: 'C',
  ArrowLeft: 'D',
  Home: 'H',
  End: 'F',
};

/**
 * The one table of what a named key sends: the bytes xterm.js sends for it at a desk (Esc, Tab,
 * Shift+Tab, the arrows, Home, End, Page Up and Down, alone or with modifiers), and Enter with
 * Shift or Ctrl as CSI u, which `terminalKey` sends in xterm's place. The phone's key row
 * (lib/phone-keys.ts) sends exactly these. `appCursor`: the program turned on application cursor
 * keys (DECCKM), where a plain arrow, Home or End goes as SS3 (ESC O A), as xterm.js sends it then.
 */
export function keyBytes(key: NamedKey, mods: KeyMods = {}, appCursor = false): string {
  const { shiftKey: shift, altKey: alt, ctrlKey: ctrl } = mods;
  const value = modsValue(mods);
  switch (key) {
    case 'Escape':
      return alt ? '\x1b\x1b' : '\x1b';
    case 'Tab':
      return shift ? '\x1b[Z' : '\t';
    case 'Enter':
      // Shift+Enter starts a new line, Ctrl+Enter sends what is queued now: not a plain Enter.
      if ((shift || ctrl) && !alt) return csiU(13, mods);
      return alt ? '\x1b\r' : '\r';
    case 'PageUp':
      return value > 1 ? `\x1b[5;${value}~` : '\x1b[5~';
    case 'PageDown':
      return value > 1 ? `\x1b[6;${value}~` : '\x1b[6~';
    default: {
      const final = CURSOR[key] ?? '';
      if (value > 1) return `\x1b[1;${value}${final}`;
      return appCursor ? `\x1bO${final}` : `\x1b[${final}`;
    }
  }
}

/**
 * What a key sends in a hosted terminal when that differs from xterm.js; null leaves the key to
 * xterm. The page's own keys (Ctrl+\, copy, paste, the copy keys) are taken before this is asked.
 */
export function terminalKey(press: TerminalKeyPress, mac: boolean): TerminalKeyAction | null {
  const { ctrlKey: ctrl, shiftKey: shift, altKey: alt, metaKey: meta } = press;
  if (press.isComposing) return null;
  // Shift+Enter starts a new line, Ctrl+Enter sends what is queued now: not a plain Enter.
  if (press.key === 'Enter' && (shift || ctrl) && !alt && !meta) {
    return { send: keyBytes('Enter', press) };
  }
  if (ctrl && !alt && !meta) {
    // Ctrl+- and Ctrl+Shift+- are Ctrl+_ (undo), as a terminal sends them.
    if (press.key === '-' || press.key === '_') return { send: CTRL_UNDO };
    const letter = letterOf(press);
    if (letter && shift) return { send: csiU(letter.charCodeAt(0), press) };
    if (letter === 'z') return { hold: 'suspend' };
  }
  // ⌘← and ⌘→ go to the line's start and end, ⌘⌫ deletes back to its start (Ctrl+A, E, U).
  if (mac && meta && !ctrl && !alt && !shift) {
    if (press.key === 'ArrowLeft') return { send: ctrlByte('a') };
    if (press.key === 'ArrowRight') return { send: ctrlByte('e') };
    if (press.key === 'Backspace') return { send: ctrlByte('u') };
  }
  return null;
}
