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
import {
  type InfiniteData,
  infiniteQueryOptions,
  type QueryKey,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import type { InboxFind } from '@/lib/inbox';
import { api, jsonBody } from './client';
import { bridgeApi } from './hosted';
import { ROUTINES_KEY } from './routines';

/**
 * Notices found beyond the list the server sends by itself: those dismissed, those that hold some
 * words, or those after a list that was cut; 100 at a time, the next ones before the last listed.
 */
export const inboxFindQuery = (find: InboxFind) =>
  infiniteQueryOptions({
    queryKey: ['inbox', 'find', find.view, find.q, find.session ?? null, find.before ?? null],
    initialPageParam: find.before ?? null,
    queryFn: ({ pageParam, signal }) => {
      const asked = new URLSearchParams();
      if (find.view !== 'any') asked.set('view', find.view);
      if (find.q) asked.set('q', find.q);
      if (find.session) asked.set('session', find.session);
      if (pageParam !== null) asked.set('before', String(pageParam));
      return api<InboxResponse>(`/api/inbox?${asked}`, { signal });
    },
    getNextPageParam: (last) => (last.more ? (last.notifications.at(-1)?.latestAt ?? null) : null),
  });

/** What a change makes of a notice in a cached list (null: it leaves), by the list's key. */
type Patch = (n: InboxNotification, key: QueryKey) => InboxNotification | null;

type Cached = InboxResponse | InfiniteData<InboxResponse>;

function patchedPage(
  page: InboxResponse,
  change: (n: InboxNotification) => InboxNotification | null,
): InboxResponse {
  const notifications = page.notifications.flatMap((n) => change(n) ?? []);
  return {
    ...page,
    notifications,
    unread: notifications.filter((n) => n.readAt === null).length,
  };
}

/** Whether a list shows dismissed notices beside the others: found by words alone. */
const showsDismissed = (key: QueryKey): boolean => key[1] === 'find' && key[2] === 'any';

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
      const before = queryClient.getQueriesData<Cached>({ queryKey: ['inbox'] });
      const change = patch(value);
      for (const [key, data] of before) {
        if (!data) continue;
        const page = (of: InboxResponse) => patchedPage(of, (n) => change(n, key));
        queryClient.setQueryData<Cached>(
          key,
          'pages' in data ? { ...data, pages: data.pages.map(page) } : page(data),
        );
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
    (ids) => (n, key) => {
      if (n.dismissedAt || !(ids === null ? n.readAt !== null : ids.includes(n.id))) return n;
      if (!showsDismissed(key)) return null;
      const now = Date.now();
      return { ...n, readAt: n.readAt ?? now, dismissedAt: now };
    },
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
