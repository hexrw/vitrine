// The plan's limit nearest to it on the sidebar's Usage entry (docs/usage.md, "Plan limits"):
// the highest window's percent once it is at planLimitsWarnAt or past it, or Claude Code warned on
// it; nothing otherwise. Its own chunk, loaded once the sidebar is drawn.
import { useQuery } from '@tanstack/react-query';
import { planLimitsQuery } from '@/api/queries';
import { SidebarMenuBadge } from '@/components/ui/sidebar';
import { limitsSummary } from '@/lib/plan-limits';
import { cn } from '@/lib/utils';

export default function LimitsBadge({ className }: { className?: string }) {
  const summary = limitsSummary(useQuery(planLimitsQuery).data);
  if (!summary) return null;
  return (
    <SidebarMenuBadge
      data-plan-limit={summary.tone}
      className={cn(
        className,
        'font-semibold',
        summary.tone === 'critical'
          ? 'bg-destructive/15 text-destructive'
          : 'bg-waiting-wash text-waiting-ink',
      )}
    >
      <span className="sr-only">{summary.text}</span>
      <span aria-hidden="true">{summary.percent}%</span>
    </SidebarMenuBadge>
  );
}
