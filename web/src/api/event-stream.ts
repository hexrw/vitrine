// The page's event streams (the live updates and a chat's live state) on the browser's
// EventSource, kept open by the rule in lib/event-stream.ts.
import { HEARTBEAT, untilNextBeat } from '@shared/heartbeat';
import { askWho, isPairedDevice } from '@/features/remote/caller';
import { KeptStream } from '@/lib/event-stream';

const WHO_MS = 5000;

interface StreamHandlers {
  onEvent(event: MessageEvent): void;
  /** Other events of the same stream, by name. */
  also?: Readonly<Record<string, (event: MessageEvent) => void>>;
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

/** A stream of `name` events at `path`, not open yet: open() and close() are the caller's. */
export function eventStream(path: string, name: string, handlers: StreamHandlers): KeptStream {
  return new KeptStream({
    connect: (opened, failed, beat) => {
      const source = new EventSource(path);
      source.addEventListener(name, handlers.onEvent);
      source.addEventListener(HEARTBEAT, (event) => {
        const ms = untilNextBeat(event.data);
        if (ms !== null) beat(ms);
      });
      for (const [other, heard] of Object.entries(handlers.also ?? {})) {
        source.addEventListener(other, heard);
      }
      source.onopen = opened;
      source.onerror = failed;
      return source;
    },
    // At the Mac the way is this machine's own: a quiet server is a busy one, not a lost line.
    watched: isPairedDevice,
    // Only a paired device can stop being let in (revoked, expired): the gate answers it 401.
    letIn: async () => !isPairedDevice() || (await whoSoon())?.caller !== 'unpaired',
    onOpen: handlers.onOpen,
    onLost: handlers.onLost,
    // Loaded again, the page draws the pairing screen (main.tsx).
    onRefused: () => window.location.reload(),
    after,
  });
}
