// Improvements: the suggestions sessions file and the owner's Withdraw
// (src/server/suggestion-routes.ts, docs/improvements.md).
import type { SuggestionSaved, SuggestionsResponse } from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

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
