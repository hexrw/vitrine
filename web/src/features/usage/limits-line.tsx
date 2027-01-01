// The plan's limits on the Usage page: one line that leads to their own screen (limits-page.tsx),
// with every subscription in a few figures and, at its right, how the active one stands; the figures
// go under both where the line is narrow. Nothing of the screen is drawn a second time here.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { planLimitsQuery } from '@/api/queries';
import { GROUP, PAGE_ROW } from '@/components/page-group';
import { StateShape } from '@/components/state-shape';
import { useNow } from '@/hooks/use-now';
import { USAGE } from '@/lib/glossary-usage';
import { limitsState, overviewLine, subscriptionsOf } from '@/lib/plan-limits';
import { cn } from '@/lib/utils';
import { LIMIT_INK } from './limits-ink';

export function LimitsLine({ className }: { className?: string }): ReactNode {
  const now = useNow();
  const data = useQuery(planLimitsQuery).data;
  const shown = data ? { ...data, now } : null;
  const active = shown ? subscriptionsOf(shown).find((s) => s.active) : undefined;
  return (
    <div className={cn(GROUP, '@container/limits-line', className)}>
      <Link
        to="/usage/limits"
        data-limits-line={data ? (data.reason ?? 'known') : 'loading'}
        className={cn(PAGE_ROW, 'py-1.5')}
      >
        <span className="flex min-w-0 grow flex-wrap items-baseline gap-x-3">
          <span className="font-semibold">{USAGE.limits.title}</span>
          {active && (
            <span className="ml-auto flex shrink-0 items-center gap-1.5 @min-[44rem]/limits-line:order-last">
              <StateShape shape={active.shape} />
              <span className={LIMIT_INK[active.tone]}>{active.word}</span>
            </span>
          )}
          {shown && (
            <span className="min-w-0 basis-full text-muted-foreground @min-[44rem]/limits-line:basis-auto">
              {overviewLine(shown) ?? limitsState(shown)}
            </span>
          )}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </div>
  );
}
