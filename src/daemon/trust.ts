// Claude Code's folder trust dialog on a new session: `vitrine session new` and the web server's
// POST /api/hosted-sessions watch the screen until Claude is up, and answer the dialog with Yes
// only when asked to. Nothing else on the screen is ever answered: the dialog is recognised by
// its own words (trustDialog).
import type { Db } from '../core/db.ts';
import {
  conversationText,
  getHosted,
  liveRecordOf,
  statusOf,
  trustDialog,
} from '../core/hosted.ts';
import { readLive } from '../core/sessions.ts';
import { call } from './client.ts';

/** How long a new session's screen is watched for the folder trust dialog. */
export const TRUST_WATCH_MS = 15_000;
/** Claude reported a status this long ago and shows no dialog: it is past them. */
const TRUST_GRACE_MS = 1000;

/**
 * How the watch ended: the dialog was answered (`trusted`), it shows and was left for the owner
 * (`asks`), Claude came up without it (`up`), the session stopped running (`ended`), or nothing
 * was seen in time (`timeout`).
 */
export type TrustOutcome = 'trusted' | 'asks' | 'up' | 'ended' | 'timeout';

/**
 * Watches a new session until Claude is up or shows its folder trust dialog; with `answer`,
 * presses Enter on the dialog's chosen "Yes". Daemon errors are thrown as they come.
 */
export async function watchTrust(
  db: Db,
  id: string,
  answer: boolean,
  { socket, timeoutMs = TRUST_WATCH_MS }: { socket?: string; timeoutMs?: number } = {},
): Promise<TrustOutcome> {
  const opts = socket ? { socket } : {};
  const end = Date.now() + timeoutMs;
  let upSince: number | null = null;
  while (Date.now() < end) {
    const row = getHosted(db, id);
    if (row?.state !== 'running') return 'ended';
    const screen = (await call('read', { id }, opts)).text;
    if (trustDialog(screen)) {
      if (!answer) return 'asks';
      await call('send', { id, data: '\r' }, opts);
      return 'trusted';
    }
    if (statusOf(liveRecordOf(row, readLive())) !== null) {
      upSince ??= Date.now();
      // Claude's input box on the screen: it is past its start-up dialogs.
      if (conversationText(screen) !== screen || Date.now() - upSince >= TRUST_GRACE_MS) {
        return 'up';
      }
    }
    await Bun.sleep(200);
  }
  return 'timeout';
}
