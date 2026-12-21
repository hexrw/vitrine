// What a session hears of its own open questions and action items, so that it closes them itself
// once the owner settled them anywhere, the chat included (src/cli/hook.ts calls these). Each note
// is said once and not repeated while nothing changed:
//   prompt  the owner writes to a session with open items: one line naming them and how to close
//           one, when the open list differs from the one it last named, after a compaction or a
//           /clear (forgetTold: the conversation lost it), or after OPEN_NOTE_EVERY_PROMPTS of
//           the owner's prompts with the same list; nothing in between. An item named before
//           (since the last compaction) is named by its short name alone, a new one with its text.
//           Never on a prompt that carries an answer given in Vitrine or that the master agent
//           typed, nor in a subagent (the caller)
//   stop    at the end of a turn, once: the session recorded the owner's words this turn
//           (`vitrine human`) while an older question is still open, and not twice in a row for
//           the same questions
// Both follow todoRemindAfterDays, the switch of Vitrine's reminders about open items (0: never).
// What they remember per session is in <home>/hooks/<session>/ (state.ts): open-note.json (the
// list last named, the items named with their text, the owner's prompts since), turn-at (when the
// current turn's prompt came), settle-stop-<turn> (the stop check, once a turn), settle-stop-last
// (the questions the stop check named last).
import { refOf } from '../core/card.ts';
import type { Db } from '../core/db.ts';
import { listRecords } from '../core/records.ts';
import { getSettings } from '../core/settings.ts';
import { openOf, type TodoRecord } from '../core/todo.ts';
import { claim, readState, writeState } from './state.ts';

/** The most the prompt's note and the stop check take. */
export const SETTLE_NOTE_MAX = 500;
/** The prompt's note again, with an unchanged list, at this many of the owner's prompts after. */
export const OPEN_NOTE_EVERY_PROMPTS = 20;
/** Items named in a note; the rest are counted. */
export const OPEN_SHOWN = 5;
/** The most of an item's text a note quotes. */
export const OPEN_QUOTE = 60;

/** How to close an item, after the prompt's note lists them. */
export const SETTLE_RULE =
  'Settled by this message? Record it: vitrine human "<the owner\'s words>" --asked --re REF, or ' +
  'vitrine action REF done; no longer needed: vitrine mark REF dropped --why "...".';

/** The stop check's head, before the questions it names. */
export const STOP_HEAD = "Vitrine: you recorded the owner's words this turn; still open: ";

/** The same at the end of a turn. */
export const STOP_RULE =
  'If they settled one, record it (vitrine human "<the owner\'s words>" --asked --re REF, or ' +
  'vitrine action REF done); no longer needed: vitrine mark REF dropped --why "..."; leave the ' +
  'rest open.';

const clip = (text: string, n: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
};

/**
 * `head`, the first OPEN_SHOWN items by short name and quoted text (by short name alone when in
 * `known`), "and N more: vitrine card", then `tail`, in SETTLE_NOTE_MAX: the quotes are cut
 * shorter (OPEN_QUOTE at most) until it fits.
 */
export function openList(
  head: string,
  records: readonly TodoRecord[],
  tail: string,
  known: ReadonlySet<string> = new Set(),
): string {
  const shown = records.slice(0, OPEN_SHOWN);
  const rest = records.length - shown.length;
  const more = rest > 0 ? `; and ${rest} more: vitrine card` : '';
  let text = '';
  for (let quote = OPEN_QUOTE; quote >= 12; quote -= 4) {
    const parts = shown.map((r) =>
      known.has(r.id) ? refOf(r) : `${refOf(r)} "${clip(r.text, quote)}"`,
    );
    text = `${head}${parts.join('; ')}${more}. ${tail}`;
    if (text.length <= SETTLE_NOTE_MAX) return text;
  }
  return text;
}

/** The prompt's note for these open items; those in `known` by short name alone. */
export const openNote = (records: readonly TodoRecord[], known?: ReadonlySet<string>) =>
  openList('Vitrine: open for the owner: ', records, SETTLE_RULE, known);

/** Whether the reminders about open items are on (todoRemindAfterDays above 0). */
function remindersOn(db: Db): boolean {
  return (getSettings(db).todoRemindAfterDays ?? 3) > 0;
}

