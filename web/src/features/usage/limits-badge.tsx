// The plan's limit nearest to it, on the rail's foot (docs/usage.md, "Plan limits"): the highest
// window's percent once it is at planLimitsWarnAt or past it, or Claude Code warned on it; nothing
// otherwise. It leads to Usage. Its own chunk, loaded once the rail is drawn.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { planLimitsQuery } from '@/api/queries';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { limitsSummary } from '@/lib/plan-limits';
import { cn } from '@/lib/utils';

export default function LimitsBadge({ className }: { className?: string }) {
  const summary = limitsSummary(useQuery(planLimitsQuery).data);
  if (!summary) return null;
  return (
    <li className="flex">
      <Tooltip>
        <TooltipTrigger asChild>
          <Link
            to="/usage"
            aria-label={summary.text}
            data-plan-limit={summary.tone}
            className={cn(
              className,
              'font-mono text-xs',
              summary.tone === 'critical' ? 'text-destructive' : 'text-waiting-ink',
            )}
          >
            {summary.percent}%
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right">{summary.text}</TooltipContent>
      </Tooltip>
    </li>
  );
}
