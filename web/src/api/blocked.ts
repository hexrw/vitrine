// What blocks sessions and what they were refused (src/server/blocked-routes.ts, docs/blocked.md).
// The keys begin with `blocked`, which the server's change events refresh (lib/live.ts).
import type {
  BlockedResponse,
  Blocker,
  BlockerAnswerResponse,
  HostedSessionsResponse,
  SessionBlockedResponse,
} from '@shared/types';
import {
  infiniteQueryOptions,
  type QueryClient,
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import type { BlockedSearch } from '@/lib/blocked';
import { BLOCKER } from '@/lib/glossary-blocked';
import { api } from './client';
import { HOSTED_KEY, hostedApi } from './hosted';

/** One session's: its blockers that stand, and its refusals. */
export const sessionBlockedQuery = (id: string) =>
  queryOptions({
    queryKey: ['blocked', id],
    queryFn: ({ signal }) =>
      api<SessionBlockedResponse>(`/api/sessions/${encodeURIComponent(id)}/blocked`, { signal }),
  });

/** Across sessions, a page at a time. */
export const blockedQuery = ({ by, session }: BlockedSearch) =>
  infiniteQueryOptions({
    queryKey: ['blocked', 'all', by ?? null, session ?? null],
    queryFn: ({ signal, pageParam }) => {
      const query = new URLSearchParams();
      if (by) query.set('by', by);
      if (session) query.set('session', session);
      if (pageParam) query.set('before', pageParam);
      const asked = query.toString();
      return api<BlockedResponse>(`/api/blocked${asked ? `?${asked}` : ''}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
  });

/** The blocker leaves the lists at once; what they ask again says the rest. */
function gone(client: QueryClient, { id, sessionId }: Blocker): Promise<unknown> {
  client.setQueryData<HostedSessionsResponse>(
    HOSTED_KEY,
    (old) =>
      old && {
        ...old,
        sessions: old.sessions.map((s) =>
          s.claudeSessionId === sessionId && s.blocker?.id === id ? { ...s, blocker: null } : s,
        ),
      },
  );
  return Promise.all(
    [['blocked'], ['todo'], ['board'], ['inbox'], HOSTED_KEY].map((queryKey) =>
      client.invalidateQueries({ queryKey }),
    ),
  );
}

const act = (id: string, verb: 'answer' | 'dismiss', body: object = {}) =>
  hostedApi<BlockerAnswerResponse>(`/blockers/${encodeURIComponent(id)}/${verb}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

/** The owner tells the session what to do: sent as a prompt of theirs. */
export function useAnswerBlocker() {
  const client = useQueryClient();
  return useMutation({
    // One id for the press, so a request repeated is typed once.
    mutationFn: ({ id, text, sendId }: { id: string; text: string; sendId: string }) =>
      act(id, 'answer', { text, sendId }),
    onSuccess: ({ blocker }) => {
      toast.success(BLOCKER.sent);
      return gone(client, blocker);
    },
    onError: (error) => toast.error(`${BLOCKER.failed}: ${error.message}`),
  });
}

export function useDismissBlocker() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => act(id, 'dismiss'),
    onSuccess: ({ blocker }) => {
      toast.success(BLOCKER.dismissed);
      return gone(client, blocker);
    },
    onError: (error) => toast.error(`${BLOCKER.notDismissed}: ${error.message}`),
  });
}
