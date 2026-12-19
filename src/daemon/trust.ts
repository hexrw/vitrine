// Claude Code's folder trust dialog on a new session: `vitrine session new` and the web server's
// POST /api/hosted-sessions watch the screen until Claude is up, and answer the dialog with Yes
// only when asked to. Nothing else on the screen is ever answered: the dialog is recognised by
// its own words and options (readTrustDialog), and only before Claude has a status of its own
// (it writes none while the dialog shows).
//
// Claude Code 2.1 lists "No, exit" first and chooses it; older versions listed "1. Yes, proceed"
// first. So the answer moves the pointer with the arrow keys one step at a time, reads the screen
// again after each, and presses Enter only once a fresh read shows the pointer on the Yes option.
// When that cannot be seen, nothing more is pressed and the dialog waits for the owner.
//
// Something else may wait before Claude is up: a login shell the terminal started through, which
// asks a question of its own (the daemon reports it as the `shell` dialog). With an answer to
// give, the watch does not give up while the screen shows such a thing: once the owner has
// answered it and Claude comes up, the trust dialog is handled as usual. That is read from the
// screen (text, but not Claude Code's UI), so it holds with a daemon that does not report it.
import type { Db } from '../core/db.ts';
import {
  conversationText,
  getHosted,
  liveRecordOf,
  readTrustDialog,
  showsBeforeClaude,
  statusOf,
  type TrustDialog,
} from '../core/hosted.ts';
import { readLive } from '../core/sessions.ts';
import { call } from './client.ts';

/** How long a new session's screen is watched for the folder trust dialog. */
export const TRUST_WATCH_MS = 15_000;
/** With an answer to give, how long at most it waits on what shows before Claude is up. */
export const TRUST_WAIT_MAX_MS = 24 * 60 * 60_000;
/** Claude reported a status this long ago and shows no dialog: it is past them. */
const TRUST_GRACE_MS = 1000;
/** Between a key and the read that checks what it did. */
const KEY_SETTLE_MS = 150;
/** How long a key's redraw is waited for before the screen is looked at again anyway. */
const REDRAW_MS = 2000;
/** Between looks while something waits on the owner before Claude is up. */
const WAITING_POLL_MS = 1000;

const UP = '\x1b[A';
const DOWN = '\x1b[B';

/**
 * The one key to press next on the trust dialog as a read shows it: Enter only when the pointer
 * is on the Yes option, else one arrow toward it. Read again after each arrow.
 */
export function trustKey(dialog: TrustDialog): string {
  if (dialog.chosen === dialog.yes) return '\r';
  return dialog.yes > dialog.chosen ? DOWN : UP;
}

/**
 * How the watch ended: the dialog was answered (`trusted`), it shows and was left for the owner
 * (`asks`), Claude came up without it (`up`), the session stopped running (`ended`), nothing
 * was seen in time (`timeout`), or, with no answer to give, the login shell waits on the owner
 * before Claude is up (`shell`).
 */
export type TrustOutcome = 'trusted' | 'asks' | 'up' | 'ended' | 'timeout' | 'shell';

export interface TrustWatchOptions {
  socket?: string;
  timeoutMs?: number;
  /** Called once when the daemon reports the login shell waiting on the owner, with its last line. */
  onShell?: (line: string | null) => void;
}

/**
 * Watches a new session until Claude is up or shows its folder trust dialog; with `answer`,
 * chooses its Yes option and presses Enter once a read shows Yes chosen. Daemon errors are thrown
 * as they come.
 */
export async function watchTrust(
  db: Db,
  id: string,
  answer: boolean,
  { socket, timeoutMs = TRUST_WATCH_MS, onShell }: TrustWatchOptions = {},
): Promise<TrustOutcome> {
  const opts = socket ? { socket } : {};
  const began = Date.now();
  let end = began + timeoutMs;
  let upSince: number | null = null;
  /** Arrow keys pressed so far: at most one per option, then the owner answers. */
  let moves = 0;
  let toldShell = false;
  let askedAt = 0;
  while (Date.now() < end) {
    const row = getHosted(db, id);
    if (row?.state !== 'running') return 'ended';
    const screen = (await call('read', { id }, opts)).text;
    const status = statusOf(liveRecordOf(row, readLive()));
    const dialog = status === null ? readTrustDialog(screen) : null;
    if (dialog) {
      if (!answer) return 'asks';
      const key = trustKey(dialog);
      if (key === '\r') {
        await call('send', { id, data: key }, opts);
        return 'trusted';
      }
      if (moves >= dialog.options.length) return 'asks';
      moves++;
      await call('send', { id, data: key }, opts);
      // The next look is at the screen the key made: wait for it to change (a while at most).
      const before = screen;
      const redrawn = Math.min(end, Date.now() + REDRAW_MS);
      do {
        await Bun.sleep(KEY_SETTLE_MS);
      } while (Date.now() < redrawn && (await call('read', { id }, opts)).text === before);
      continue;
    }
    if (status !== null) {
      upSince ??= Date.now();
      // Claude's input box on the screen: it is past its start-up dialogs.
      if (conversationText(screen) !== screen || Date.now() - upSince >= TRUST_GRACE_MS) {
        return 'up';
      }
      await Bun.sleep(200);
      continue;
    }
    // Something other than Claude shows: it may wait on the owner. Whether the daemon says the
    // shell waits is asked at most once a second.
    if (showsBeforeClaude(screen)) {
      if (!toldShell && Date.now() - askedAt >= WAITING_POLL_MS) {
        askedAt = Date.now();
        const view = await call('get', { id }, opts);
        if (view.dialog === 'shell') {
          toldShell = true;
          onShell?.(view.dialogText ?? null);
          if (!answer) return 'shell';
        }
      }
      if (answer) end = Math.max(end, Math.min(Date.now() + timeoutMs, began + TRUST_WAIT_MAX_MS));
      await Bun.sleep(Date.now() - began > timeoutMs ? WAITING_POLL_MS : 200);
      continue;
    }
    await Bun.sleep(200);
  }
  return 'timeout';
}
