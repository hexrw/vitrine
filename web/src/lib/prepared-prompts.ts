// A session's prepared prompts (docs/chat.md, "Prepared and saved prompts"): prompts written in the
// chat's box and set aside to send later, one at a time, in any order. Nothing here sends: the box
// sends one only when the owner asks (Send now), through its own send. Kept with the session's
// draft (lib/chat-draft.ts, lib/draft-sync.ts), so they share its lifetime and limits. Not the answers
// that go with the next prompt (lib/next-prompt.ts). Plain data.
import { type DraftFile, PREPARED_CHARS, PREPARED_MAX, type PreparedPrompt } from './chat-draft';
import { PREPARED } from './glossary-chat';
import type { MenuEntry } from './row-menu';

export { PREPARED_CHARS, PREPARED_MAX, type PreparedPrompt } from './chat-draft';

/** More than this many fold into a count. */
export const PREPARED_SHOWN = 3;

/** What the box holds: its text and the files kept by the server (none still being added). */
export interface BoxContent {
  text: string;
  files: readonly DraftFile[];
}

/** Why what the box holds cannot be set aside now. */
/** `store`: this browser could not keep the list (its storage full or closed to the page). */
export type AsideRefusal = 'empty' | 'adding' | 'full' | 'long' | 'store';

const isEmpty = (box: BoxContent) => box.text.trim() === '' && box.files.length === 0;

/** Why the box's content cannot be set aside (`adding`: a file is still being sent), or null. */
export function asideRefusal(
  list: readonly PreparedPrompt[],
  box: BoxContent,
  adding = false,
): AsideRefusal | null {
  if (isEmpty(box)) return 'empty';
  if (adding) return 'adding';
  if (box.text.length > PREPARED_CHARS) return 'long';
  if (list.length >= PREPARED_MAX) return 'full';
  return null;
}

const itemOf = (box: BoxContent, id: string, now: number): PreparedPrompt => ({
  id,
  text: box.text,
  files: box.files.map(({ path, name, original, bytes }) => ({ path, name, original, bytes })),
  at: now,
});

/**
 * The list with the box's content set aside at its end; refused (the list as it was) with why.
 * `keep` writes the new list where this browser keeps it and says whether it was kept: a list the
 * browser cannot keep is refused, so a reload never loses a prompt the page showed as set aside.
 */
export function setAside(
  list: readonly PreparedPrompt[],
  box: BoxContent,
  id: string,
  now: number,
  adding = false,
  keep: (next: readonly PreparedPrompt[]) => boolean = () => true,
): { list: PreparedPrompt[]; refused: AsideRefusal | null } {
  const refused = asideRefusal(list, box, adding);
  if (refused) return { list: [...list], refused };
  const next = [...list, itemOf(box, id, now)];
  if (!keep(next)) return { list: [...list], refused: 'store' };
  return { list: next, refused: null };
}

/** The list once one is sent (Send now, once the send says it went): it leaves the list. */
export const takeOut = (list: readonly PreparedPrompt[], id: string): PreparedPrompt[] =>
  list.filter((p) => p.id !== id);

/**
 * Edit: the prepared prompt goes back into the box, and what the box held (if anything) is set
 * aside in its place, never lost. Refused when the box's text is too long to set aside (the box
 * keeps it, the list stays). `box` in the answer is what the box should now hold.
 */
export function swapIntoBox(
  list: readonly PreparedPrompt[],
  id: string,
  box: BoxContent,
  newId: string,
  now: number,
  adding = false,
): { list: PreparedPrompt[]; box: PreparedPrompt | null; refused: AsideRefusal | null } {
  const index = list.findIndex((p) => p.id === id);
  const item = list[index];
  if (!item) return { list: [...list], box: null, refused: null };
  if (isEmpty(box)) return { list: takeOut(list, id), box: item, refused: null };
  if (adding) return { list: [...list], box: null, refused: 'adding' };
  if (box.text.length > PREPARED_CHARS) return { list: [...list], box: null, refused: 'long' };
  const next = [...list];
  next[index] = itemOf(box, newId, now);
  return { list: next, box: item, refused: null };
}

/** The list with one moved up (-1) or down (1); at an end it stays. */
export function move(list: readonly PreparedPrompt[], id: string, by: -1 | 1): PreparedPrompt[] {
  const from = list.findIndex((p) => p.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item) next.splice(to, 0, item);
  return next;
}

/** What Delete took out, for Undo. */
export interface Removed {
  item: PreparedPrompt;
  index: number;
}

/** The list without one, and what was taken out (for Undo). */
export function remove(
  list: readonly PreparedPrompt[],
  id: string,
): { list: PreparedPrompt[]; removed: Removed | null } {
  const index = list.findIndex((p) => p.id === id);
  const item = list[index];
  if (!item) return { list: [...list], removed: null };
  return { list: takeOut(list, id), removed: { item, index } };
}

/**
 * Undo: what Delete took out goes back where it was. Never twice, and not past the limit (then the
 * list is as it is and `back` is false).
 */
export function putBack(
  list: readonly PreparedPrompt[],
  removed: Removed,
): { list: PreparedPrompt[]; back: boolean } {
  if (list.some((p) => p.id === removed.item.id)) return { list: [...list], back: false };
  if (list.length >= PREPARED_MAX) return { list: [...list], back: false };
  const next = [...list];
  next.splice(Math.min(removed.index, next.length), 0, removed.item);
  return { list: next, back: true };
}

/** A prepared prompt's first line, for its row: white space folded, cut at `max` characters. */
export function firstLine(item: Pick<PreparedPrompt, 'text' | 'files'>, max = 80): string {
  const line = item.text.split('\n').find((l) => l.trim() !== '') ?? '';
  const flat = line.replace(/\s+/g, ' ').trim();
  if (flat === '') return item.files[0]?.original ?? '';
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Whether the list shows folded into a count (more than PREPARED_SHOWN), until opened. */
export const folds = (count: number): boolean => count > PREPARED_SHOWN;

// ------------------------------------------------------------------- the menu

export type PreparedAction = 'sendNow' | 'edit' | 'save' | 'moveUp' | 'moveDown' | 'delete';

/**
 * A prepared prompt's menu (its "more" button, a right-click, a long press; its small buttons run
 * the same): Send now refused, with the box's own words, whenever the box would refuse to send;
 * Save only where saved prompts are on.
 */
export function preparedMenu(
  at: { index: number; count: number },
  ctx: { sendRefusal: string | null; saved: boolean },
): MenuEntry<PreparedAction>[] {
  const entry = (
    id: PreparedAction,
    group: MenuEntry['group'],
    extra: Partial<MenuEntry<PreparedAction>> = {},
  ): MenuEntry<PreparedAction> => ({ id, label: PREPARED[id], group, ...extra });
  return [
    entry('sendNow', 'state', { disabled: ctx.sendRefusal }),
    entry('edit', 'open', { note: PREPARED.editNote }),
    ...(ctx.saved ? [entry('save', 'other')] : []),
    entry('moveUp', 'organise', { disabled: at.index <= 0 ? PREPARED.first : null }),
    entry('moveDown', 'organise', {
      disabled: at.index >= at.count - 1 ? PREPARED.last : null,
    }),
    entry('delete', 'danger'),
  ];
}
