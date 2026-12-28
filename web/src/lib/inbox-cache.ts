// The Inbox's lists as the page keeps them (api/inbox.ts), changed in place after an act, before
// the server's answer: the list the server sends by itself is one answer, one that was searched
// or filtered is kept as pages of answers. Plain data, no DOM.
import type { InboxNotification, InboxResponse } from '@shared/types';
import type { InfiniteData } from '@tanstack/react-query';

/** What a cached Inbox list is: one answer, or the pages of one found (inboxFindQuery). */
export type CachedInbox = InboxResponse | InfiniteData<InboxResponse>;

type Change = (n: InboxNotification) => InboxNotification | null;

function patchedPage(page: InboxResponse, change: Change): InboxResponse {
  const notifications = page.notifications.flatMap((n) => change(n) ?? []);
  return {
    ...page,
    notifications,
    unread: notifications.filter((n) => n.readAt === null).length,
  };
}

/** A cached list with every notice changed (null: it leaves), in the shape it was kept in. */
export const patchedInbox = (data: CachedInbox, change: Change): CachedInbox =>
  'pages' in data
    ? { ...data, pages: data.pages.map((page) => patchedPage(page, change)) }
    : patchedPage(data, change);
