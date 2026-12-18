// Improvements: the suggestions sessions file and the owner's Withdraw and Delete
// (src/server/suggestion-routes.ts), the reviewer's state and batches and the owner's decisions
// (src/server/improve/routes.ts; docs/improvements.md, "Deciding").
import type {
  ImproveApprovedRest,
  ImproveBatchesResponse,
  ImproveDecided,
  ImproveDecision,
  ImproveRunStarted,
  ImproveStatus,
  SuggestionSaved,
  SuggestionsResponse,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import { bridgeApi } from './hosted';

/** Every suggestion, newest first: the Improvements page. */
export const suggestionsQuery = queryOptions({
  queryKey: ['suggestions'],
  queryFn: ({ signal }) => api<SuggestionsResponse>('/api/suggestions', { signal }),
});

/** One Claude session's own: its page's Suggestions block. */
export const sessionSuggestionsQuery = (sessionId: string) =>
  queryOptions({
    queryKey: ['suggestions', sessionId],
    queryFn: ({ signal }) =>
      api<SuggestionsResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/suggestions`, {
        signal,
      }),
  });

/** Withdraw a waiting suggestion; the page and every session's block ask again. */
export function useWithdrawSuggestion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<SuggestionSaved>(`/api/suggestions/${encodeURIComponent(id)}/withdraw`, {
        method: 'POST',
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['suggestions'] }),
  });
}

/** Delete a withdrawn or rejected suggestion for good; the lists ask again. */
export function useDeleteSuggestion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ ok: true }>(`/api/suggestions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['suggestions'] }),
  });
}

// The reviewer's answers sit under the 'suggestions' key, which the server's change events make
// stale (web/src/lib/live.ts): a run's start and end and every decision tell the pages.

/** The reviewer's switches, what waits, the last runs, the week and the last hold. */
export const improveStatusQuery = queryOptions({
  queryKey: ['suggestions', 'reviewer'],
  queryFn: ({ signal }) => bridgeApi<ImproveStatus>('/api/improve/status', { signal }),
});

/** The last runs' batches with their changes, those with changes waiting first. */
export const improveBatchesQuery = queryOptions({
  queryKey: ['suggestions', 'batches'],
  queryFn: ({ signal }) => bridgeApi<ImproveBatchesResponse>('/api/improve/batches', { signal }),
});

/** After a decision: the batches, every list of suggestions and To do ask again. */
function useAskAgain() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      ['suggestions', 'todo'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    );
}

/** The owner's decision on one change: approve (as drafted or with text), reject, or later. */
export function useDecideChange() {
  const askAgain = useAskAgain();
  return useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: ImproveDecision }) =>
      bridgeApi<ImproveDecided>(`/api/improve/changes/${encodeURIComponent(id)}`, {
        method: 'POST',
        body: JSON.stringify(decision),
      }),
    onSuccess: askAgain,
  });
}

/** Every change of a batch still waiting, approved as drafted. */
export function useApproveRest() {
  const askAgain = useAskAgain();
  return useMutation({
    mutationFn: (runId: string) =>
      bridgeApi<ImproveApprovedRest>(
        `/api/improve/batches/${encodeURIComponent(runId)}/approve-rest`,
        {
          method: 'POST',
        },
      ),
    onSuccess: askAgain,
  });
}

/** Starts one reviewer batch now (the owner's Review now). */
export function useReviewNow() {
  const askAgain = useAskAgain();
  return useMutation({
    mutationFn: () => bridgeApi<ImproveRunStarted>('/api/improve/review', { method: 'POST' }),
    onSuccess: askAgain,
  });
}
