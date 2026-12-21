// Saved prompts (docs/chat.md, "Prepared and saved prompts"): the owner's own texts, kept by the
// server, put into any session's box at the caret, never sent by themselves. A saved prompt is
// this project's or Everywhere's (src/shared/saved-prompts.ts). The picker's order and search, the
// text put in, the name a new one is offered, and a saved prompt's menu. Plain data.
import { SAVED_EVERYWHERE, SAVED_NAME_MAX } from '@shared/saved-prompts';
import type { SavedPrompt } from '@shared/types';
import { SAVED } from './glossary-chat';
import type { MenuEntry } from './row-menu';

export { SAVED_EVERYWHERE, SAVED_NAME_MAX, SAVED_TEXT_MAX } from '@shared/saved-prompts';

/** The picker's two groups: this session's project first, then Everywhere. */
export interface PickerGroups {
  project: SavedPrompt[];
  everywhere: SavedPrompt[];
}

const words = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * The saved prompts the picker shows: the session's project's first, then Everywhere's (another
 * project's never). Filtered by every word typed, in the name or the text; within a group, those
 * whose name holds every word first, then the most used, then by name.
 */
export function pickerGroups(
  prompts: readonly SavedPrompt[],
  project: string | null,
  query: string,
): PickerGroups {
  const want = words(query);
  const inName = (p: SavedPrompt) => want.every((w) => p.name.toLowerCase().includes(w));
  const holds = (p: SavedPrompt) => {
    const all = `${p.name}\n${p.text}`.toLowerCase();
    return want.every((w) => all.includes(w));
  };
  const order = (a: SavedPrompt, b: SavedPrompt) =>
    Number(inName(b)) - Number(inName(a)) || b.uses - a.uses || a.name.localeCompare(b.name);
  const shown = prompts.filter(holds);
  return {
    project: project ? shown.filter((p) => p.scope === project).sort(order) : [],
    everywhere: shown.filter((p) => p.scope === SAVED_EVERYWHERE).sort(order),
  };
}

/** The box's text with a saved prompt's put in at the caret (a selection replaced); the caret after it. */
export function insertAtCaret(
  text: string,
  insert: string,
  from: number,
  to: number = from,
): { text: string; caret: number } {
  const start = Math.max(0, Math.min(from, text.length));
  const end = Math.max(start, Math.min(to, text.length));
  return {
    text: `${text.slice(0, start)}${insert}${text.slice(end)}`,
    caret: start + insert.length,
  };
}

/** The name a new saved prompt is offered: its first line with text, cut to fit. */
export function nameFor(text: string): string {
  const line = text.split('\n').find((l) => l.trim() !== '') ?? '';
  const flat = line.replace(/\s+/g, ' ').trim();
  const max = Math.min(SAVED_NAME_MAX, 60);
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

// ------------------------------------------------------------------- the menu

export type SavedAction = 'edit' | 'moveProject' | 'moveEverywhere' | 'delete';

/**
 * A saved prompt's menu in the picker: Edit its name or text, Move to this session's project or
 * to Everywhere (the one it is in disabled; this project only when the session has one), Delete.
 */
export function savedMenu(
  prompt: Pick<SavedPrompt, 'scope'>,
  ctx: { project: string | null },
): MenuEntry<SavedAction>[] {
  const entry = (
    id: SavedAction,
    group: MenuEntry['group'],
    extra: Partial<MenuEntry<SavedAction>> = {},
  ): MenuEntry<SavedAction> => ({ id, label: SAVED[id], group, ...extra });
  return [
    entry('edit', 'open'),
    ...(ctx.project
      ? [
          entry('moveProject', 'organise', {
            disabled: prompt.scope === ctx.project ? SAVED.inProject : null,
          }),
        ]
      : []),
    entry('moveEverywhere', 'organise', {
      disabled: prompt.scope === SAVED_EVERYWHERE ? SAVED.inEverywhere : null,
    }),
    entry('delete', 'danger'),
  ];
}
