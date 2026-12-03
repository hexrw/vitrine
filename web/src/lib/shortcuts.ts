// Every keyboard shortcut in the app, by screen: what listens for them and what the ? overlay lists.

export type ShortcutScope = 'everywhere' | 'board' | 'session' | 'player' | 'lightbox';

export type ShortcutId =
  | 'help'
  | 'palette'
  | 'goBoard'
  | 'board.down'
  | 'board.up'
  | 'board.left'
  | 'board.right'
  | 'board.open'
  | 'board.search'
  | 'board.group'
  | 'board.hide'
  | 'session.next'
  | 'session.prev'
  | 'session.nextSection'
  | 'session.prevSection'
  | 'session.open'
  | 'session.edit'
  | 'session.back'
  | 'player.toggle'
  | 'player.back5'
  | 'player.forward5'
  | 'player.back1'
  | 'player.forward1'
  | 'player.prevFrame'
  | 'player.nextFrame'
  | 'player.slower'
  | 'player.faster'
  | 'player.chapter'
  | 'player.start'
  | 'player.end'
  | 'player.fullscreen'
  | 'player.pip'
  | 'player.leave'
  | 'lightbox.step'
  | 'lightbox.panDown'
  | 'lightbox.zoomIn'
  | 'lightbox.zoomOut'
  | 'lightbox.fit'
  | 'lightbox.actual'
  | 'lightbox.toggle'
  | 'lightbox.pointer'
  | 'lightbox.close';

export interface Shortcut {
  id: ShortcutId;
  /** Alternatives. A space separates the keys of a sequence ("g b"); a plus joins a chord ("Mod+k"). */
  keys: readonly string[];
  label: string;
  /** Listed, but handled by the browser or a component rather than the app-wide listener. */
  listed?: true;
}

