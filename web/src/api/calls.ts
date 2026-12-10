// A session's tool calls as they happen (GET /api/sessions/:id/calls), held in the query cache
// and asked again with the cursor of the last answer: every 1.5 s while the session runs and the
// panel shows (and the tab is in view), every 15 s otherwise, so a session that starts again is
// noticed. Loads with the panel.
import type { SessionCallsResponse } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type HeldCalls, mergeCalls } from '@/lib/activity';
import { api } from './client';

const LIVE_MS = 1500;
const QUIET_MS = 15_000;

export const callsKey = (id: string) => ['calls', id] as const;

export function useSessionCalls(id: string | null) {
  const client = useQueryClient();
  return useQuery({
    queryKey: callsKey(id ?? ''),
    enabled: id !== null,
    queryFn: async ({ signal }) => {
      const key = callsKey(id ?? '');
      const held = client.getQueryData<HeldCalls>(key);
      const answer = await api<SessionCallsResponse>(
        `/api/sessions/${encodeURIComponent(id ?? '')}/calls?after=${held?.seq ?? 0}`,
        { signal },
      );
      return mergeCalls(client.getQueryData<HeldCalls>(key), answer, Date.now());
    },
    refetchInterval: (query) => (query.state.data?.live === false ? QUIET_MS : LIVE_MS),
    staleTime: 0,
    gcTime: 60_000,
    retry: 1,
  });
}

/** The address of the n-th image a call's result holds. */
export const imageUrl = (sessionId: string, callId: string, n: number) =>
  `/api/sessions/${encodeURIComponent(sessionId)}/calls/${encodeURIComponent(callId)}/images/${n}`;
