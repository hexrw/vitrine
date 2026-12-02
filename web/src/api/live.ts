// Live updates: the server's event stream marks cached data stale; nothing polls.
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { LIVE_KEYS } from './queries';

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

function refreshLive(queryClient: QueryClient) {
  return queryClient.invalidateQueries({
    predicate: (query) => (LIVE_KEYS as readonly unknown[]).includes(query.queryKey[0]),
  });
}

/** Opens the event stream for as long as the app is mounted. */
export function useLiveUpdates(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const source = new EventSource('/api/events');
    let opened = false;
    const onChange = () => {
      void refreshLive(queryClient);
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
