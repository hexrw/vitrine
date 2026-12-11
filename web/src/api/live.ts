// Live updates: the server's event stream marks cached data stale; nothing polls.
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { isStale, parseChange } from '@/lib/live';
import { ApiError } from './client';

type Connection = 'connecting' | 'live' | 'lost';

let connection: Connection = 'connecting';
const listeners = new Set<() => void>();

function setConnection(next: Connection) {
  if (next === connection) return;
  connection = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the event stream is open; "lost" while the server cannot be reached. */
export function useConnection(): Connection {
  return useSyncExternalStore(subscribe, () => connection);
}

/** The same, read once: false while the server cannot be reached. */
export const serverAnswers = (): boolean => connection !== 'lost';

/**
 * Marks what the change made stale; only what is on screen fetches again. An answer of 4xx
 * (no such session) stays as it is: the next visit to the page asks again.
 */
function refreshLive(queryClient: QueryClient, sessions: readonly string[] | null = null) {
  return queryClient.invalidateQueries({
    predicate: ({ queryKey, state }) =>
      !(state.error instanceof ApiError && state.error.status >= 400 && state.error.status < 500) &&
      isStale(queryKey, sessions),
  });
}

/** Opens the event stream for as long as the app is mounted. */
export function useLiveUpdates(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const source = new EventSource('/api/events');
    let opened = false;
    // The event names the sessions that changed: theirs and the lists reload, other sessions' stay.
    const onChange = (event: MessageEvent) => {
      void refreshLive(queryClient, parseChange(String(event.data)).sessions);
    };
    source.addEventListener('change', onChange);
    source.onopen = () => {
      // After a gap, whatever happened in between is unknown: refresh.
      if (opened) void refreshLive(queryClient);
      opened = true;
      setConnection('live');
    };
    // The browser keeps retrying on its own (the server asks for every 3 s).
    source.onerror = () => setConnection('lost');
    return () => {
      source.removeEventListener('change', onChange);
      source.close();
    };
  }, [queryClient]);
}
