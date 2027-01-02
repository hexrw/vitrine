// The plan's limits on the Usage page: one line that leads to their own screen (limits-page.tsx),
// with every subscription in a few figures, the active one's 5-hour window and week as two small
// meters, and how it stands; they go under one another where the line is narrow.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { planLimitsQuery } from '@/api/queries';
import { GROUP, PAGE_ROW } from '@/components/page-group';
import { useNow } from '@/hooks/use-now';
import { USAGE } from '@/lib/glossary-usage';
import { limitsState, mainRows, overviewLine, subscriptionsOf } from '@/lib/plan-limits';
import { cn } from '@/lib/utils';
import { LevelWord, Meter } from './meter';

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
        <span className="flex min-w-0 grow flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold">{USAGE.limits.title}</span>
          {active && (
            <LevelWord
              level={active.level}
              shape={active.shape}
              className="ml-auto text-xs @min-[52rem]/limits-line:order-last @min-[52rem]/limits-line:ml-0"
            >
              {active.word}
            </LevelWord>
          )}
          {shown && (
            <span className="min-w-0 basis-full text-muted-foreground text-xs @min-[52rem]/limits-line:basis-auto">
              {overviewLine(shown) ?? limitsState(shown)}
            </span>
          )}
          {active && active.rows.length > 0 && (
            <span className="flex min-w-0 basis-full gap-x-5 @min-[52rem]/limits-line:ml-auto @min-[52rem]/limits-line:basis-auto">
              {mainRows(active).map((r) => (
                <span
                  key={r.key}
                  className="flex min-w-0 flex-1 items-center gap-2 text-xs @min-[52rem]/limits-line:w-44"
                >
                  <span className="shrink-0 text-muted-foreground">
                    {r.kind === 'five-hour' ? USAGE.limits.short.fiveHour : USAGE.limits.short.week}
                  </span>
                  <Meter
                    thin
                    percent={r.percent}
                    level={r.level}
                    even={r.even}
                    label={`${r.label}: ${USAGE.limits.used(r.percent)}`}
                    className="min-w-8 flex-1"
                  />
                  <span className="shrink-0 font-semibold tabular-nums">{r.percent}%</span>
                </span>
              ))}
            </span>
          )}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </div>
  );
}
