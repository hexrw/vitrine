// Live updates: the server's event stream marks cached data stale; nothing polls. What is on screen
// is asked again: after a change that names sessions the large answers at most every 10 s and the
// rest at once (lib/live.ts, refetchIn), after changes that name none the sessions' statuses and the
// settings at most every 2 s and everything else at most every 10 s (lib/change-rounds.ts), nothing while the page is
// hidden; an unchanged answer comes back as 304 with no body (api/client.ts).

import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { notificationsShown } from '@/features/terminal/notify-store';
import { ChangeRounds, QUICK_ROUND_MS, ROUND_MS } from '@/lib/change-rounds';
import { isQuick, isStale, LIVE_KEYS, missedChange, parseChange, refetchIn } from '@/lib/live';
import { stayHidden } from '@/lib/reconnect';
import { ApiError, ownWrites } from './client';
import { draftsHeard } from './draft-news';
import { after, eventStream } from './event-stream';
import { noticeOffered, phoneNoticeTold } from './notice-news';
import { holdStream } from './page-shown';
import { marksHeard, sendOldMarks } from './read-marks';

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

type Keys = readonly unknown[];

/**
 * Marks what a change made stale. An answer of 4xx (no such session) stays as it is: the next
 * visit to the page asks again.
 */
function markStale(queryClient: QueryClient, concerns: (key: Keys) => boolean) {
  void queryClient.invalidateQueries({
    predicate: ({ queryKey, state }) =>
      !(state.error instanceof ApiError && state.error.status >= 400 && state.error.status < 500) &&
      concerns(queryKey),
    refetchType: 'none',
  });
}

/**
 * What a change that names sessions, or the kinds that alone changed, made stale: marked, and asked
 * again when its interval allows. What other changes left to a round of their own keeps waiting.
 */
function refreshNamed(
  queryClient: QueryClient,
  sessions: readonly string[] | null,
  only: readonly string[] | null,
) {
  const concerns = (key: Keys) => isStale(key, sessions, only);
  markStale(queryClient, concerns);
  askAgain(queryClient, { urgent: sessions === null, concerns });
}

const anything = (key: Keys) => isStale(key, null);
/** The two rounds' shares of it: the sessions' statuses and the settings, and everything else. */
const quick = (key: Keys) => anything(key) && isQuick(key);
const others = (key: Keys) => anything(key) && !isQuick(key);

/**
 * A round's share of what is live, asked again now. Marked here too, whatever marked it before: an
 * answer that was under way when the change came has cleared its mark, and may not hold the change.
 */
function refreshRound(queryClient: QueryClient, concerns: (key: Keys) => boolean) {
  markStale(queryClient, concerns);
  askAgain(queryClient, { urgent: true, concerns });
}

const waiting = new Map<string, ReturnType<typeof setTimeout>>();
const isLive = (key: Keys) =>
  typeof key[0] === 'string' && (LIVE_KEYS as readonly string[]).includes(key[0]);

/**
 * Asks again every stale live answer on screen, each once its interval allows (at once when
 * `urgent`); none while hidden. `concerns`: only those a change event just marked stale, so an
 * answer kept always stale (staleTime 0, the held requests) is not asked again on a change that
 * does not concern it, such as the heavy slot's.
 */
function askAgain(
  queryClient: QueryClient,
  { urgent = false, concerns }: { urgent?: boolean; concerns?: (key: Keys) => boolean } = {},
) {
  for (const query of queryClient.getQueryCache().findAll({ type: 'active', stale: true })) {
    if (!isLive(query.queryKey)) continue;
    if (concerns && !(query.state.isInvalidated && concerns(query.queryKey))) continue;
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
 * Opens the event stream for as long as the app is mounted. A page hidden for a while (a remote
 * client's: at once) closes it and reopens it when it shows, asking once for what it missed
 * (api/page-shown.ts).
 */
export function useLiveUpdates(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const round = (every: number, concerns: (key: Keys) => boolean) =>
      new ChangeRounds({
        ask: () => refreshRound(queryClient, concerns),
        every,
        now: () => Date.now(),
        after,
      });
    const rounds = [round(QUICK_ROUND_MS, quick), round(ROUND_MS, others)];
    const askAll = () => {
      for (const each of rounds) each.askNow();
      // Another device may have written in an open session's box meanwhile.
      draftsHeard(null);
    };
    /** The connection failed since the stream was last open. */
    let gap = false;
    /** How many times the stream opened. */
    let opened = 0;
    const stream = eventStream('/api/events', 'change', {
      // The event names the sessions that changed: theirs and the lists reload, other sessions' stay.
      onEvent: (event) => {
        const { sessions, only } = parseChange(String(event.data));
        if (sessions || only) return refreshNamed(queryClient, sessions, only);
        // Marked at once, so a page opened before the round asks for its own.
        markStale(queryClient, anything);
        const own = ownWrites.recent();
        for (const each of rounds) each.changed(own);
      },
      // What another open page of the owner's read or wrote: no answer is asked again for it.
      also: {
        read: (event) => marksHeard(String(event.data)),
        draft: (event) => draftsHeard(String(event.data)),
        // A system notification that a page with notifications on may show.
        notice: (event) => noticeOffered(String(event.data)),
        // And one that the iPhone app around the page may.
        'phone-notice': (event) => phoneNoticeTold(String(event.data)),
        // A change between the page's first answers and the stream's opening reached nobody. Asked
        // for beside the rounds, so that the next change does not wait for one. A stream opened
        // again asks for all of it anyway.
        missed: (event) => {
          if (opened === 1 && missedChange(String(event.data), performance.now())) {
            refreshRound(queryClient, anything);
          }
        },
      },
      onOpen: (again) => {
        // After a gap, whatever happened in between is unknown: refresh. A page shown again while
        // the server is away asked in vain, so a failed first try counts as a gap too.
        if (again || gap) askAll();
        gap = false;
        opened++;
        setConnection('live');
      },
      onLost: () => {
        gap = true;
        setConnection('lost');
      },
    });
    stream.open();
    sendOldMarks();
    const release = holdStream({
      close: () => stream.close(),
      // The refetch below asks for what was missed: the reopened stream's first open does not.
      open: () => stream.open(),
      refetch: askAll,
      // Hidden, nothing was asked again: what went stale meanwhile is asked as the page shows.
      look: () => askAgain(queryClient),
      hurry: () => stream.hurry(),
      // The browser's notifications (features/terminal/notifier.tsx) are offered over it, and the
      // iPhone app's: there it stays for as long as the phone lets the page go on.
      hiddenFor: () => stayHidden({ notifies: notificationsShown() }),
    });
    return () => {
      release();
      for (const each of rounds) each.stop();
      stream.close();
    };
  }, [queryClient]);
}
