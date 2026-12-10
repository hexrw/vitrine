// What every live session is doing now (GET /api/calls/now), for the now line and the browser
// mark. One page-level poller asks every few seconds while the page shows a live session; rows,
// cards and bars only read what it holds. Loads with the board: keep it small.
import type { SessionNow, SessionsNowResponse } from '@shared/types';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { nowWords, usingBrowser } from '@/lib/now';
import { api } from './client';

const POLL_MS = 3000;

export const nowQuery = queryOptions({
  queryKey: ['calls-now'],
  queryFn: ({ signal }) => api<SessionsNowResponse>('/api/calls/now', { signal }),
  staleTime: POLL_MS - 500,
  retry: false,
});

/** Asks every few seconds while `on` (the page shows a live session) and the tab is in view. */
export function useNowPoller(on: boolean): void {
  useQuery({ ...nowQuery, enabled: on, refetchInterval: on ? POLL_MS : false });
}

export interface Doing {
  /** What it does now, in words; null when nothing is known or it is between calls. */
  words: string | null;
  /** It drives a browser now (see lib/now.ts). */
  browser: boolean;
}

const NOTHING: Doing = { words: null, browser: false };

/** What one session (by Claude session id) does now, from what the poller holds. */
export function doingFrom(
  data: SessionsNowResponse | undefined,
  id: string | null | undefined,
): Doing {
  const now: SessionNow | undefined = id ? data?.sessions[id] : undefined;
  if (!data || !now) return NOTHING;
  return { words: nowWords(now, data.now), browser: usingBrowser(now, data.now) };
}

/** Reads what the poller holds, without asking the server itself. */
export function useDoing(id: string | null | undefined): Doing {
  const data = useQuery({ ...nowQuery, enabled: false }).data;
  return doingFrom(data, id);
}

/** All of it, for a list of rows. */
export function useNowData(): SessionsNowResponse | undefined {
  return useQuery({ ...nowQuery, enabled: false }).data;
}
