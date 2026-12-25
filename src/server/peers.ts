// What the guards that trace a request to its process share (account.ts, owner-only.ts and
// remote/own-page.ts): whether the caller is still there to be looked at.

/** What a guarded request is told whose caller hung up before it was looked at. */
export const CALLER_GONE =
  'The connection closed before Vitrine could tell who asked, so nothing was done. Try again.';

/**
 * Its status. Not 403, after which a page may send a request again with a new terminal token, nor
 * 408 or a 5xx, which a browser or a page may repeat by itself: these are writes.
 */
export const CALLER_GONE_STATUS = 409;

/**
 * Whether the caller closed its connection. Looked at a second time after a turn of the event loop:
 * the close may be waiting there behind the answer about it.
 */
export async function hungUp(req: Request): Promise<boolean> {
  if (req.signal.aborted) return true;
  await Bun.sleep(1);
  return req.signal.aborted;
}