/** open-note.json: the list last named, the items named with their text, prompts since. */
interface OpenNoteState {
  list: string | null;
  told: string[];
  prompts: number;
}

function openNoteState(sid: string): OpenNoteState {
  try {
    const v: unknown = JSON.parse(readState(sid, 'open-note.json') ?? '{}');
    const r = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    return {
      list: typeof r.list === 'string' ? r.list : null,
      told: Array.isArray(r.told)
        ? r.told.filter((id): id is string => typeof id === 'string')
        : [],
      prompts: typeof r.prompts === 'number' && r.prompts >= 0 ? r.prompts : 0,
    };
  } catch {
    return { list: null, told: [], prompts: 0 };
  }
}

/** Which items are open, not their order: a change to one is not a new list. */
const listOf = (records: readonly TodoRecord[]) =>
  records
    .map((r) => r.id)
    .sort()
    .join(',');

/**
 * After a compaction or a /clear (session-start, src/cli/hook.ts): the conversation no longer
 * holds what the notes said, so the next prompt names the open items again, with their texts, and
 * the stop check may name the same questions again.
 */
export function forgetTold(sid: string): void {
  writeState(sid, 'open-note.json', '{}');
  writeState(sid, 'settle-stop-last', '');
}

/** What the prompt hook adds to decide whether this prompt gets the note. */
export interface PromptFacts {
  /** The prompt carries an answer the owner gave in Vitrine (answers.ts promptAnswers). */
  carriesAnswer: boolean;
  /** Vitrine's master agent typed it, or it claims to be the master's (master-sends.ts). */
  fromMaster: boolean;
}

/**
 * On the owner's prompt: the session's open items and how to close one, when it has any and the
 * list differs from the one last named (or none was named since the last compaction), or the same
 * list waited OPEN_NOTE_EVERY_PROMPTS of the owner's prompts; null otherwise. Every prompt notes
 * when the turn started, for the stop check.
 */
export function promptSettleNote(
  db: Db,
  sid: string,
  prompt: string,
  facts: PromptFacts,
  now = Date.now(),
): string | null {
  writeState(sid, 'turn-at', String(now));
  const text = prompt.trim();
  if (!text || text.startsWith('/') || text.startsWith('<')) return null;
  if (facts.carriesAnswer || facts.fromMaster) return null;
  const open = openOf(db, sid);
  if (open.length === 0 || !remindersOn(db)) return null;
  const list = listOf(open);
  const last = openNoteState(sid);
  if (last.list === list && last.prompts + 1 < OPEN_NOTE_EVERY_PROMPTS) {
    writeState(sid, 'open-note.json', JSON.stringify({ ...last, prompts: last.prompts + 1 }));
    return null;
  }
  const known = new Set(last.told);
  const told = [...new Set([...last.told, ...open.slice(0, OPEN_SHOWN).map((r) => r.id)])];
  writeState(sid, 'open-note.json', JSON.stringify({ list, told, prompts: 0, at: now }));
  return openNote(open, known);
}

/**
 * At the end of a turn, once: the open questions older than an owner's answer or decision the
 * session recorded this turn (`vitrine human`), with how to close one; null when there are none,
 * or when the last stop check named these same questions. Not while a stop hook already made this
 * turn go on (the caller), so it never holds a turn twice.
 */
export function stopSettleNote(db: Db, sid: string): string | null {
  const open = openOf(db, sid);
  if (open.length === 0 || !remindersOn(db)) return null;
  const turnAt = Number(readState(sid, 'turn-at')) || 0;
  if (turnAt <= 0) return null;
  // The owner's words recorded this turn: the newest such record.
  const heard = listRecords(db, sid)
    .filter((r) => r.kind === 'human' && r.createdAt >= turnAt)
    .reduce((newest, r) => Math.max(newest, r.createdAt), 0);
  if (heard === 0) return null;
  const named = open.filter((r) => r.kind === 'question' && r.createdAt < heard);
  if (named.length === 0) return null;
  const set = listOf(named);
  if (readState(sid, 'settle-stop-last') === set) return null;
  if (!claim(sid, `settle-stop-${turnAt}`)) return null;
  writeState(sid, 'settle-stop-last', set);
  return openList(STOP_HEAD, named, STOP_RULE, new Set(openNoteState(sid).told));
}
