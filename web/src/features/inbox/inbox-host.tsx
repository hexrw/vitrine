// Shows a new warning once as a toast on whatever page is open. The board's answer carries the
// unread warnings of the last few minutes (BoardResponse.inbox.recent); the toasts' code loads only
// when one is there and the owner has not turned toasts off. Info and notices never toast.
import { useQuery } from '@tanstack/react-query';
import { Suspense } from 'react';
import { boardQuery, settingsQuery } from '@/api/queries';
import { quietLazy } from '@/components/quiet-lazy';

const InboxToasts = quietLazy(() => import('./inbox-toasts'));

/** The server's clock at the board's first answer in this tab: what came before is not new here. */
let opened: number | null = null;

export function InboxHost() {
  const board = useQuery({
    ...boardQuery,
    select: (b) => ({ now: b.now, recent: (b.inbox?.recent.length ?? 0) > 0 }),
  }).data;
  const on = useQuery(settingsQuery).data?.settings.inboxToasts !== false;
  if (board && opened === null) opened = board.now;
  if (!board?.recent || !on || opened === null) return null;
  return (
    <Suspense fallback={null}>
      <InboxToasts since={opened} />
    </Suspense>
  );
}
