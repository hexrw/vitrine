// Whether a request is the owner's, from this board's own page on this Mac: what remote access's
// switch and codes, and the marks on its Inbox notices, take. A page's Sec-Fetch-Site can be
// written by any command, so a request is also traced to its process: one made below a Claude Code
// session (a command an agent runs, a browser it started) is that session's, whatever it says.
import type { Context } from 'hono';
import type { FindSession } from '../../core/vault/caller.ts';
import { callerOf, peerAddressOf } from '../gate.ts';

/** This board's page, on this machine, not through the way in. */
export function fromOwnPage(c: Context): boolean {
  if (c.req.header('sec-fetch-site') !== 'same-origin') return false;
  return callerOf(c).kind === 'local';
}

/**
 * Whether a Claude Code session made the request, by the process at the other end of its
 * connection. False when that cannot be told (no lsof, a process that left its session).
 */
export async function madeBySession(c: Context, find: FindSession): Promise<boolean> {
  const peer = peerAddressOf(c);
  if (!peer) return false;
  try {
    return (await find(peer)) !== null;
  } catch {
    return false;
  }
}
