// The page's event streams (the live updates and a chat's live state) on the browser's
// EventSource, kept open by the rule in lib/event-stream.ts.
import { askWho, isPairedDevice } from '@/features/remote/caller';
import { KeptStream } from '@/lib/event-stream';

interface StreamHandlers {
  onEvent(event: MessageEvent): void;
  onOpen?(again: boolean): void;
  onLost?(): void;
}

/** A stream of `name` events at `path`, not open yet: open() and close() are the caller's. */
export function eventStream(path: string, name: string, handlers: StreamHandlers): KeptStream {
  return new KeptStream({
    connect: (opened, failed) => {
      const source = new EventSource(path);
      source.addEventListener(name, handlers.onEvent);
      source.onopen = opened;
      source.onerror = failed;
      return source;
    },
    // Only a paired device can stop being let in (revoked, expired): the gate answers it 401.
    letIn: async () => !isPairedDevice() || (await askWho())?.caller !== 'unpaired',
    onOpen: handlers.onOpen,
    onLost: handlers.onLost,
    // Loaded again, the page draws the pairing screen (main.tsx).
    onRefused: () => window.location.reload(),
    after: (ms, then) => {
      const timer = window.setTimeout(then, ms);
      return () => window.clearTimeout(timer);
    },
  });
}
