// What the UI changes on the server about items and the trash, and the viewed mark: the
// session, ticket and trash pages use these; the board's first load does not carry them.
import type { ItemPatch, SessionResponse, TrashResponse, ViewedResponse } from '@shared/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { boardQuery, sessionQuery, trashQuery } from './queries';

const sessionPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}`;

/** Tells the server the owner has opened the session's page: its unread marker goes. */
export function useMarkViewed(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<ViewedResponse>(`${sessionPath(id)}/viewed`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: boardQuery.queryKey }),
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

/** Moves an item to the trash; it stays restorable for the retention period. */
export function useTrashItem(sessionId: string, itemId: number) {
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
        queryClient.invalidateQueries({ queryKey: trashQuery.queryKey }),
      ]);
    },
  });
}

/** Brings an item back from the trash. */
export function useRestoreItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId }: { itemId: number; sessionId: string }) =>
      api<{ ok: boolean }>(`/api/items/${itemId}/restore`, { method: 'POST' }),
    onSuccess: (_, { itemId, sessionId }) => {
      queryClient.setQueryData(trashQuery.queryKey, (old: TrashResponse | undefined) =>
        old ? { ...old, items: old.items.filter((i) => i.id !== itemId) } : old,
      );
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionQuery(sessionId).queryKey }),
        queryClient.invalidateQueries({ queryKey: boardQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: trashQuery.queryKey }),
      ]);
    },
  });
}

/** Deletes one trashed item and its files for good, or the whole trash when no id is given. */
export function usePurge() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (itemId: number | null) =>
      api<{ ok: boolean }>(itemId === null ? '/api/trash' : `/api/trash/${itemId}`, {
        method: 'DELETE',
      }),
    onSuccess: (_, itemId) => {
      queryClient.setQueryData(trashQuery.queryKey, (old: TrashResponse | undefined) =>
        old
          ? { ...old, items: itemId === null ? [] : old.items.filter((i) => i.id !== itemId) }
          : old,
      );
      return queryClient.invalidateQueries({ queryKey: trashQuery.queryKey });
    },
  });
}
