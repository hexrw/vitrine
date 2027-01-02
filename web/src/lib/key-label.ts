// How a key is written on the page. Apart from shortcuts.ts, which holds every shortcut's words: a
// menu says its keys on every page, and the ? overlay and the palette alone say the rest.

const LABELS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Backspace: '⌫',
  Escape: 'Esc',
};

/** A key that prints differently off a Mac. */
const MAC_LABELS: Record<string, [mac: string, other: string]> = {
  Shift: ['⇧', 'Shift'],
  Alt: ['⌥', 'Alt'],
};

/** A key as a keyboard prints it; Mod is ⌘ on a Mac and Ctrl elsewhere. */
export function keyLabel(key: string, mac = true): string {
  if (key === 'Mod') return mac ? '⌘' : 'Ctrl';
  if (key === 'Control') return mac ? '⌃' : 'Ctrl';
  const both = MAC_LABELS[key];
  if (both) return mac ? both[0] : both[1];
  return LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}
