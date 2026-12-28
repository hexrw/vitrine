// The Reviewer view's prompt audit (docs/improvements.md, "The prompt audit"): on or off with a
// link to its setting, the last audit with what it filed and cost and each folder's part, why none
// started by itself, and Audit now behind a confirm that names the most it may spend.
import type { PromptAuditStatus } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { Play, Settings } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useAuditNow } from '@/api/suggestions';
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
import { toastFailure } from '@/features/errors/toast-failure';
import { ago } from '@/lib/format';
import { AUDIT, DECIDE } from '@/lib/glossary-improvements';
import { auditAbout, auditBlocked, auditLines } from '@/lib/improvements';

export function AuditSection({
  audit,
  now,
  ask,
}: {
  audit: PromptAuditStatus;
  now: number;
  ask: boolean;
}) {
  const start = useAuditNow();
  // The palette's Audit now opens the page with the confirm open.
  const [confirm, setConfirm] = useState(ask);
  const lines = auditLines(audit);
  const blocked = auditBlocked(audit);
  const run = () =>
    start.mutate(undefined, {
      onSuccess: () => toast.success(AUDIT.started, { id: 'improve' }),
      onError: (error) => toastFailure(AUDIT.failed, error),
    });
  return (
    <section aria-label={AUDIT.title} data-prompt-audit="" className="grid gap-2">
      <h2 className="font-semibold text-muted-foreground text-sm">{AUDIT.title}</h2>
      <div className="grid gap-1">
        <p>
          {lines.state}{' '}
          <Link
            to="/settings"
            search={{ q: AUDIT.settingName }}
            className="inline-flex items-center gap-1 text-link no-underline hover:underline"
          >
            <Settings aria-hidden="true" className="size-3.5" />
            {AUDIT.setting}
          </Link>
        </p>
        {lines.running && <p>{AUDIT.running}</p>}
        {lines.last ? (
          <>
            <p data-audit-last="">
              {AUDIT.last(ago(lines.last.at, now))}: {lines.last.text}
              {lines.last.why ? `. ${lines.last.why}` : ''}
            </p>
            {lines.last.folders.length > 0 && (
              <ul className="text-muted-foreground">
                {lines.last.folders.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            )}
          </>
        ) : (
          !lines.running && <p className="text-muted-foreground">{AUDIT.none}</p>
        )}
        {lines.hold && (
          <p className="text-muted-foreground">
            {AUDIT.hold}: {DECIDE.holdAt(lines.hold.why, ago(lines.hold.at, now))}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          data-audit-now=""
          disabled={blocked !== null || start.isPending}
          onClick={() => setConfirm(true)}
        >
          <Play aria-hidden="true" />
          {AUDIT.now}
        </Button>
        {blocked && <span className="text-muted-foreground text-xs">{blocked}</span>}
      </div>
      <AlertDialog open={confirm && blocked === null} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{AUDIT.ask}</AlertDialogTitle>
            <AlertDialogDescription>{auditAbout(audit)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{DECIDE.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={run}>{AUDIT.now}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
