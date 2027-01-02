// Where the owner wrote from, as it is kept (docs/sent-from.md): with each of their prompts, as
// the last place of each session and the last of all. The rows are those of src/core/session-sends.ts
// (`session_sends`), which the chat and the prompt hook already find a prompt's sender by: one of
// the owner's own holds the place beside the hash of its words, never the words.
//
//   what Vitrine types for the owner   the chat's prompts, a session's first one, an answer: the
//                                      server writes the row before it types (sendAsOwner)
//   what is typed in a terminal        the view it was typed in says when Enter was pressed
//                                      (noteTyped); which words that was, the prompt hook hears
//                                      (heardFrom), and a claude outside Vitrine is "a terminal"
//   a word that types nothing          an answer for later, Mark done (noteWord); a message to the
//                                      Master or the helper (noteElsewhere)
//
// Who asks is the server's to decide (src/server/sent-from.ts). What nothing says is null, and is
// shown as nothing: a place is never guessed.
import { and, desc, eq, gte, isNotNull, notInArray, or, type SQL } from 'drizzle-orm';
import { withoutPasteMarks } from '../shared/chat.ts';
import { readSent } from '../shared/sent-from.ts';
import type { SentFrom, SentLast, SessionSendVia } from '../shared/types.ts';
import { type Db, newId } from './db.ts';
import type { HostedRow } from './hosted.ts';
import * as t from './schema.ts';
import {
  forgetSend,
  OWNER,
  OWNER_WINDOW_MS,
  promptHash,
  recordSend,
  sentTo,
} from './session-sends.ts';

type Target = Pick<HostedRow, 'id' | 'claudeSessionId' | 'title'>;
type Row = typeof t.sessionSends.$inferSelect;

/** What the owner typed in a terminal, and a word of theirs that went to no session: no command's. */
const TYPED = 'typed';
const ELSEWHERE = 'elsewhere';

/** The daemon may have typed it all the same: no answer in time, or the connection closed. */
const maybeTyped = (error: unknown): boolean =>
  (error as { status?: unknown } | null)?.status === 503;

/** Runs `send`, which types the owner's words into `target`, with where they wrote them. */
export async function sendAsOwner<T>(
  db: Db,
  target: Target,
  sending: { via: SessionSendVia; text: string; from: SentFrom | null },
  send: () => Promise<T>,
): Promise<T> {
  const id = recordSend(db, target, OWNER, sending);
  try {
    return await send();
  } catch (error) {
    if (!maybeTyped(error)) forgetSend(db, id);
    throw error;
  }
}

/** One row that is written over: the last word of its kind, not a list of them. */
function keepLast(
  db: Db,
  row: Pick<Row, 'id' | 'via' | 'hostedId' | 'sessionId' | 'sentFrom'>,
  now: number,
) {
  const values = { ...row, sender: 'owner', createdAt: now };
  const { id: _id, ...set } = values;
  db.insert(t.sessionSends)
    .values(values)
    .onConflictDoUpdate({ target: t.sessionSends.id, set })
    .run();
}

/** The owner's word on a session that types nothing into it: an answer for its next prompt, Mark done. */
export function noteWord(db: Db, sessionId: string, from: SentFrom | null, now = Date.now()): void {
  if (!from) return;
  const sentFrom = JSON.stringify(from);
  keepLast(db, { id: `word-${sessionId}`, via: 'answer', hostedId: '', sessionId, sentFrom }, now);
}

/** A message of the owner's to no session: to the Master, or to the helper. */
export function noteElsewhere(db: Db, from: SentFrom | null, now = Date.now()): void {
  if (!from) return;
  const sentFrom = JSON.stringify(from);
  keepLast(db, { id: ELSEWHERE, via: ELSEWHERE, hostedId: '', sessionId: null, sentFrom }, now);
}

// ------------------------------------------------------------- typed in a terminal

