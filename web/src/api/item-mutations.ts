// What the UI changes on the server about items and the trash, and the viewed mark: the
// session, ticket and trash pages use these; the board's first load does not carry them.
import type {
  ItemMove,
  ItemOrder,
  ItemPatch,
  SessionResponse,
  TrashResponse,
  ViewedResponse,
} from '@shared/types';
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

/**
 * Puts the session's items in a new order (every item, each once). The page
 * shows the order at once; a 409 means the list changed underneath (an item
 * arrived or left), so the page reloads it and the caller says so.
 */
export function useReorderItems(sessionId: string) {
  const queryClient = useQueryClient();
  const key = sessionQuery(sessionId).queryKey;
  return useMutation({
    mutationFn: (itemIds: number[]) =>
      api<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/order`, {
        method: 'PUT',
        body: jsonBody({ itemIds } satisfies ItemOrder),
      }),
    onMutate: async (itemIds) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old: SessionResponse | undefined) => {
        if (!old) return old;
        const byId = new Map(old.items.map((i) => [i.id, i]));
        const items = itemIds.flatMap((id) => {
          const item = byId.get(id);
          return item ? [item] : [];
        });
        return items.length === old.items.length ? { ...old, items } : old;
      });
      return { before };
    },
    onError: (_error, _ids, context) => {
      if (context?.before) queryClient.setQueryData(key, context.before);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

/** Moves an item to another section (null: none), at its end or before another item. */
export function useMoveItem(sessionId: string) {
  const queryClient = useQueryClient();
  const key = sessionQuery(sessionId).queryKey;
  return useMutation({
    mutationFn: ({ itemId, ...move }: ItemMove & { itemId: number }) =>
      api<{ ok: boolean }>(`/api/items/${itemId}/move`, { method: 'POST', body: jsonBody(move) }),
    onMutate: async ({ itemId, section }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData(key);
      if (section !== undefined) {
        const next: string | null = section;
        queryClient.setQueryData(key, (old: SessionResponse | undefined) =>
          old
            ? {
                ...old,
                items: old.items.map((i) => (i.id === itemId ? { ...i, section: next } : i)),
              }
            : old,
        );
      }
      return { before };
    },
    onError: (_error, _move, context) => {
      if (context?.before) queryClient.setQueryData(key, context.before);
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: key }),
        queryClient.invalidateQueries({ queryKey: boardQuery.queryKey }),
      ]),
  });
}
