// How many action items, questions and sessions to check wait on the owner, on the sidebar's To do
// entry. Loaded once the sidebar is drawn, so the board's first load does not carry it; it counts
// from the board's cards, which the sidebar has already loaded and the server's change events
// refresh.
import { useQuery } from '@tanstack/react-query';
import { boardQuery } from '@/api/queries';
import { SidebarMenuBadge } from '@/components/ui/sidebar';
import { TODO_PAGE } from '@/lib/glossary';
import { openTodoCount } from '@/lib/todo';

export default function TodoBadge({ className }: { className?: string }) {
  const sessions = useQuery(boardQuery).data?.sessions;
  const open = sessions ? openTodoCount(sessions) : 0;
  if (open === 0) return null;
  return (
    <SidebarMenuBadge className={className}>
      <span className="sr-only">Open in {TODO_PAGE}: </span>
      {open}
    </SidebarMenuBadge>
  );
}
