// Whether a request is the owner's, from this board's own page on this Mac: what remote access's
// switch and codes, and the marks on its Inbox notices, take. A page's Sec-Fetch-Site can be
// written by any command, so a request is also traced to its process: one made below a Claude Code
// session (a command an agent runs, a browser it started) is that session's, whatever it says.
import type { Context } from 'hono';
import type { FindSession, PeerAddress } from '../../core/vault/caller.ts';
import { callerOf, peerAddressOf } from '../gate.ts';
import { hungUp } from '../peers.ts';

/** This board's page, on this machine, not through the way in. */
export function fromOwnPage(c: Context): boolean {
  if (c.req.header('sec-fetch-site') !== 'same-origin') return false;
  return callerOf(c).kind === 'local';
}

/** The longest a request waits for that walk: each of its commands has a deadline of its own. */
export const WALK_MS = 5_000;

/** Why a request is not taken for the owner's (tracedTo); null when nothing says so. */
export type Traced = 'session' | 'gone' | null;

/**
 * Who made a request, by the process at the other end of its connection: a Claude Code session, or
 * a caller that is `gone`, which hung up before it was looked at. What such a caller asks would
 * still be done, so it is refused (CALLER_GONE): a session would else pass by not staying for the
 * answer. Null when it cannot be told (no lsof, no answer within `limitMs`, a process that left its
 * session): the owner at the Mac is never locked out by a slow or failing command.
 */
export async function tracedFrom(
  req: Request,
  peer: PeerAddress | null,
  find: FindSession,
  limitMs = WALK_MS,
): Promise<Traced> {
  // Bun knows no address either once the connection is closed.
  if (!peer) return (await hungUp(req)) ? 'gone' : null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), limitMs);
  });
  try {
    const found = await Promise.race([find(peer).catch(() => null), late]);
    if (found === 'gone') return (await hungUp(req)) ? 'gone' : null;
    return found === null ? null : 'session';
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Who made the request a route answers (tracedFrom). */
export const tracedTo = (c: Context, find: FindSession, limitMs?: number): Promise<Traced> =>
  tracedFrom(c.req.raw, peerAddressOf(c), find, limitMs);
