// What sessions ask the desktop app to do here, the owner's answer and the allow list
// (src/server/system-routes.ts). Both reads are the owner's alone: a page a session opened, and one
// of an older server, has none.
import type {
  SystemAnswerRequest,
  SystemAnswerResponse,
  SystemRequestsResponse,
  SystemRulesResponse,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';

export const systemRequestsQuery = queryOptions({
  queryKey: ['system', 'requests'],
  queryFn: ({ signal }) => api<SystemRequestsResponse>('/api/system/requests', { signal }),
  retry: false,
});

/** One session's own part of the record, for its Activity. */
export const sessionSystemQuery = (session: string) =>
  queryOptions({
    queryKey: ['system', 'requests', session],
    queryFn: ({ signal }) =>
      api<SystemRequestsResponse>(`/api/system/requests?session=${encodeURIComponent(session)}`, {
        signal,
      }),
    retry: false,
  });

export const systemRulesQuery = queryOptions({
  queryKey: ['system', 'rules'],
  queryFn: ({ signal }) => api<SystemRulesResponse>('/api/system/rules', { signal }),
  retry: false,
});

function useRefresh() {
  const client = useQueryClient();
  return () =>
    Promise.all(['system', 'board'].map((key) => client.invalidateQueries({ queryKey: [key] })));
}

export function useAnswerSystem() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, ...answer }: SystemAnswerRequest & { id: string }) =>
      api<SystemAnswerResponse>(`/api/system/requests/${encodeURIComponent(id)}/answer`, {
        method: 'POST',
        body: jsonBody(answer),
      }),
    // Also when it was answered elsewhere: it is on no list any more.
    onSettled: refresh,
  });
}

export function useRemoveRule() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) =>
      api<void>(`/api/system/rules/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSettled: refresh,
  });
}
