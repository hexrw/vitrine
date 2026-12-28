// Improvements: the suggestions sessions file and the owner's Withdraw and Delete
// (src/server/suggestion-routes.ts), the reviewer's state and batches and the owner's decisions
// (src/server/improve/routes.ts; docs/improvements.md, "Deciding").
import type {
  ImproveApplyResponse,
  ImproveApprovedRest,
  ImproveBatchesResponse,
  ImproveBatchUndoResponse,
  ImproveDecided,
  ImproveDecision,
  ImproveRulesResponse,
  ImproveRunStarted,
  ImproveStatus,
  ImproveUndoResponse,
  PromptAuditStarted,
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

/** Starts one prompt audit now (the owner's Audit now). */
export function useAuditNow() {
  const askAgain = useAskAgain();
  return useMutation({
    mutationFn: () => bridgeApi<PromptAuditStarted>('/api/improve/audit', { method: 'POST' }),
    onSuccess: askAgain,
  });
}

/** The loop-added rules with recurrence and cost, the files against their budgets, the prune. */
export const improveRulesQuery = queryOptions({
  queryKey: ['suggestions', 'rules'],
  queryFn: ({ signal }) => bridgeApi<ImproveRulesResponse>('/api/improve/rules', { signal }),
});

/** Starts one prune batch now (the owner's Prune now). */
export function usePruneNow() {
  const askAgain = useAskAgain();
  return useMutation({
    mutationFn: () => bridgeApi<ImproveRunStarted>('/api/improve/prune', { method: 'POST' }),
    onSuccess: askAgain,
  });
}

/**
 * Applies approved changes (docs/improvements.md, "Applying"): `agree` names those the owner
 * ticked "weakens a rule: I agree". Each change's result comes back; nothing is retried.
 */
export function useApplyChanges() {
  const askAgain = useAskAgain();
  return useMutation({
    mutationFn: (body: { ids: string[]; agree: string[] }) =>
      bridgeApi<ImproveApplyResponse>('/api/improve/apply', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: askAgain,
  });
}

/** Undo of one apply; `confirm` is a preview's base, to write the result it showed. */
export function useUndoApply() {
  const askAgain = useAskAgain();
  return useMutation({
    mutationFn: ({ id, confirm }: { id: string; confirm?: string }) =>
      bridgeApi<ImproveUndoResponse>(`/api/improve/apply/${encodeURIComponent(id)}/undo`, {
        method: 'POST',
        body: JSON.stringify(confirm ? { confirm } : {}),
      }),
    onSuccess: askAgain,
  });
}

/** Undo of a whole Apply, newest first. */
export function useUndoBatch() {
  const askAgain = useAskAgain();
  return useMutation({
    mutationFn: (batch: string) =>
      bridgeApi<ImproveBatchUndoResponse>(
        `/api/improve/apply/batch/${encodeURIComponent(batch)}/undo`,
        { method: 'POST' },
      ),
    onSuccess: askAgain,
  });
}
