// How many sessions in Vitrine's terminals need the owner (a question, or the folder trust
// dialog), on the sidebar's Sessions entry. Loaded once the sidebar is drawn, so the board's
// first load does not carry it; on a server with terminals off it shows nothing.
import { useQuery } from '@tanstack/react-query';
import { hostedSessionsQuery } from '@/api/hosted';
import { SidebarMenuBadge } from '@/components/ui/sidebar';
import { NEEDS_YOU } from '@/lib/glossary';
import { needsYouCount } from '@/lib/hosted';
import { cn } from '@/lib/utils';

export default function TerminalsBadge({ className }: { className?: string }) {
  const sessions = useQuery({ ...hostedSessionsQuery, retry: false }).data?.sessions;
  const needs = sessions ? needsYouCount(sessions) : 0;
  if (needs === 0) return null;
  return (
    <SidebarMenuBadge className={cn('bg-waiting-wash font-semibold text-waiting-ink', className)}>
      <span className="sr-only">{NEEDS_YOU}: </span>
      {needs}
    </SidebarMenuBadge>
  );
}
