// When a remote client's page lets go of its streams and takes them back (docs/web.md, "On a
// phone"). A phone's browser closes event streams and WebSockets about a second after the page is
// hidden, and what it closed does not always come back. So on a remote client the page closes them
// itself when hidden, and when it shows again reopens them at once and asks once for what it
// missed. It does the same when the network comes back (Wi-Fi to mobile data): the connections of
// the old network may hang without an error. A desk's page keeps its streams, and only ends the wait
// of one that is between two tries (lib/event-stream.ts). Pure: api/page-shown.ts runs it for every stream.

/**
 * Whether the page is in sight (`visibilitychange` and `pagehide`/`pageshow` say), or that the
 * network came back (`online`).
 */
export type PageSight = 'hidden' | 'shown' | 'online';

export interface ReconnectState {
  /** The streams were closed for the page being hidden. */
  closed: boolean;
}

/**
 * close: let go of every stream; reopen: open them again; refetch: ask once for what was missed;
 * hurry: a stream that waits to try again tries now.
 */
export type ReconnectAction = 'close' | 'reopen' | 'refetch' | 'hurry';

export const STREAMS_OPEN: ReconnectState = { closed: false };

/**
 * The next state and what to do, for the page going out of sight or coming back. Hidden closes
 * once; shown after that reopens once and refetches once (visibilitychange and pageshow may both
 * say it); the network back while the page shows opens them anew. A desk's page (`remote` false)
 * closes nothing.
 */
export function reconnectStep(
  state: ReconnectState,
  sight: PageSight,
  remote: boolean,
): { state: ReconnectState; actions: ReconnectAction[] } {
  if (!remote) return { state, actions: sight === 'hidden' ? [] : ['hurry'] };
  if (sight === 'online') {
    return { state, actions: state.closed ? [] : ['close', 'reopen', 'refetch'] };
  }
  if (sight === 'hidden') {
    return state.closed ? { state, actions: [] } : { state: { closed: true }, actions: ['close'] };
  }
  return state.closed
    ? { state: STREAMS_OPEN, actions: ['reopen', 'refetch'] }
    : { state, actions: [] };
}
