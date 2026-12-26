// The one place a page lets go of its streams while hidden and takes them back when it shows
// (docs/web.md, "Back after the page was hidden"; the rule in lib/reconnect.ts). Every stream the
// page holds open registers here: the live updates (api/live.ts, which also asks again for what was
// missed), a chat's live state (api/chat.ts) and a terminal's WebSocket (features/terminal/
// terminal-view.tsx). A remote client's page closes them all as it is hidden; a desk's closes the
// first two after a while, and keeps its terminals. An event stream let go here stays connected for
// as long as another tab of the browser listens to it (api/event-stream.ts).
import { isPairedDevice } from '@/features/remote/caller';
import { type HeldStream, StreamKeeper } from '@/lib/reconnect';
import { after } from './event-stream';

const keeper = new StreamKeeper({ remote: isPairedDevice, now: () => Date.now(), after });
let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  // A tab opened in the background is hidden from the start, and no event says so.
  if (document.hidden) keeper.sight('hidden');
  document.addEventListener('visibilitychange', () =>
    keeper.sight(document.visibilityState === 'hidden' ? 'hidden' : 'shown'),
  );
  window.addEventListener('pagehide', () => keeper.sight('hidden'));
  // Said by a page loaded in a background tab too, which is not in sight yet.
  window.addEventListener('pageshow', () => {
    if (!document.hidden) keeper.sight('shown');
  });
  window.addEventListener('online', () => keeper.sight('online'));
}

/** Holds a stream to the rule until the returned function lets it go. */
export function holdStream(stream: HeldStream): () => void {
  listen();
  return keeper.hold(stream);
}
