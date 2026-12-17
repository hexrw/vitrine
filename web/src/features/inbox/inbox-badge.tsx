// The Inbox's unread count on the sidebar's entry. Its own chunk, loaded once the sidebar is
// drawn; it counts from the board's answer, which the sidebar has already loaded and the server's
// change events refresh.
import { useQuery } from '@tanstack/react-query';
import { boardQuery } from '@/api/queries';
import { SidebarMenuBadge } from '@/components/ui/sidebar';
import { INBOX_PAGE } from '@/lib/glossary';

export default function InboxBadge({ className }: { className?: string }) {
  const unread = useQuery({ ...boardQuery, select: (board) => board.inbox?.unread ?? 0 }).data;
  if (!unread) return null;
  return (
    <SidebarMenuBadge data-inbox-count={unread} className={className}>
      <span className="sr-only">Unread in {INBOX_PAGE}: </span>
      {unread}
    </SidebarMenuBadge>
  );
}