export interface ShortcutGroup {
  scope: ShortcutScope;
  title: string;
  /** When the group applies, if not obvious from its title. */
  note?: string;
  shortcuts: readonly Shortcut[];
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    scope: 'everywhere',
    title: 'Everywhere',
    shortcuts: [
      { id: 'help', keys: ['?'], label: 'Show these shortcuts' },
      { id: 'palette', keys: ['Mod+k'], label: 'Go to a session or ticket', listed: true },
      { id: 'goBoard', keys: ['g b'], label: 'Go to the board' },
    ],
  },
  {
    scope: 'board',
    title: 'Board',
    shortcuts: [
      { id: 'board.down', keys: ['j', 'ArrowDown'], label: 'Next card down' },
      { id: 'board.up', keys: ['k', 'ArrowUp'], label: 'Card above' },
      { id: 'board.left', keys: ['ArrowLeft'], label: 'Card in the column to the left' },
      { id: 'board.right', keys: ['ArrowRight'], label: 'Card in the column to the right' },
      { id: 'board.open', keys: ['Enter'], label: 'Open the card', listed: true },
      { id: 'board.search', keys: ['/'], label: 'Find a session' },
      { id: 'board.group', keys: ['g t'], label: 'Group by ticket, or by session again' },
      { id: 'board.hide', keys: ['h'], label: 'Hide the session, or show it again' },
    ],
  },
  {
    scope: 'session',
    title: 'Session page',
    shortcuts: [
      { id: 'session.next', keys: ['j'], label: 'Next exhibit' },
      { id: 'session.prev', keys: ['k'], label: 'Previous exhibit' },
      { id: 'session.nextSection', keys: [']'], label: 'Next section' },
      { id: 'session.prevSection', keys: ['['], label: 'Previous section' },
      { id: 'session.open', keys: ['Enter'], label: 'Open the screenshot, or play the video' },
      { id: 'session.edit', keys: ['e'], label: 'Edit the placard' },
      { id: 'session.back', keys: ['u', 'Backspace'], label: 'Back to the board' },
    ],
  },
  {
    scope: 'player',
    title: 'Video player',
    note: 'While the player has focus. Esc hands the keys back to the page.',
    shortcuts: [
      { id: 'player.toggle', keys: ['Space', 'k', 'Enter'], label: 'Play or pause' },
      { id: 'player.back5', keys: ['j'], label: 'Back 5 seconds' },
      { id: 'player.forward5', keys: ['l'], label: 'Forward 5 seconds' },
      { id: 'player.back1', keys: ['ArrowLeft'], label: 'Back 1 second' },
      { id: 'player.forward1', keys: ['ArrowRight'], label: 'Forward 1 second' },
      { id: 'player.prevFrame', keys: [','], label: 'Previous frame (pauses)' },
      { id: 'player.nextFrame', keys: ['.'], label: 'Next frame (pauses)' },
      { id: 'player.slower', keys: ['<'], label: 'Slower' },
      { id: 'player.faster', keys: ['>'], label: 'Faster' },
      {
        id: 'player.chapter',
        keys: ['1–9'],
        label: 'Jump to that chapter; without chapters, to tenths of the way',
        listed: true,
      },
      { id: 'player.start', keys: ['0', 'Home'], label: 'Back to the start' },
      { id: 'player.end', keys: ['End'], label: 'To the end' },
      { id: 'player.fullscreen', keys: ['f'], label: 'Full screen' },
      { id: 'player.pip', keys: ['p'], label: 'Picture in picture' },
      { id: 'player.leave', keys: ['Escape'], label: 'Leave the player' },
    ],
  },
  {
    scope: 'lightbox',
    title: 'Screenshot viewer',
    shortcuts: [
      {
        id: 'lightbox.step',
        keys: ['ArrowLeft', 'ArrowRight'],
        label: 'Previous or next screenshot; pans across once zoomed in',
      },
      {
        id: 'lightbox.panDown',
        keys: ['ArrowUp', 'ArrowDown'],
        label: 'Pan up and down a long page or a zoomed picture',
      },
      { id: 'lightbox.zoomIn', keys: ['+'], label: 'Zoom in' },
      { id: 'lightbox.zoomOut', keys: ['-'], label: 'Zoom out' },
      { id: 'lightbox.fit', keys: ['0'], label: 'Fit the whole picture; arrows step again' },
      { id: 'lightbox.actual', keys: ['1'], label: 'Actual size (100%)' },
      { id: 'lightbox.toggle', keys: ['Double-click'], label: 'Fit, or 100% at that spot' },
      {
        id: 'lightbox.pointer',
        keys: ['Pinch', 'Wheel'],
        label: 'Zoom at the pointer; drag or two fingers pan',
      },
      { id: 'lightbox.close', keys: ['Escape'], label: 'Close' },
    ],
  },
];

/** The keys the app-wide listener answers on the given screens, and what each does. */
export function bindingsFor(scopes: readonly ShortcutScope[]): Map<string, ShortcutId> {
  const map = new Map<string, ShortcutId>();
  for (const group of SHORTCUT_GROUPS) {
    if (!scopes.includes(group.scope)) continue;
    for (const shortcut of group.shortcuts) {
      if (shortcut.listed) continue;
      for (const key of shortcut.keys) map.set(key, shortcut.id);
    }
  }
  return map;
}

/** What a single key does on one screen, if anything. */
export function shortcutFor(scope: ShortcutScope, key: string): ShortcutId | null {
  const group = SHORTCUT_GROUPS.find((g) => g.scope === scope);
  return group?.shortcuts.find((s) => s.keys.includes(key))?.id ?? null;
}

const LABELS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Backspace: '⌫',
  Escape: 'Esc',
};

/** A key as a keyboard prints it; Mod is ⌘ on a Mac and Ctrl elsewhere. */
export function keyLabel(key: string, mac = true): string {
  if (key === 'Mod') return mac ? '⌘' : 'Ctrl';
  return LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** Shortcuts whose description (or screen) holds every word of a query, for the palette. */
export function findShortcuts(query: string): { group: ShortcutGroup; shortcut: Shortcut }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return SHORTCUT_GROUPS.flatMap((group) =>
    group.shortcuts
      .filter((shortcut) => {
        const text = `${shortcut.label} ${group.title}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .map((shortcut) => ({ group, shortcut })),
  );
}
