// What the UI changes on the server.
import type { ItemPatch, SessionPatch, SessionResponse } from '@shared/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { boardQuery, sessionQuery } from './queries';

export function usePatchSession(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: SessionPatch) =>
      api<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: jsonBody(patch),
      }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionQuery(id).queryKey }),
        queryClient.invalidateQueries({ queryKey: boardQuery.queryKey }),
      ]),
  });
}

export function usePatchItem(sessionId: string, itemId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: ItemPatch) =>
      api<{ ok: boolean }>(`/api/items/${itemId}`, { method: 'PATCH', body: jsonBody(patch) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionQuery(sessionId).queryKey }),
  });
}

export function useDeleteItem(sessionId: string, itemId: number) {
  const queryClient = useQueryClient();
  const key = sessionQuery(sessionId).queryKey;
  return useMutation({
    mutationFn: () => api<{ ok: boolean }>(`/api/items/${itemId}`, { method: 'DELETE' }),
    onSuccess: () => {
      // Take it off the page at once; the refetch confirms.
      queryClient.setQueryData(key, (old: SessionResponse | undefined) =>
        old ? { ...old, items: old.items.filter((i) => i.id !== itemId) } : old,
      );
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: key }),
        queryClient.invalidateQueries({ queryKey: boardQuery.queryKey }),
      ]);
    },
  });
}

/** Hides sessions from the board, or shows them again: the board's h key and its Undo. */
export function useSetHidden() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, archived }: { ids: readonly string[]; archived: boolean }) =>
      Promise.all(
        ids.map((id) =>
          api<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: jsonBody({ archived }),
          }),
        ),
      ),
    onSuccess: (_, { ids }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: boardQuery.queryKey }),
        ...ids.map((id) => queryClient.invalidateQueries({ queryKey: sessionQuery(id).queryKey })),
      ]),
  });
}
