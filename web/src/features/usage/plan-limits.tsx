// The Usage page's Plan limits block (docs/usage.md, "Plan limits"): one row per window of the
// Claude plan with its bar, its share used and when it resets; how old the read is, and a Refresh
// the server runs at most once per 5 minutes. Without figures it says why in plain words.
import type { PlanLimitSeverity } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCw } from 'lucide-react';
import { useId, useState } from 'react';
import { planLimitsQuery, refreshPlanLimits } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { useNow } from '@/hooks/use-now';
import { clockTime } from '@/lib/format';
import { USAGE } from '@/lib/glossary-usage';
import { limitRows, limitsState, readText } from '@/lib/plan-limits';
import { cn } from '@/lib/utils';

const BAR: Record<PlanLimitSeverity, string> = {
  normal: '',
  warning: '[&_[data-slot=progress-indicator]]:bg-waiting-ink',
  critical: '[&_[data-slot=progress-indicator]]:bg-destructive',
};
const FIGURE: Record<PlanLimitSeverity, string> = {
  normal: 'text-muted-foreground',
  warning: 'font-medium text-waiting-ink',
  critical: 'font-medium text-destructive',
};

export function PlanLimits({ className }: { className?: string }) {
  const words = USAGE.limits;
  const id = useId();
  const client = useQueryClient();
  const now = useNow();
  const data = useQuery(planLimitsQuery).data;
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    try {
      client.setQueryData(planLimitsQuery.queryKey, await refreshPlanLimits());
    } catch {
      // The minute's own read shows what the server has.
    } finally {
      setBusy(false);
    }
  };
  // The page's clock, not the answer's: times left count down between reads.
  const shown = data ? { ...data, now } : null;
  const rows = shown ? limitRows(shown) : [];
  const state = shown ? limitsState(shown) : null;
  const waitUntil =
    data && data.reason !== 'off' && data.nextReadAt !== null && data.nextReadAt > now
      ? data.nextReadAt
      : null;

  return (
    <section
      aria-labelledby={id}
      data-plan-limits={data ? (data.reason ?? 'known') : 'loading'}
      className={cn('grid gap-3 rounded-xl border px-4 py-3', className)}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={id} className="font-semibold text-base">
          {words.title}
        </h2>
        {data?.limits && (
          <span className="text-muted-foreground text-xs">{readText(data.limits.readAt, now)}</span>
        )}
        {data?.reason !== 'off' && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={busy || waitUntil !== null}
            aria-describedby={waitUntil !== null ? `${id}-wait` : undefined}
            onClick={() => void refresh()}
          >
            <RotateCw
              aria-hidden="true"
              className={cn(busy && 'animate-spin motion-reduce:animate-none')}
            />
            {busy ? words.refreshing : words.refresh}
          </Button>
        )}
      </div>
      {waitUntil !== null && (
        <p id={`${id}-wait`} className="-mt-2 text-muted-foreground text-xs sm:text-right">
          {words.refreshWait(clockTime(waitUntil))}
        </p>
      )}
      {!data ? (
        <Skeleton className="h-10 w-full" />
      ) : state ? (
        <p className="text-muted-foreground text-sm">{state}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {rows.map((r) => (
            <li key={r.key} data-limit-window={r.key} data-tone={r.tone} className="grid gap-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="font-medium">{r.label}</span>
                <span className={cn('tabular-nums', FIGURE[r.tone])}>
                  {words.used(r.percent)}
                  {r.tone !== 'normal' && <span className="sr-only">, {words.tones[r.tone]}</span>}
                </span>
              </div>
              <Progress
                value={r.percent}
                aria-label={`${r.label}: ${words.used(r.percent)}`}
                className={BAR[r.tone]}
              />
              {r.reset && <p className="text-muted-foreground text-xs">{r.reset}</p>}
            </li>
          ))}
        </ul>
      )}
      {data?.limits && data.reason && data.reason !== 'off' && (
        <p className="text-muted-foreground text-xs">{words.lastFailed}</p>
      )}
      <p className="text-muted-foreground text-xs">{words.note}</p>
    </section>
  );
}
