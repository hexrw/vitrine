// What a session hears of its own open questions and action items, so that it closes them itself
// once the owner settled them anywhere, the chat included (src/cli/hook.ts calls these):
//   prompt  the owner writes to a session with open items: one note naming them and how to close
//           one, at most once per 10 minutes and again whenever the open list changed. Never on
//           a prompt that carries an answer given in Vitrine or that the master agent typed, nor in
//           a subagent (the caller)
//   stop    at the end of a turn, once: the session recorded the owner's words this turn
//           (`vitrine human`) while an older question is still open, or it has open items older
//           than a day it was not told about in the last day
// Both follow todoRemindAfterDays, the switch of Vitrine's reminders about open items (0: never).
// What they remember per session is in <home>/hooks/<session>/ (state.ts): open-note.json (when
// the note last went out, and the list it named), told-open.json (when each item was last named),
// turn-at (when the current turn's prompt came), settle-stop-<turn> (the stop check, once a turn).
import { refOf } from '../core/card.ts';
import type { Db } from '../core/db.ts';
import { listRecords } from '../core/records.ts';
import { getSettings } from '../core/settings.ts';
import { DAY_MS, openOf, type TodoRecord } from '../core/todo.ts';
import { claim, readState, writeState } from './state.ts';

/** The most the prompt's note and the stop check take. */
export const SETTLE_NOTE_MAX = 500;
/** The prompt's note again, with an unchanged list, after this long. */
export const OPEN_NOTE_EVERY_MS = 10 * 60_000;
/** Items named in a note; the rest are counted. */
export const OPEN_SHOWN = 5;
/** The most of an item's text a note quotes. */
export const OPEN_QUOTE = 60;
/** An open item this old, not named for as long, is named at the end of a turn. */
export const OLD_OPEN_MS = DAY_MS;

/** How to close an item, after the prompt's note lists them. */
export const SETTLE_RULE =
  'If this message answers or settles one, record it now: vitrine human "<the owner\'s words>" ' +
  '--asked --re REF, or vitrine action REF done. If one is no longer needed, close it with why: ' +
  'vitrine mark REF dropped --why "...".';

/** The same at the end of a turn. */
export const STOP_RULE =
  'If the owner answered or settled one, record it (vitrine human "<the owner\'s words>" --asked ' +
  '--re REF, or vitrine action REF done); if one no longer matters, close it with why (vitrine ' +
  'mark REF dropped --why "..."). Leave the rest open.';

const clip = (text: string, n: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
};

/**
 * `head`, the first OPEN_SHOWN items by short name and quoted text, "and N more: vitrine card",
 * then `tail`, in SETTLE_NOTE_MAX: the quotes are cut shorter (OPEN_QUOTE at most) until it fits.
 */
export function openList(head: string, records: readonly TodoRecord[], tail: string): string {
  const shown = records.slice(0, OPEN_SHOWN);
  const rest = records.length - shown.length;
  const more = rest > 0 ? `; and ${rest} more: vitrine card` : '';
  let text = '';
  for (let quote = OPEN_QUOTE; quote >= 12; quote -= 4) {
    const parts = shown.map((r) => `${refOf(r)} "${clip(r.text, quote)}"`);
    text = `${head}${parts.join('; ')}${more}. ${tail}`;
    if (text.length <= SETTLE_NOTE_MAX) return text;
  }
  return text;
}

/** The prompt's note for these open items. */
export const openNote = (records: readonly TodoRecord[]) =>
  openList('Vitrine: open for the owner: ', records, SETTLE_RULE);

/** Whether the reminders about open items are on (todoRemindAfterDays above 0). */
function remindersOn(db: Db): boolean {
  return (getSettings(db).todoRemindAfterDays ?? 3) > 0;
}

/** When each item was last named to the session, by record id. */
function toldTimes(sid: string): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(readState(sid, 'told-open.json') ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((e): e is [string, number] => typeof e[1] === 'number'),
    );
  } catch {
    return {};
  }
}

/** Notes these items as named now; items no longer open are forgotten. */
function markTold(
  sid: string,
  named: readonly TodoRecord[],
  open: readonly TodoRecord[],
  now: number,
) {
  const before = toldTimes(sid);
  const still = new Set(open.map((r) => r.id));
  const next: Record<string, number> = {};
  for (const [id, at] of Object.entries(before)) if (still.has(id)) next[id] = at;
  for (const r of named) next[r.id] = now;
  writeState(sid, 'told-open.json', JSON.stringify(next));
}

/** What the prompt hook adds to decide whether this prompt gets the note. */
export interface PromptFacts {
  /** The prompt carries an answer the owner gave in Vitrine (answers.ts promptAnswers). */
  carriesAnswer: boolean;
  /** Vitrine's master agent typed it, or it claims to be the master's (master-sends.ts). */
  fromMaster: boolean;
}

/**
 * On the owner's prompt: the session's open items and how to close one, when it has any, at most
 * once per OPEN_NOTE_EVERY_MS unless the list changed since the note last went out; null
 * otherwise. Every prompt notes when the turn started, for the stop check.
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
  // Which items are open, not their order: a change to one is not a new list.
  const list = open
    .map((r) => r.id)
    .sort()
    .join(',');
  let last: { at?: unknown; list?: unknown } = {};
  try {
    const parsed: unknown = JSON.parse(readState(sid, 'open-note.json') ?? '{}');
    if (parsed && typeof parsed === 'object') last = parsed as { at?: unknown; list?: unknown };
  } catch {
    last = {};
  }
  const at = typeof last.at === 'number' ? last.at : 0;
  if (last.list === list && now - at < OPEN_NOTE_EVERY_MS) return null;
  writeState(sid, 'open-note.json', JSON.stringify({ at: now, list }));
  markTold(sid, open.slice(0, OPEN_SHOWN), open, now);
  return openNote(open);
}

/**
 * At the end of a turn, once: the open questions older than an owner's answer or decision the
 * session recorded this turn (`vitrine human`), and the open items older than OLD_OPEN_MS it was
 * not named for as long, with how to close one; null when there are none. Not while a stop hook
 * already made this turn go on (the caller), so it never holds a turn twice.
 */
export function stopSettleNote(db: Db, sid: string, now = Date.now()): string | null {
  const open = openOf(db, sid);
  if (open.length === 0 || !remindersOn(db)) return null;
  const turnAt = Number(readState(sid, 'turn-at')) || 0;
  // The owner's words recorded this turn: the newest such record.
  const heard =
    turnAt > 0
      ? listRecords(db, sid)
          .filter((r) => r.kind === 'human' && r.createdAt >= turnAt)
          .reduce((newest, r) => Math.max(newest, r.createdAt), 0)
      : 0;
  const answered =
    heard > 0 ? open.filter((r) => r.kind === 'question' && r.createdAt < heard) : [];
  const told = toldTimes(sid);
  const old = open.filter(
    (r) =>
      now - r.createdAt >= OLD_OPEN_MS &&
      now - (told[r.id] ?? 0) >= OLD_OPEN_MS &&
      !answered.includes(r),
  );
  const named = [...answered, ...old];
  if (named.length === 0) return null;
  if (!claim(sid, `settle-stop-${turnAt}`)) return null;
  markTold(sid, named.slice(0, OPEN_SHOWN), open, now);
  const head =
    answered.length > 0
      ? 'Vitrine: you recorded what the owner said this turn, and these are still open: '
      : 'Vitrine: open for the owner for over a day: ';
  return openList(head, named, STOP_RULE);
}
