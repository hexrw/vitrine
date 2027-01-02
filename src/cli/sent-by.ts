// What a command types into a hosted session, sent with who sends it, and a stop, an archive, a
// rename, a wake or a bring back with who did it (docs/sessions.md, "Sent by command";
// src/core/session-sends.ts). Nothing is refused here: the send is recorded before it is typed,
// forgotten when the daemon refuses it, and told to the owner when another session did it.
import type { Db } from '../core/db.ts';
import { getHosted, type HostedRow } from '../core/hosted.ts';
import {
  forgetSend,
  recordSend,
  type Sender,
  type Sending,
  senderOf,
  tellOwner,
} from '../core/session-sends.ts';
import { ensureSession, getSession } from '../core/store.ts';
import { DaemonError } from '../daemon/client.ts';
import type { SentFrom } from '../shared/types.ts';

/** The caller, its session in the store so that its title and page can be shown. */
function callerFor(db: Db, target: HostedRow): Sender {
  const sender = senderOf(db, target);
  if (sender.by !== 'session' || !sender.sessionId || getSession(db, sender.sessionId))
    return sender;
  const own = sender.hostedId ? getHosted(db, sender.hostedId) : null;
  ensureSession(db, sender.sessionId, { cwd: own?.cwd ?? process.cwd() });
  return senderOf(db, target);
}

/** What the owner sends by a command was written in a terminal (docs/sent-from.md). */
const FROM: SentFrom = { kind: 'terminal' };
const said = (sending: Sending): Sending =>
  sending.text === undefined && !sending.keys ? sending : { ...sending, from: FROM };

/** No answer in time, or the connection closed: the daemon may have typed it all the same. */
const maybeTyped = (error: unknown) => error instanceof DaemonError && error.status === 503;

/** Runs `send`, which types into `target` or stops it, under the caller's name. */
export async function sendAs<T>(
  db: Db,
  target: HostedRow,
  sending: Sending,
  send: () => Promise<T>,
): Promise<T> {
  const sender = callerFor(db, target);
  const id = recordSend(db, target, sender, said(sending));
  let result: T;
  try {
    result = await send();
  } catch (error) {
    if (maybeTyped(error)) tellOwner(db, target, sender, sending);
    else forgetSend(db, id);
    throw error;
  }
  // As it is now: a rename gave it another title.
  tellOwner(db, getHosted(db, target.id) ?? target, sender, sending);
  return result;
}

/**
 * Runs `act`, which renames or wakes `target`, under the caller's name, as sendAs does. What a
 * session does to itself this way is its own and not kept.
 */
export async function doneAs<T>(
  db: Db,
  target: HostedRow,
  sending: Sending & { via: 'rename' | 'wake' },
  act: () => Promise<T>,
): Promise<T> {
  return senderOf(db, target).by === 'self' ? act() : sendAs(db, target, sending, act);
}

/**
 * Runs `act`, which archives `targets` or brings them back, under the caller's name. It is done in
 * the store before anything of theirs is stopped, so a daemon that then refuses leaves it done, and
 * told.
 */
export async function archiveAs(
  db: Db,
  targets: readonly HostedRow[],
  act: () => Promise<unknown>,
  via: 'archive' | 'unarchive' = 'archive',
): Promise<void> {
  const sending: Sending = { via };
  const by = targets.map((target) => ({ target, sender: callerFor(db, target) }));
  for (const { target, sender } of by) recordSend(db, target, sender, sending);
  try {
    await act();
  } finally {
    for (const { target, sender } of by) tellOwner(db, target, sender, sending);
  }
}

/**
 * A session just started: who started it, and its first prompt when it has one. Recorded once it
 * runs, as of `at` (before it was asked to start), and not told: a session's own children are its own.
 */
export function sentFirst(db: Db, target: HostedRow, text: string | null, at: number): void {
  const sender = callerFor(db, target);
  if (!text && sender.by === 'owner') return;
  recordSend(db, target, sender, text ? said({ via: 'new', text }) : { via: 'start' }, at);
}
