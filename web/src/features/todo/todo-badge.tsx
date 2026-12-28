// How much waits on the owner, on the sidebar's To do entry and the phone's bar: the number "Needs
// you" shows on the home pane (lib/needs-you.ts). Loaded once the sidebar is drawn, so the board's
// first load does not carry it; it counts from the board's cards, what it says To do lists beside them and the hosted sessions, which
// the column has already loaded and the server's change events refresh.
import { useQuery } from '@tanstack/react-query';
import { hostedSessionsQuery } from '@/api/hosted';
import { boardQuery } from '@/api/queries';
import { SidebarMenuBadge } from '@/components/ui/sidebar';
import { NEEDS_YOU } from '@/lib/glossary';
import { needsYou } from '@/lib/needs-you';

export default function TodoBadge({ className }: { className?: string }) {
  const board = useQuery(boardQuery).data;
  const hosted = useQuery({ ...hostedSessionsQuery, retry: false }).data?.sessions;
  const count = board ? needsYou(board.sessions, hosted ?? [], board.todo).count : 0;
  if (count === 0) return null;
  return (
    <SidebarMenuBadge className={className}>
      <span className="sr-only">{NEEDS_YOU}: </span>
      {count}
    </SidebarMenuBadge>
  );
}
