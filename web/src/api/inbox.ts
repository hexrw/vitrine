// The owner's marks on the Inbox (src/shared/types.ts, "the inbox"): read, unread, dismiss, and
// Undo after a dismiss.
// Loaded with the pages that use them; the list is inboxQuery in queries.ts (the route's loader
// prefetches it), and the sidebar's count and the new warnings come with the board's answer.
import type {
  InboxChangeResponse,
  InboxNotification,
  InboxResponse,
  InboxRestore,
  RoutineSaved,
} from '@shared/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { bridgeApi } from './hosted';
import { ROUTINES_KEY } from './routines';

type Patch = (n: InboxNotification) => InboxNotification | null;

/**
 * A change shown at once in every cached list (null: the row leaves), then confirmed by the
 * server; the board's count follows with its next answer.
 */
function useInboxChange<V>(path: string, body: (value: V) => unknown, patch: (value: V) => Patch) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (value: V) =>
      api<InboxChangeResponse>(path, { method: 'POST', body: jsonBody(body(value)) }),
    onMutate: async (value) => {
      await queryClient.cancelQueries({ queryKey: ['inbox'] });
      const before = queryClient.getQueriesData<InboxResponse>({ queryKey: ['inbox'] });
      const change = patch(value);
      for (const [key, data] of before) {
        if (!data) continue;
        const notifications = data.notifications.flatMap((n) => {
          const next = change(n);
          return next ? [next] : [];
        });
        queryClient.setQueryData<InboxResponse>(key, {
          ...data,
          notifications,
          unread: notifications.filter((n) => n.readAt === null).length,
        });
      }
      return { before };
    },
    onError: (_error, _value, context) => {
      for (const [key, data] of context?.before ?? []) queryClient.setQueryData(key, data);
    },
    onSettled: () =>
      Promise.all(
        ['inbox', 'board'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
      ),
  });
}

/** Marks these read, or unread again. */
export function useMarkRead() {
  return useInboxChange(
    '/api/inbox/read',
    ({ ids, read }: { ids: readonly string[]; read: boolean }) => ({ ids, read }),
    ({ ids, read }) =>
      (n) =>
        ids.includes(n.id) ? { ...n, readAt: read ? (n.readAt ?? Date.now()) : null } : n,
  );
}

/** Dismisses these, or (`ids` null) every read one. */
export function useDismiss() {
  return useInboxChange(
    '/api/inbox/dismiss',
    (ids: readonly string[] | null) => (ids === null ? { read: true } : { ids }),
    (ids) => (n) => ((ids === null ? n.readAt !== null : ids.includes(n.id)) ? null : n),
  );
}

/** Undo after Dismiss: the notifications' marks put back as they were; the lists ask again. */
export function useRestoreInbox() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (marks: InboxRestore['marks']) =>
      api<InboxChangeResponse>('/api/inbox/restore', {
        method: 'POST',
        body: jsonBody({ marks } satisfies InboxRestore),
      }),
    onSettled: () =>
      Promise.all(
        ['inbox', 'board'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
      ),
  });
}

/** Undo after a proposal was declined from its notice: the routine is proposed again. */
export function useRestoreRoutine() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      bridgeApi<RoutineSaved>(`/api/routines/${encodeURIComponent(id)}/restore`, {
        method: 'POST',
        body: jsonBody({}),
      }),
    onSettled: () =>
      Promise.all(
        [['inbox'], ROUTINES_KEY].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
  });
}
