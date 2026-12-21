// Live updates: the server's event stream marks cached data stale; nothing polls. What is on screen
// is asked again, the large answers at most every 10 s and the rest every 2 s however often a busy
// session changes (lib/live.ts, refetchIn), nothing while the page is hidden; an unchanged answer
// comes back as 304 with no body (api/client.ts).

import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { isStale, LIVE_KEYS, parseChange, refetchIn } from '@/lib/live';
import { ApiError } from './client';
import { holdStream, holdsWhileShown } from './page-shown';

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
 * Marks what the change made stale, and has what is on screen asked again when its interval
 * allows. An answer of 4xx (no such session) stays as it is: the next visit to the page asks again.
 */
function refreshLive(
  queryClient: QueryClient,
  sessions: readonly string[] | null = null,
  only: readonly string[] | null = null,
) {
  void queryClient.invalidateQueries({
    predicate: ({ queryKey, state }) =>
      !(state.error instanceof ApiError && state.error.status >= 400 && state.error.status < 500) &&
      isStale(queryKey, sessions, only),
    refetchType: 'none',
  });
  askAgain(queryClient, sessions === null, true);
}

const waiting = new Map<string, ReturnType<typeof setTimeout>>();
const isLive = (key: readonly unknown[]) =>
  typeof key[0] === 'string' && (LIVE_KEYS as readonly string[]).includes(key[0]);

/**
 * Asks again every stale answer on screen, each once its interval allows (at once when `urgent`:
 * the change named no session); none while hidden.
 */
/**
 * Asks again the active live answers that are stale. `changed`: only those a change event just
 * marked stale, so an answer kept always stale (staleTime 0, the held requests) is not asked
 * again on a change that does not concern it, such as the heavy slot's.
 */
function askAgain(queryClient: QueryClient, urgent = false, changed = false) {
  for (const query of queryClient.getQueryCache().findAll({ type: 'active', stale: true })) {
    if (!isLive(query.queryKey) || (changed && !query.state.isInvalidated)) continue;
    const wait = refetchIn(query.queryKey, query.state.dataUpdatedAt, Date.now(), {
      hidden: document.hidden,
      urgent,
    });
    if (wait === null || (wait > 0 && waiting.has(query.queryHash))) continue;
    clearTimeout(waiting.get(query.queryHash));
    waiting.delete(query.queryHash);
    const ask = () => {
      waiting.delete(query.queryHash);
      if (document.hidden || !query.isStale()) return;
      void queryClient.refetchQueries({ queryKey: query.queryKey, exact: true, type: 'active' });
    };
    if (wait === 0) ask();
    else waiting.set(query.queryHash, setTimeout(ask, wait));
  }
}

/**
 * Opens the event stream for as long as the app is mounted. A remote client's page closes it while
 * hidden and reopens it when it shows, asking once for what it missed (api/page-shown.ts).
 */
export function useLiveUpdates(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    let source: EventSource | null = null;
    let opened = false;
    // The event names the sessions that changed: theirs and the lists reload, other sessions' stay.
    const onChange = (event: MessageEvent) => {
      const change = parseChange(String(event.data));
      void refreshLive(queryClient, change.sessions, change.only);
    };
    const connect = () => {
      const next = new EventSource('/api/events');
      next.addEventListener('change', onChange);
      next.onopen = () => {
        // After a gap, whatever happened in between is unknown: refresh.
        if (opened) void refreshLive(queryClient);
        opened = true;
        setConnection('live');
      };
      // The browser keeps retrying on its own (the server asks for every 3 s).
      next.onerror = () => setConnection('lost');
      source = next;
    };
    const disconnect = () => {
      source?.removeEventListener('change', onChange);
      source?.close();
      source = null;
    };
    connect();
    // Hidden, nothing was asked again: what went stale meanwhile is asked as the page shows. A
    // remote client's page asks through its reopened stream's refetch instead, once.
    const onShow = () => {
      if (!document.hidden && !holdsWhileShown()) askAgain(queryClient);
    };
    document.addEventListener('visibilitychange', onShow);
    const release = holdStream({
      close: disconnect,
      open: () => {
        if (source) return;
        // The refetch below asks for what was missed: the reopened stream's first open does not.
        opened = false;
        connect();
      },
      refetch: () => void refreshLive(queryClient),
    });
    return () => {
      release();
      document.removeEventListener('visibilitychange', onShow);
      disconnect();
    };
  }, [queryClient]);
}
