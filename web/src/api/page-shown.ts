// The one place a remote client's page lets go of its streams while hidden and takes them back
// when it shows (docs/web.md, "On a phone"; the rule in lib/reconnect.ts). Every stream the page
// holds open registers here: the live updates (api/live.ts, which also asks again for what was
// missed), a chat's live state (api/chat.ts) and a terminal's WebSocket (features/terminal/
// terminal-view.tsx). A desk's page registers the same and keeps its streams.
import { isPairedDevice } from '@/features/remote/caller';
import { type PageSight, type ReconnectState, reconnectStep, STREAMS_OPEN } from '@/lib/reconnect';

export interface HeldStream {
  /** Lets go of the connection: the page is hidden. */
  close(): void;
  /** Opens it again at once: the page shows. */
  open(): void;
  /** Asks once for what was missed while closed. */
  refetch?(): void;
  /** Tries now if it waits between two tries. */
  hurry?(): void;
}

const held = new Set<HeldStream>();
let state: ReconnectState = STREAMS_OPEN;
let listening = false;

function sight(next: PageSight): void {
  const step = reconnectStep(state, next, isPairedDevice());
  state = step.state;
  for (const action of step.actions) {
    for (const stream of [...held]) {
      if (action === 'close') stream.close();
      else if (action === 'reopen') stream.open();
      else if (action === 'refetch') stream.refetch?.();
      else stream.hurry?.();
    }
  }
}

function listen(): void {
  if (listening) return;
  listening = true;
  document.addEventListener('visibilitychange', () =>
    sight(document.visibilityState === 'hidden' ? 'hidden' : 'shown'),
  );
  window.addEventListener('pagehide', () => sight('hidden'));
  window.addEventListener('pageshow', () => sight('shown'));
  window.addEventListener('online', () => sight('online'));
}

/** Holds a stream to the rule until the returned function lets it go. */
export function holdStream(stream: HeldStream): () => void {
  listen();
  held.add(stream);
  return () => {
    held.delete(stream);
  };
}

/** Whether this page's streams are closed for its being hidden (a remote client only). */
export const streamsClosed = (): boolean => state.closed;

/** Whether this page lets go of its streams while hidden: a paired device's. */
export const holdsWhileShown = (): boolean => isPairedDevice();
