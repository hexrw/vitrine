// The Usage page's Plan limits (docs/usage.md, "Plan limits"): one line per window of the Claude
// plan: its name, a bar, its share used and when it resets; how old the read is, and a Refresh
// the server runs at most once per 5 minutes. Without figures it says why in plain words. With
// more than one account known: the weekly share across them on top, then a group per account,
// the active one first and marked, each other one with a Forget that asks first. It folds to one
// line, and starts so once every reading is stale.
import type { PlanLimitSeverity, PlanLimitsResponse } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, RotateCw } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { forgetPlanLimitsAccount, planLimitsQuery, refreshPlanLimits } from '@/api/queries';
import { GROUP, GROUP_HEADING, GROUP_NOTE } from '@/components/page-group';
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
  heldNote,
  type LimitRow,
  limitRows,
  limitsState,
  readText,
  severalAccounts,
  togetherLines,
} from '@/lib/plan-limits';
import { cn } from '@/lib/utils';

const BAR: Record<PlanLimitSeverity, string> = {
  normal: '[&_[data-slot=progress-indicator]]:bg-mark-quiet',
  warning: '[&_[data-slot=progress-indicator]]:bg-waiting-ink',
  critical: '[&_[data-slot=progress-indicator]]:bg-destructive',
};
const FIGURE: Record<PlanLimitSeverity, string> = {
  normal: 'text-muted-foreground',
  warning: 'font-semibold text-waiting-ink',
  critical: 'font-semibold text-destructive',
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
  const held = shown ? heldNote(shown) : null;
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
        className={cn('grid min-w-0 gap-1', className)}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id={id} className={GROUP_HEADING}>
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
              variant="ghost"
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
          <p id={`${id}-wait`} className="px-3 text-muted-foreground text-xs sm:text-right">
            {words.refreshWait(clockTime(waitUntil))}
          </p>
        )}
        {!data ? (
          <Skeleton className="h-10 w-full rounded-xl" />
        ) : state ? (
          <p className="card px-3 py-2.5 text-muted-foreground text-sm">{state}</p>
        ) : (
          <CollapsibleContent>
            {several && shown ? (
              <AccountGroups data={shown} whole={fold?.folded === true} />
            ) : (
              <LimitList rows={rows} />
            )}
          </CollapsibleContent>
        )}
        {shown && open && held && (
          <p className={GROUP_NOTE} data-plan-held="">
            {held}
          </p>
        )}
        {data?.limits && data.reason && data.reason !== 'off' && (
          <p className={GROUP_NOTE}>{words.lastFailed}</p>
        )}
      </section>
    </Collapsible>
  );
}

/** A heading that folds what is under it. */
function FoldTrigger({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <CollapsibleTrigger className="flex items-center gap-1 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring phone:min-h-11">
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

/**
 * The windows, a line each: name, bar, the share used, when it resets (its end cut by width). With a
 * forecast the reset begins the line under them, so that every window reads the same way.
 */
function LimitList({ rows }: { rows: LimitRow[] }) {
  const words = USAGE.limits;
  return (
    <ul className={GROUP}>
      {rows.map((r) => (
        <li
          key={r.key}
          data-limit-window={r.key}
          data-tone={r.tone}
          className="flex min-h-(--row-h) flex-wrap items-center gap-x-3 px-2 text-sm"
        >
          <span className="w-32 shrink-0 truncate" title={r.label}>
            {r.label}
          </span>
          <span className="relative flex w-[7.5rem] shrink-0 items-center">
            <Progress
              value={r.percent}
              aria-label={`${r.label}: ${words.used(r.percent)}`}
              className={cn('h-1 bg-fill-strong', BAR[r.tone])}
            />
            {r.even !== null && (
              // Where an even use would stand: a bar past it runs ahead.
              <span
                role="img"
                aria-label={words.even(r.even)}
                title={words.even(r.even)}
                data-limit-even={r.even}
                className="absolute h-2.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
                style={{ left: `${r.even}%` }}
              />
            )}
          </span>
          <span className={cn('w-9 shrink-0 text-right font-mono text-xs', FIGURE[r.tone])}>
            {r.percent}%
            {r.tone !== 'normal' && <span className="sr-only">, {words.tones[r.tone]}</span>}
          </span>
          {r.reset && !r.forecast && (
            <span className="min-w-0 truncate text-muted-foreground text-xs" title={r.reset}>
              {r.reset}
            </span>
          )}
          {r.forecast && (
            <p data-limit-forecast="" className="basis-full pb-1.5 text-muted-foreground text-xs">
              {r.reset && `${r.reset.charAt(0).toUpperCase()}${r.reset.slice(1)}. `}
              {r.forecast}
            </p>
          )}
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
    <div className="grid gap-2">
      {combined && (
        <p data-plan-limits-combined={combined.percent} className="px-3 text-sm">
          {combined.text}
        </p>
      )}
      {togetherLines(data).map((line) => (
        <p key={line} data-plan-limits-together="" className="px-3 text-muted-foreground text-xs">
          {line}
        </p>
      ))}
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
              className="grid"
            >
              <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1 px-3">
                <h3 className="text-sm">
                  <FoldTrigger open={open}>{name}</FoldTrigger>
                </h3>
                {a.active && <span className="font-semibold text-xs">{words.active}</span>}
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
                <p role="alert" className="px-3 text-destructive text-xs">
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