/** Whether the bytes of a terminal press Enter; one inside a paste does not. */
export function pressesEnter(bytes: Uint8Array): boolean {
  // `CSI 13 u` is Enter of a terminal that names its keys.
  if (!bytes.includes(13) && !bytes.includes(117)) return false;
  const typed = Buffer.from(bytes)
    .toString('latin1')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: what a terminal sends around a paste
    .replace(/\u001b\[200~[\s\S]*?(\u001b\[201~|$)/g, '');
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Enter as a terminal sends it
  return /\r|\u001b\[13u/.test(typed);
}

/** Enter was pressed in a view of this session's terminal: whose view, until the hook hears the words. */
export function noteTyped(db: Db, hostedId: string, from: SentFrom | null, now = Date.now()): void {
  const sentFrom = from && JSON.stringify(from);
  keepLast(db, { id: `typed-${hostedId}`, via: TYPED, hostedId, sessionId: null, sentFrom }, now);
}

// -------------------------------------------------------------- heard by the prompt hook

/** Words that never reached the hook as they were typed (a picture named by its number) come this soon. */
const NEAR_MS = 20_000;
/** A prompt's line in the transcript may be a little older than its hook. */
const BEFORE_HOOK_MS = 5_000;
/** The sends looked at for one prompt, newest first. */
const LOOKED_AT = 50;

export interface HeardPrompt {
  sessionId: string;
  /** Its hosted record, when this very session runs in a terminal of Vitrine's. */
  hostedId: string | null;
  text: string;
  /**
   * Whether the words can be the owner's own typing: not the Master's, another session's, a
   * wake-up's, a routine's or Vitrine's own, which are told by their marks.
   */
  typed: boolean;
  /** A person's terminal outside Vitrine: what comes by no send was typed there. */
  terminal: () => Promise<boolean>;
}

const heard = (row: Row): boolean => {
  try {
    return JSON.parse(row.sentFrom ?? '{}').heard === true;
  } catch {
    return false;
  }
};

/** The place as the row holds it, and that the session has heard these words: a send is one prompt. */
const asHeard = (row: Row) => JSON.stringify({ ...readSent(row.sentFrom), heard: true });

/**
 * Where the prompt a session just got was written, or null: it is not the owner's, or nothing says.
 * What was sent by the page or a command is known by its words; what was typed in a terminal of
 * Vitrine's, by the view that pressed Enter last, and it is kept with its words from here on.
 */
export async function heardFrom(
  db: Db,
  prompt: HeardPrompt,
  now = Date.now(),
): Promise<SentFrom | null> {
  const { sessionId, hostedId } = prompt;
  const text = withoutPasteMarks(prompt.text);
  const textHash = promptHash(text);
  const mine = eq(t.sessionSends.sessionId, sessionId);
  const sends = db
    .select()
    .from(t.sessionSends)
    .where(
      and(
        hostedId ? or(mine, eq(t.sessionSends.hostedId, hostedId)) : mine,
        gte(t.sessionSends.createdAt, now - OWNER_WINDOW_MS),
      ),
    )
    .orderBy(desc(t.sessionSends.createdAt), desc(t.sessionSends.id))
    .limit(LOOKED_AT)
    .all();
  const keep = (row: Row) => {
    const sentFrom = asHeard(row);
    db.update(t.sessionSends)
      .set({ textHash, sentFrom, sessionId })
      .where(eq(t.sessionSends.id, row.id))
      .run();
    return row.sender === 'owner' ? readSent(sentFrom) : null;
  };
  const same = sends.filter((s) => s.textHash === textHash && !heard(s)).at(-1);
  if (same) return keep(same);
  if (!prompt.typed) return null;

  // Keys a command pressed are an Enter too: another session's are not the owner's typing.
  const typed = sends.find((s) => (s.via === TYPED && s.textHash === null) || s.via === 'keys');
  const near = sends.find(
    (s) =>
      s.sender === 'owner' &&
      s.textHash !== null &&
      s.via !== TYPED &&
      !heard(s) &&
      now - s.createdAt < NEAR_MS,
  );
  if (near && near.createdAt > (typed?.createdAt ?? 0)) return keep(near);
  let from = typed?.sender === 'owner' ? readSent(typed.sentFrom) : null;
  let at = typed?.createdAt ?? now;
  if (!typed && !hostedId && (await prompt.terminal())) {
    from = { kind: 'terminal' };
    at = now - BEFORE_HOOK_MS;
  }
  if (!from) return null;
  db.insert(t.sessionSends)
    .values({
      id: newId(),
      hostedId: hostedId ?? '',
      sessionId,
      via: TYPED,
      sender: 'owner',
      textHash,
      createdAt: at,
      sentFrom: JSON.stringify({ ...from, heard: true }),
    })
    .run();
  return from;
}

// ------------------------------------------------------------------------ the last

/** Not keys, nor an Enter that no prompt was heard of: a dialog's answer, a menu's. */
const message = or(
  notInArray(t.sessionSends.via, [TYPED, 'keys']),
  isNotNull(t.sessionSends.textHash),
);

function last(db: Db, where?: SQL): SentLast | null {
  const rows = db
    .select({ from: t.sessionSends.sentFrom, at: t.sessionSends.createdAt })
    .from(t.sessionSends)
    .where(
      and(eq(t.sessionSends.sender, 'owner'), isNotNull(t.sessionSends.sentFrom), message, where),
    )
    .orderBy(desc(t.sessionSends.createdAt), desc(t.sessionSends.id))
    .limit(LOOKED_AT)
    .all();
  for (const row of rows) {
    const from = readSent(row.from);
    if (from) return { ...from, at: row.at };
  }
  return null;
}

/** The owner's last message to a session; null when nothing says where it came from. */
export const lastTo = (db: Db, sessionId: string): SentLast | null =>
  last(db, sentTo(db, sessionId));

/** Their last message anywhere: to any session, the Master or the helper. */
export const lastAnywhere = (db: Db): SentLast | null => last(db);
