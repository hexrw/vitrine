// The Improvements page's Reviewer view (docs/improvements.md, "What the status says"): on or off
// with a link to its setting, what waits, the run going, the week's use against its caps, why the
// last sweep started nothing, the last runs with their outcome, verdicts and cost, and Review now
// behind a confirm that names one run's cap; then the prompt audit (audit-section.tsx).
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Play, Settings } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { improveStatusQuery, useReviewNow } from '@/api/suggestions';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { toastFailure } from '@/features/errors/toast-failure';
import { ago, clockTime } from '@/lib/format';
import { DECIDE } from '@/lib/glossary-improvements';
import { reviewAbout, reviewBlocked, reviewerLines, reviewerRun } from '@/lib/improvements';
import { AuditSection } from './audit-section';

export function ReviewerPanel({
  now,
  ask,
}: {
  now: number;
  /** The confirm to open with: Review now's or Audit now's. */
  ask?: 'review' | 'audit' | null;
}) {
  const query = useQuery(improveStatusQuery);
  const review = useReviewNow();
  // The palette's Review now opens the page with the confirm open.
  const [confirm, setConfirm] = useState(ask === 'review');
  const status = query.data;
  if (query.isError) return <p className="mt-2 text-destructive text-sm">{DECIDE.statusFailed}</p>;
  if (!status) return null;
  const lines = reviewerLines(status);
  const blocked = reviewBlocked(status);
  const start = () =>
    review.mutate(undefined, {
      onSuccess: () => toast.success(DECIDE.reviewStarted, { id: 'improve' }),
      onError: (error) => toastFailure(DECIDE.reviewFailed, error),
    });
  return (
    <div data-reviewer="" className="mt-2 grid max-w-[80ch] gap-4 text-sm">
      <div className="grid gap-1">
        <p data-reviewer-on={lines.on ? 'true' : 'false'}>
          {lines.state}{' '}
          <Link
            to="/settings"
            search={{ q: DECIDE.settingName }}
            className="inline-flex items-center gap-1 text-link no-underline hover:underline"
          >
            <Settings aria-hidden="true" className="size-3.5" />
            {DECIDE.setting}
          </Link>
        </p>
        <p className="text-muted-foreground">
          {lines.waiting}
          {status.oldestWaitingAt ? `, ${DECIDE.oldest(ago(status.oldestWaitingAt, now))}` : ''}
        </p>
        {status.running && <p>{DECIDE.running}</p>}
        {lines.week && <p className="text-muted-foreground">{lines.week}</p>}
        {lines.hold && (
          <p data-reviewer-hold="">
            <span className="text-muted-foreground">{DECIDE.hold}: </span>
            {lines.hold.reason}. {DECIDE.holdAt(lines.hold.why, ago(lines.hold.at, now))}
          </p>
        )}
        {status.nextSweepAt && lines.on && (
          <p className="text-muted-foreground text-xs">
            {DECIDE.nextSweep(clockTime(status.nextSweepAt))}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          data-review-now=""
          disabled={blocked !== null || review.isPending}
          onClick={() => setConfirm(true)}
        >
          <Play aria-hidden="true" />
          {DECIDE.reviewNow}
        </Button>
        {blocked && <span className="text-muted-foreground text-xs">{blocked}</span>}
      </div>
      <AlertDialog open={confirm && blocked === null} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{DECIDE.reviewAsk}</AlertDialogTitle>
            <AlertDialogDescription>{reviewAbout(status)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{DECIDE.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={start}>{DECIDE.reviewNow}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {status.audit && <AuditSection audit={status.audit} now={now} ask={ask === 'audit'} />}

      <section aria-label={DECIDE.runs} className="grid gap-2">
        <h2 className="type-section">{DECIDE.runs}</h2>
        {status.runs.length === 0 ? (
          <p className="text-muted-foreground">{DECIDE.noRuns}</p>
        ) : (
          <div className="grouped page-table">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{DECIDE.run.when}</TableHead>
                  <TableHead>{DECIDE.run.trigger}</TableHead>
                  <TableHead>{DECIDE.run.outcome}</TableHead>
                  <TableHead>{DECIDE.run.verdicts}</TableHead>
                  <TableHead className="text-right">{DECIDE.run.cost}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {status.runs.map(reviewerRun).map((r) => (
                  <TableRow key={r.id} data-run={r.id}>
                    <TableCell>{ago(r.at, now)}</TableCell>
                    <TableCell>{r.by}</TableCell>
                    <TableCell title={r.why ?? undefined}>{r.outcome}</TableCell>
                    <TableCell className="tabular-nums">{r.verdicts}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.cost}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}
