// The page's event streams (the live updates and a chat's live state) on the browser's
// EventSource, kept open by the rule in lib/event-stream.ts. The one place a page opens a stream
// that stays open: the tabs of a browser share theirs (lib/shared-streams.ts), through Web Locks
// and a BroadcastChannel, so that any number of tabs holds a few of the browser's six connections.
import { HEARTBEAT, untilNextBeat } from '@shared/heartbeat';
import { askWho, isPairedDevice } from '@/features/remote/caller';
import { KeptStream } from '@/lib/event-stream';
import {
  type Connect,
  type SharedStream,
  SharedStreams,
  type StreamLock,
  type TabMessage,
} from '@/lib/shared-streams';

const WHO_MS = 5000;
/**
 * The name of the channel and the lock. Its number goes up with a change of what tabs say to each
 * other, or a new event name on a stream: a tab still on an older build then leads its own kind.
 */
const TABS = 'vitrine-streams-4';

interface StreamEvent {
  readonly data: string;
}

interface StreamHandlers {
  onEvent(event: StreamEvent): void;
  /** Other events of the same stream, by name. */
  also?: Readonly<Record<string, (event: StreamEvent) => void>>;
  onOpen?(again: boolean): void;
  onLost?(): void;
}

/** Who the server says this page is; null when it does not say so soon (a dead network). */
const whoSoon = (): ReturnType<typeof askWho> =>
  Promise.race([
    askWho(),
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), WHO_MS)),
  ]);

/** Runs `then` after `ms`; the returned function calls it off. */
export const after = (ms: number, then: () => void): (() => void) => {
  const timer = window.setTimeout(then, ms);
  return () => window.clearTimeout(timer);
};

const lock: StreamLock = {
  take(how, took, lost) {
    const waiting = new AbortController();
    let over = false;
    let had = false;
    let letGo = () => {};
    const held = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    // `steal` takes no signal: it is granted at once.
    navigator.locks
      .request(TABS, how === 'steal' ? { steal: true } : { signal: waiting.signal }, () => {
        if (over) return;
        had = true;
        took();
        return held;
      })
      .catch(() => {
        if (!over) lost(had);
      });
    return () => {
      over = true;
      waiting.abort();
      letGo();
    };
  },
};

let shared: SharedStreams | null = null;

/**
 * This tab's part in the browser's streams, made with the first one. A paired device's page shares
 * with none: it lets its streams go as soon as it is hidden, and a hidden page there is frozen. Nor
 * does a page without Web Locks or BroadcastChannel (an old browser, plain HTTP on another host).
 */
function tabStreams(): SharedStreams {
  if (shared) return shared;
  const shares = !isPairedDevice() && 'locks' in navigator && 'BroadcastChannel' in window;
  const channel = shares ? new BroadcastChannel(TABS) : null;
  const streams = new SharedStreams({
    tab: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    lock: shares ? lock : null,
    channel: channel && { post: (message) => channel.postMessage(message) },
    visible: !document.hidden,
    now: () => Date.now(),
    after,
  });
  shared = streams;
  channel?.addEventListener('message', (event: MessageEvent<TabMessage>) =>
    streams.hear(event.data),
  );
  document.addEventListener('visibilitychange', () => streams.sight(!document.hidden));
  window.addEventListener('pagehide', () => streams.leave());
  window.addEventListener('pageshow', () => streams.comeBack());
  return streams;
}

/**
 * Listens to the stream at `path`, not open yet: open() and close() are the caller's. `connect`
 * makes its connection, should this tab be the one to hold it.
 */
export const listenTo = (
  path: string,
  connect: Connect,
  listener: Parameters<SharedStreams['stream']>[2],
): SharedStream => tabStreams().stream(path, connect, listener);

/** A connection to the server's events at `path`, by their `names`. */
const connectEvents =
  (path: string, names: readonly string[]): Connect =>
  (hears) =>
    new KeptStream({
      connect: (opened, failed, beat) => {
        const source = new EventSource(path);
        for (const name of names) {
          source.addEventListener(name, (event) => hears.event(name, String(event.data)));
        }
        source.addEventListener(HEARTBEAT, (event) => {
          const ms = untilNextBeat(event.data);
          if (ms !== null) beat(ms);
        });
        source.onopen = opened;
        source.onerror = failed;
        return source;
      },
      // At the Mac the way is this machine's own: a quiet server is a busy one, not a lost line.
      watched: isPairedDevice,
      // Only a paired device can stop being let in (revoked, expired): the gate answers it 401.
      letIn: async () => !isPairedDevice() || (await whoSoon())?.caller !== 'unpaired',
      onOpen: () => hears.opened(),
      onLost: () => hears.lost(),
      // Loaded again, the page draws the pairing screen (main.tsx).
      onRefused: () => window.location.reload(),
      after,
    });

/** A stream of `name` events at `path`, not open yet: open() and close() are the caller's. */
export function eventStream(path: string, name: string, handlers: StreamHandlers): SharedStream {
  const also: NonNullable<StreamHandlers['also']> = handlers.also ?? {};
  return listenTo(path, connectEvents(path, [name, ...Object.keys(also)]), {
    onEvent: (named, data) => {
      if (named === name) handlers.onEvent({ data });
      else also[named]?.({ data });
    },
    onOpen: handlers.onOpen,
    onLost: handlers.onLost,
  });
}
