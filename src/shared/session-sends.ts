// The keys of `vitrine session keys` as Vitrine keeps and shows them (src/core/session-sends.ts,
// the web's lib/session-sends.ts): the names of keys, and for a character typed only that there was
// one. Plain data in and out, for the server's notice and the page's line alike.

/** What stands for a typed character: which one it was is kept nowhere. */
export const TYPED = '';

/** How many keys a line names before it counts the rest. */
export const KEYS_NAMED = 8;

const NAMES: Record<string, string> = {
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  'shift-tab': 'Shift+Tab',
  btab: 'Shift+Tab',
  esc: 'Escape',
  escape: 'Escape',
  space: 'Space',
  backspace: 'Backspace',
  bs: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  up: 'Up',
  down: 'Down',
  right: 'Right',
  left: 'Left',
  home: 'Home',
  end: 'End',
  pageup: 'Page Up',
  pagedown: 'Page Down',
};

/** A key as the command takes it (esc, ctrl-c, alt-x, y), by its name; TYPED for a character. */
export function keyName(given: string): string {
  const named = NAMES[given.toLowerCase()];
  if (named !== undefined) return named;
  const ctrl = /^(?:ctrl-|c-|\^)(.)$/i.exec(given)?.[1];
  if (ctrl) return `Ctrl+${ctrl.toUpperCase()}`;
  const alt = /^(?:alt-|m-)(.+)$/i.exec(given)?.[1];
  if (alt) return `Alt+${keyName(alt) || alt.toUpperCase()}`;
  return TYPED;
}

/** "Down, Enter", "2 typed characters, Enter": characters in a row are counted, never named. */
export function keysWords(keys: readonly string[]): string {
  const parts: string[] = [];
  let typed = 0;
  const flush = () => {
    if (typed > 0) parts.push(typed === 1 ? 'a typed character' : `${typed} typed characters`);
    typed = 0;
  };
  for (const key of keys) {
    if (key === TYPED) typed++;
    else {
      flush();
      parts.push(key);
    }
  }
  flush();
  const more = parts.length - KEYS_NAMED;
  return more > 0 ? `${parts.slice(0, KEYS_NAMED).join(', ')} and ${more} more` : parts.join(', ');
}
