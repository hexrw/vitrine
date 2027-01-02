// A row's menu as plain data (docs/web.md, "Where an action lives"): which actions a row offers
// in its state, in which group, with which key, and why one cannot run right now. The same entries
// fill the row's context menu (right-click, the menu key, Shift+F10, a long press), its visible
// "more" button and the palette's actions for the page; each runs the function its key or button
// runs. components/row-menu.tsx draws them.

import { keyLabel } from './key-label';
import { KEYMAP, type ShortcutId, type ShortcutScope } from './keymap';

/**
 * The groups, in the order a menu shows them; the destructive ones always last: `danger`, then
 * `erase`, what deletes a session's records for good, behind a separator of its own so it is
 * never taken for the entry above it.
 */
export const MENU_GROUPS = [
  'open',
  'answer',
  'state',
  'organise',
  'copy',
  'other',
  'danger',
  'erase',
] as const;
export type MenuGroup = (typeof MENU_GROUPS)[number];

export interface MenuEntry<Id extends string = string> {
  id: Id;
  label: string;
  /**
   * The action's name in the glossary, when the label says more (a count, a title, its other
   * state): what its key and its palette entry are called too.
   */
  name?: string;
  group: MenuGroup;
  /** The key that does the same, from the key map: its first key is the hint. */
  shortcut?: ShortcutId;
  /** A key the row itself answers that the key map does not list (Enter on a link). */
  keys?: readonly string[];
  /** Why it cannot run now: the entry shows, disabled, saying so. */
  disabled?: string | null;
  /** A switch (Keep awake): ticked when on. */
  checked?: boolean;
  /** A short line under the label, when the label alone would not say what happens. */
  note?: string | null;
  /** What it does and does not do, on hover and by keyboard; a phone's sheet shows it as the note. */
  about?: string;
  /**
   * What the action is run with, when one action has several entries (Move to group: which
   * group); handed to the runner with the id.
   */
  arg?: string;
  /** Entries shown in a submenu of this one (Move to group's groups); the entry itself runs none. */
  sub?: readonly MenuEntry<Id>[];
}

/** The entries in their groups, in the groups' order; empty groups dropped. */
export function grouped<Id extends string>(entries: readonly MenuEntry<Id>[]): MenuEntry<Id>[][] {
  return MENU_GROUPS.map((group) => entries.filter((e) => e.group === group)).filter(
    (g) => g.length > 0,
  );
}

/** Finds a binding's keys in the key map, whichever screen it belongs to. */
export function bindingKeys(id: ShortcutId): readonly string[] {
  for (const scope of Object.keys(KEYMAP) as ShortcutScope[]) {
    const binding = KEYMAP[scope].find((b) => b.id === id);
    if (binding) return binding.keys;
  }
  return [];
}

/** The key an entry shows at its right, as a keyboard prints it: "E", "⌘⇧L", "G B", "↵". */
export function keyHint(entry: Pick<MenuEntry, 'shortcut' | 'keys'>, mac = true): string | null {
  const key = (entry.shortcut ? bindingKeys(entry.shortcut) : (entry.keys ?? []))[0];
  if (!key) return null;
  return key
    .split(' ')
    .map((step) =>
      step
        .split('+')
        .map((name) => (name === 'Enter' ? '↵' : keyLabel(name, mac)))
        .join(mac ? '' : '+'),
    )
    .join(' ');
}

/** What a key hint says to a screen reader, as aria-keyshortcuts writes it ("Shift+F10"). */
export function keyShortcut(entry: Pick<MenuEntry, 'shortcut' | 'keys'>, mac = true): string {
  const key = (entry.shortcut ? bindingKeys(entry.shortcut) : (entry.keys ?? []))[0] ?? '';
  return key
    .split('+')
    .map((name) => (name === 'Mod' ? (mac ? 'Meta' : 'Control') : name))
    .join('+');
}

/**
 * Where the focus goes once rows leave a list (Remove, Done, Dismiss, Mark done): the first row
 * after the last of them that stays, else the last that stays before them, else none.
 */
export function focusAfter(ids: readonly string[], gone: readonly string[]): string | null {
  const out = new Set(gone);
  const last = Math.max(...ids.map((id, i) => (out.has(id) ? i : -1)));
  if (last < 0) return null;
  const after = ids.slice(last + 1).find((id) => !out.has(id));
  if (after) return after;
  return ids.slice(0, last).findLast((id) => !out.has(id)) ?? null;
}
