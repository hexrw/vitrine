// The Improvements page's Rules view (docs/improvements.md, "Closing the loop"): the prune's state
// with Prune now behind a confirm, each instruction file against its size budget (a plain bar and
// a warning at 90%), the rules the loop added with their age, recurrence, cost and review date,
// and the rules sessions broke. Shown whether or not pruning is on: only Prune now needs it.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Scissors, Settings } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { improveRulesQuery, improveStatusQuery, usePruneNow } from '@/api/suggestions';
import { GROUP_ROWS } from '@/components/group-list';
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
import { Progress } from '@/components/ui/progress';
import { toastFailure } from '@/features/errors/toast-failure';
import { ago } from '@/lib/format';
import { DECIDE, RULES } from '@/lib/glossary-improvements';
import { budgetLine, dollars, pruneLines, ruleRow } from '@/lib/improvements';
import { cn } from '@/lib/utils';

export function RulesView({ now, ask }: { now: number; ask?: boolean }) {
  const query = useQuery(improveRulesQuery);
  const status = useQuery(improveStatusQuery).data;
  const prune = usePruneNow();
  // The palette's Prune now opens the page with the confirm open.
  const [confirm, setConfirm] = useState(ask === true);
  const data = query.data;
  if (query.isError) return <p className="mt-2 text-destructive text-sm">{RULES.loadFailed}</p>;
  if (!data) return null;
  const blocked = data.prune.blocked ?? null;
  const start = () =>
    prune.mutate(undefined, {
      onSuccess: () => toast.success(RULES.pruneStarted, { id: 'improve' }),
      onError: (error) => toastFailure(RULES.pruneFailed, error),
    });
  return (
    <div data-rules="" className="mt-2 grid max-w-[80ch] gap-5 text-sm">
      <p className="text-muted-foreground">{RULES.about}</p>

      <section aria-label={RULES.prune} className="grid gap-2">
        <h2 className="type-section">{RULES.prune}</h2>
        {pruneLines(data.prune, now).map((line, i) => (
          <p key={line} data-prune-line={i}>
            {line}
            {i === 0 && (
              <>
                {' '}
                <Link
                  to="/settings"
                  search={{ q: RULES.pruneSettingName }}
                  className="inline-flex items-center gap-1 text-link no-underline hover:underline"
                >
                  <Settings aria-hidden="true" className="size-3.5" />
                  {RULES.pruneSetting}
                </Link>
              </>
            )}
          </p>
        ))}
        {data.prune.lastAt ? (
          <p className="text-muted-foreground text-xs">
            {RULES.lastPrune(ago(data.prune.lastAt, now))}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            data-prune-now=""
            disabled={blocked !== null || prune.isPending}
            onClick={() => setConfirm(true)}
          >
            <Scissors aria-hidden="true" />
            {RULES.pruneNow}
          </Button>
          {blocked && (
            <span data-prune-blocked="" className="text-muted-foreground text-xs">
              {blocked}
            </span>
          )}
        </div>
        <AlertDialog open={confirm && blocked === null} onOpenChange={setConfirm}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{RULES.pruneAsk}</AlertDialogTitle>
              <AlertDialogDescription>
                {RULES.pruneAbout(data.prune.due, dollars(status?.caps?.runUsd ?? 1.5))}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{DECIDE.cancel}</AlertDialogCancel>
              <AlertDialogAction onClick={start}>{RULES.pruneNow}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>

      <section aria-label={RULES.files} className="grid gap-3">
        <h2 className="type-section">{RULES.files}</h2>
        {data.files.map(budgetLine).map((f) => (
          <div
            key={f.key}
            data-budget={f.label}
            data-warn={f.warn ? 'true' : 'false'}
            className="grid gap-1"
          >
            <p>
              {f.label}
              {f.path && (
                <span className="break-all font-mono text-muted-foreground text-xs"> {f.path}</span>
              )}
            </p>
            <Progress
              value={f.value}
              aria-label={f.label}
              className={cn(
                'h-1 bg-fill-strong [&_[data-slot=progress-indicator]]:bg-mark-quiet',
                f.warn && '[&_[data-slot=progress-indicator]]:bg-destructive',
              )}
            />
            <p className="text-muted-foreground text-xs tabular-nums">{f.words}</p>
            {f.warn && (
              <p data-budget-warn="" className="text-destructive text-xs">
                {RULES.near}
              </p>
            )}
          </div>
        ))}
        <p className="text-muted-foreground text-xs">{RULES.costNote}</p>
      </section>

      <section aria-label={RULES.rules} className="grid gap-2">
        <h2 className="type-section">{RULES.rules}</h2>
        {data.rules.length === 0 ? (
          <p className="text-muted-foreground">{RULES.none}</p>
        ) : (
          // No mark leads these, so their hairlines start at the words, on the sheet's edge.
          <ul className={cn(GROUP_ROWS, '[--list-indent:var(--session-pad)]')}>
            {data.rules
              .map((e) => ruleRow(e, now, ago(e.appliedAt, now)))
              .map((r) => (
                <li key={r.id} data-rule={r.id} className="grid gap-1 px-(--session-pad) py-2">
                  <p className="whitespace-pre-wrap break-words font-mono text-xs">{r.text}</p>
                  <p className="break-all text-muted-foreground text-xs">{r.where}</p>
                  <p className={cn('text-xs', r.due && 'text-foreground')}>{r.facts.join(' · ')}</p>
                </li>
              ))}
          </ul>
        )}
      </section>

      {data.notFollowed.length > 0 && (
        <section aria-label={RULES.brokenRules} className="grid gap-2">
          <h2 className="type-section">{RULES.brokenRules}</h2>
          <p className="text-muted-foreground text-xs">{RULES.brokenAbout}</p>
          <ul className="grid gap-1">
            {data.notFollowed.map((n) => (
              <li key={n.rule} data-broken={n.rule} className="text-xs">
                <span className="break-all font-mono">{n.rule}</span>
                <span className="text-muted-foreground"> · {RULES.broken(n.count)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
