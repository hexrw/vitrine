// The Usage page's Plan limits block (docs/usage.md, "Plan limits"): one row per window of the
// Claude plan with its bar, its share used and when it resets; how old the read is, and a Refresh
// the server runs at most once per 5 minutes. Without figures it says why in plain words. With
// more than one account known: the weekly share across them on top, then a group per account,
// the active one first and marked, each other one with a Forget that asks first. It folds to one
// line, and starts so once every reading is stale.
import type { PlanLimitSeverity, PlanLimitsResponse } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, RotateCw } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { forgetPlanLimitsAccount, planLimitsQuery, refreshPlanLimits } from '@/api/queries';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { isPairedDevice } from '@/features/remote/caller';
import { useNow } from '@/hooks/use-now';
import { clockTime } from '@/lib/format';
import { USAGE } from '@/lib/glossary-usage';
import {
  accountFolds,
  accountLine,
  accountName,
  accountRows,
  accountsOf,
  combinedWeekly,
  foldedLimits,
  type LimitRow,
  limitRows,
  limitsState,
  readText,
  severalAccounts,
} from '@/lib/plan-limits';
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
  // The owner's own fold; until then the readings' age decides.
  const [chosen, setChosen] = useState<boolean | null>(null);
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
  const several = shown ? severalAccounts(shown) : false;
  const rows = shown ? limitRows(shown) : [];
  const state = shown && !several ? limitsState(shown) : null;
  const waitUntil =
    data && data.reason !== 'off' && data.nextReadAt !== null && data.nextReadAt > now
      ? data.nextReadAt
      : null;

  // With figures the block folds to one line, and starts so when every reading is stale.
  const fold = shown && !state ? foldedLimits(shown) : null;
  const open = fold === null || (chosen ?? !fold.folded);

  return (
    <Collapsible open={open} onOpenChange={setChosen} asChild>
      <section
        aria-labelledby={id}
        data-plan-limits={data ? (data.reason ?? 'known') : 'loading'}
        data-folded={open ? undefined : 'true'}
        className={cn('card grid gap-3 card-pad-compact', className)}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id={id} className="type-section">
            {fold ? <FoldTrigger open={open}>{words.title}</FoldTrigger> : words.title}
          </h2>
          {fold && !(open && several) && (
            <span className="text-muted-foreground text-xs">{readText(fold.readAt, now)}</span>
          )}
          {fold && !open && fold.text && (
            <span className={cn('text-xs', FIGURE[fold.tone])}>{fold.text}</span>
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
          <CollapsibleContent>
            {several && shown ? (
              <AccountGroups data={shown} whole={fold?.folded === true} />
            ) : (
              <LimitList rows={rows} />
            )}
          </CollapsibleContent>
        )}
        {data?.limits && data.reason && data.reason !== 'off' && (
          <p className="text-muted-foreground text-xs">{words.lastFailed}</p>
        )}
      </section>
    </Collapsible>
  );
}

/** A heading that folds what is under it. */
function FoldTrigger({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <CollapsibleTrigger className="-ml-1 flex items-center gap-1 rounded-md px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring phone:min-h-11">
      <ChevronRight
        aria-hidden="true"
        className={cn(
          'size-4 shrink-0 text-muted-foreground transition-transform',
          open && 'rotate-90',
        )}
      />
      {children}
    </CollapsibleTrigger>
  );
}

/** The windows' rows: a bar each, the share used and when it resets. */
function LimitList({ rows }: { rows: LimitRow[] }) {
  const words = USAGE.limits;
  return (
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
  );
}

/**
 * More than one account known: the weekly share across them, then a group per account (the
 * active one first, marked), each other one with a Forget that drops its reading. An account whose
 * reading is stale, with no limit near, is one line that opens, unless the whole block was stale and just opened
 * (`whole`): then every account shows.
 */
function AccountGroups({ data, whole }: { data: PlanLimitsResponse; whole: boolean }) {
  const words = USAGE.limits.accounts;
  const client = useQueryClient();
  const [forgetting, setForgetting] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // The accounts the owner folded or opened.
  const [folds, setFolds] = useState<Readonly<Record<string, boolean>>>({});
  // The account whose Forget waits on the confirmation.
  const [asking, setAsking] = useState<{ key: string; name: string } | null>(null);
  const combined = combinedWeekly(data);
  const forget = async (key: string) => {
    setForgetting(key);
    setFailed(null);
    try {
      client.setQueryData(planLimitsQuery.queryKey, await forgetPlanLimitsAccount(key));
    } catch {
      setFailed(key);
    } finally {
      setForgetting(null);
    }
  };
  return (
    <div className="grid gap-4">
      {combined && (
        <p data-plan-limits-combined={combined.percent} className="font-medium text-sm">
          {combined.text}
        </p>
      )}
      {accountsOf(data).map((a) => {
        const name = accountName(a);
        const open = folds[a.key] ?? (whole || !accountFolds(a, data.warnAt, data.now));
        const line = open ? null : accountLine(a, data.warnAt, data.now);
        return (
          <Collapsible
            key={a.key}
            open={open}
            onOpenChange={(on) => setFolds((all) => ({ ...all, [a.key]: on }))}
            asChild
          >
            <section
              aria-label={name}
              data-limit-account={a.key}
              data-active={a.active ? 'true' : undefined}
              className="grid gap-2"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="font-medium text-sm">
                  <FoldTrigger open={open}>{name}</FoldTrigger>
                </h3>
                {a.active && <Badge variant="secondary">{words.active}</Badge>}
                <span className="text-muted-foreground text-xs">
                  {readText(a.readAt, data.now)}
                  {a.source === 'file' && `, ${words.fromFile}`}
                </span>
                {line && <span className={cn('text-xs', FIGURE[line.tone])}>{line.text}</span>}
                {!a.active && !isPairedDevice() && (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="ml-auto"
                    aria-label={words.forgetLabel(name)}
                    disabled={forgetting !== null}
                    onClick={() => setAsking({ key: a.key, name })}
                  >
                    {words.forget}
                  </Button>
                )}
              </div>
              {failed === a.key && (
                <p role="alert" className="text-destructive text-xs">
                  {words.forgetFailed}
                </p>
              )}
              <CollapsibleContent>
                <LimitList rows={accountRows(a, data.warnAt, data.now)} />
              </CollapsibleContent>
            </section>
          </Collapsible>
        );
      })}
      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{words.forgetTitle(asking?.name ?? '')}</AlertDialogTitle>
            <AlertDialogDescription>
              {words.forgetQuestion(asking?.name ?? '')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{words.forgetCancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (asking) void forget(asking.key);
              }}
            >
              {words.forget}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
