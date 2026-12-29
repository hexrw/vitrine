// What the guards that trace a request to its process share (account.ts, owner-only.ts and
// remote/own-page.ts): whether the caller is still there to be looked at, and how long what was
// found of a connection is kept.
import { type PeerAddress, traceUntold } from '../core/vault/caller.ts';

/** What a guarded request is told whose caller hung up before it was looked at. */
export const CALLER_GONE =
  'The connection closed before Vitrine could tell who asked, so nothing was done. Try again.';

/**
 * Its status. Not 403, after which a page may send a request again with a new terminal token, nor
 * 408 or a 5xx, which a browser or a page may repeat by itself: these are writes.
 */
export const CALLER_GONE_STATUS = 409;

/**
 * What a request no page made, or one that has the desktop app do something, is told when the trace
 * of its caller failed; and its status.
 */
export const NOT_TOLD = 'Vitrine could not tell who asked, so nothing was done. Try again.';
export const NOT_TOLD_STATUS = 503;

/**
 * Whether the caller closed its connection. Looked at a second time after a turn of the event loop:
 * the close may be waiting there behind the answer about it.
 */
export async function hungUp(req: Request): Promise<boolean> {
  if (req.signal.aborted) return true;
  await Bun.sleep(1);
  return req.signal.aborted;
}

/**
 * How long a connection found to be the owner's is not looked at again: the page saves a draft, or
 * reads a running ask, each second over one connection, and each look starts lsof and ps.
 *
 * It is short because Bun's server neither says when a connection closes nor names it by more than
 * its address and port: a port the owner's page let go can be taken by another process, which then
 * passes for the owner's until this is over (docs/sessions.md, "What a session is refused").
 */
export const KNOWN_MS = 10_000;
const KNOWN_MAX = 200;

/**
 * `find`, whose answer about a connection is kept for a while where `keeps` says so. Never one
 * whose trace was cut short or failed: the next write over the connection is traced.
 */
export function rememberPeers<T>(
  find: (peer: PeerAddress) => Promise<T>,
  keeps: (answer: T) => boolean,
  now: () => number = Date.now,
  untold: (peer: PeerAddress) => boolean = traceUntold,
): (peer: PeerAddress) => Promise<T> {
  const known = new Map<string, { at: number; answer: T }>();
  return async (peer) => {
    const key = `${peer.address} ${peer.port}`;
    const kept = known.get(key);
    // From when it was found, not from its last use.
    if (kept && now() - kept.at < KNOWN_MS) return kept.answer;
    const answer = await find(peer);
    known.delete(key);
    if (keeps(answer) && !untold(peer)) {
      known.set(key, { at: now(), answer });
      // The oldest is first: a Map keeps the order its keys were set in.
      const oldest = known.keys().next();
      if (known.size > KNOWN_MAX && !oldest.done) known.delete(oldest.value);
    }
    return answer;
  };
}
