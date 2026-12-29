// The combinations that show the needs-you panel and quick capture from any program, as the settings
// `panelShortcut` and `captureShortcut` keep them and the desktop app registers it (docs/desktop.md, "The shortcut"): two to four
// modifiers, or one before F1 to F12, then one key, joined by +, always in the same order and
// spelling. The one place that says what counts: the server checks a write with it, the Settings
// page what was pressed. The app reads the same form (`shortcut` in desktop/src-tauri/src/rules.rs).

/** What the app registers while the setting is empty. */
export const PANEL_SHORTCUT = 'Ctrl+Option+Space';
export const CAPTURE_SHORTCUT = 'Ctrl+Option+N';

/** The modifiers in the order a combination names them. */
export const SHORTCUT_MODIFIERS = ['Ctrl', 'Option', 'Shift', 'Command'] as const;

/** The keys: named by their place on a US keyboard, which is how a Mac hands them out. */
export const SHORTCUT_KEYS: readonly string[] = [
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  ...'0123456789',
  ...Array.from({ length: 12 }, (_, n) => `F${n + 1}`),
  'Space',
  'Enter',
  'Up',
  'Down',
  'Left',
  'Right',
  'Home',
  'End',
  'PageUp',
  'PageDown',
];

/** Other names a person may type, on Linux first of all. */
const ALSO: Readonly<Record<string, string>> = {
  control: 'Ctrl',
  alt: 'Option',
  cmd: 'Command',
  super: 'Command',
};

const NAMES: ReadonlyMap<string, string> = new Map([
  ...[...SHORTCUT_MODIFIERS, ...SHORTCUT_KEYS].map((name) => [name.toLowerCase(), name] as const),
  ...Object.entries(ALSO),
]);

export const SHORTCUT_REFUSED = {
  key: 'the last part must be a letter, a digit, F1 to F12, Space, Enter, Up, Down, Left, Right, Home, End, PageUp or PageDown',
  modifiers: 'before the key come only Ctrl, Option (Alt), Shift and Command (Super), each once',
  few: 'hold two of Ctrl, Option, Shift and Command, since other programs use a key with only one; for F1 to F12, Ctrl, Option or Command is enough',
} as const;

/** A combination in its one spelling, or why it is none. */
export type ShortcutRead = { shortcut: string } | { refused: string };

export function readShortcut(text: string): ShortcutRead {
  const names = text.split('+').map((part) => NAMES.get(part.trim().toLowerCase()));
  const key = names.pop();
  if (!key || !SHORTCUT_KEYS.includes(key)) return { refused: SHORTCUT_REFUSED.key };
  const held = SHORTCUT_MODIFIERS.filter((modifier) => names.includes(modifier));
  // One that is unknown, a second key or the same modifier twice leaves fewer than were named.
  if (held.length !== names.length) return { refused: SHORTCUT_REFUSED.modifiers };
  // With one modifier a key is what every program uses (Command+C, Ctrl+V); the function keys are not.
  const enough = /^F\d/.test(key) ? held.some((name) => name !== 'Shift') : held.length > 1;
  if (!enough) return { refused: SHORTCUT_REFUSED.few };
  return { shortcut: [...held, key].join('+') };
}

/** Why the two cannot be set so together, or null. Empty stands for the usual one. */
export const sameShortcut = (panel: string | undefined, capture: string | undefined) =>
  (panel || PANEL_SHORTCUT) === (capture || CAPTURE_SHORTCUT)
    ? 'the needs-you panel and quick capture need two different shortcuts'
    : null;

/** A combination as this computer's keyboard has it: off a Mac, Alt and Super. */
export const shortcutWords = (shortcut: string, mac: boolean): string =>
  mac ? shortcut : shortcut.replace('Option', 'Alt').replace('Command', 'Super');
