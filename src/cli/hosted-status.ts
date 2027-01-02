// What a session Vitrine runs does now, for the commands that wait on one (`vitrine compact`,
// `vitrine session prompt` and `wait`). One in a terminal says it in Claude Code's own live file.
// One through the Agent SDK is asked of the daemon, which knows its turn, the requests it holds and
// the messages it has yet to read; whether it writes a live file is not relied on.
import type { Db } from '../core/db.ts';
import {
  getHosted,
  type HostedRow,
  hasTerminal,
  liveRecordOf,
  statusOf,
  withSdkStatus,
} from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import { hostedReplies } from '../core/replies.ts';
import { readLive } from '../core/sessions.ts';
import { transcriptEnd, turnOver } from '../core/turn-end.ts';
import { call } from '../daemon/client.ts';
import type { SessionStatus } from '../shared/types.ts';

/** busy, waiting or idle; null when it does not run, has not said yet, or no daemon answers. */
export async function statusNow(row: HostedRow): Promise<SessionStatus | null> {
  if (row.state !== 'running') return null;
  if (hasTerminal(row)) return statusOf(liveRecordOf(row, readLive()));
  try {
    const session = withSdkStatus(await call('get', { id: row.id }, { timeoutMs: 10_000 }));
    return session.state === 'running' ? session.status : null;
  } catch {
    // The daemon restarts, or the session went: its record says so at the next look.
    return null;
  }
}

/**
 * Whether its turn has ended, so that a /compact may be typed. One whose own command still runs in
 * the background (a server, a watcher) reads as working, yet its turn is over once its last reply is.
 */
export async function turnEnded(
  row: HostedRow,
  transcript: typeof locateTranscript = locateTranscript,
): Promise<boolean> {
  if (row.state !== 'running') return false;
  const rec = hasTerminal(row) ? liveRecordOf(row, readLive()) : undefined;
  if (rec?.status !== 'shell') return (await statusNow(row)) === 'idle';
  return !!row.claudeSessionId && turnOver(transcriptEnd(transcript(row.claudeSessionId, row.cwd)));
}

/**
 * A running session through the Agent SDK as `vitrine session wait` sees one; null for any other.
 * The daemon calls it busy from the moment it takes a prompt, so what it says is never the status
 * from before the last one: it counts as said right after it.
 */
export async function sdkSeen(
  db: Db,
  id: string,
): Promise<{
  state: SessionStatus | 'starting';
  changedAt: number;
  promptedAt: number | null;
} | null> {
  const row = getHosted(db, id);
  if (row?.state !== 'running' || hasTerminal(row)) return null;
  const { promptedAt } = row;
  return { state: (await statusNow(row)) ?? 'starting', changedAt: promptedAt ?? 0, promptedAt };
}

/**
 * The last reply of a session through the Agent SDK from its transcript, for when the daemon has
 * none (it restarted since); empty without one, and for a session in a terminal.
 */
export function lastSaid(db: Db, row: HostedRow): string {
  return hasTerminal(row) ? '' : (hostedReplies(db, row.id, 1).replies[0]?.text ?? '');
}
