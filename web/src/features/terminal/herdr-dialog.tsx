// Bringing sessions over from herdr: what `vitrine session import-herdr` would add, chosen one
// by one, imported as sleeping sessions. herdr is only read.
import type { HerdrImportRow } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useId, useState } from 'react';
import { toast } from 'sonner';
import { herdrPlanQuery, useImportHerdr } from '@/api/hosted';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { TERMINAL } from '@/lib/glossary-terminal';
import { shortPath } from '@/lib/hosted';
import { cn } from '@/lib/utils';
import { whereFull } from '@/lib/where-running';

export function HerdrDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{TERMINAL.importHerdr}</DialogTitle>
          <DialogDescription>{TERMINAL.herdrDescription}</DialogDescription>
        </DialogHeader>
        {open && <HerdrForm onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function HerdrForm({ onDone }: { onDone: () => void }) {
  const plan = useQuery(herdrPlanQuery);
  const importer = useImportHerdr();
  const rows = plan.data?.rows ?? [];
  const addable = rows.filter((r) => r.action === 'add');
  // Nothing is chosen to start with: each pane still runs in herdr, and one click should not
  // bring them all over.
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (pane: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(pane);
    else next.delete(pane);
    setPicked(next);
  };

  const run = () =>
    importer.mutate(
      { panes: [...picked] },
      {
        onSuccess: (result) => {
          const made = result.rows.filter((r) => r.id).length;
          toast.success(TERMINAL.herdrImported(made));
          onDone();
        },
      },
    );

  const panes = rows.filter((r) => r.action !== 'no Claude session');
  let body: ReactNode;
  if (plan.isPending) {
    body = (
      <div role="status" aria-label={TERMINAL.herdrLoading} className="grid gap-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-14 rounded-xl" />
        ))}
      </div>
    );
  } else if (plan.error || plan.data?.available === false) {
    body = (
      <p role="alert" className="rounded-xl bg-fill/60 px-4 py-3 text-sm">
        <span className="font-medium">{TERMINAL.herdrUnavailable}</span>
        <span className="block text-muted-foreground">
          {plan.error?.message ?? plan.data?.error}
        </span>
      </p>
    );
  } else if (panes.length === 0) {
    body = <p className="text-muted-foreground">{TERMINAL.herdrNone}</p>;
  } else {
    body = (
      <div className="grid gap-2">
        {addable.length > 0 && (
          <div className="flex items-center justify-between gap-3 text-sm">
            <p className="text-muted-foreground">
              {TERMINAL.herdrChosen(picked.size, addable.length)}
            </p>
            <div className="flex gap-1">
              <Button
                variant="ghost"
                size="sm"
                disabled={picked.size === addable.length}
                onClick={() => setPicked(new Set(addable.map((r) => r.paneId)))}
              >
                {TERMINAL.selectAll}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={picked.size === 0}
                onClick={() => setPicked(new Set())}
              >
                {TERMINAL.selectNone}
              </Button>
            </div>
          </div>
        )}
        <ul className="grid gap-px overflow-hidden rounded-xl border bg-border">
          {panes.map((row) => (
            <PaneRow
              key={row.paneId}
              row={row}
              checked={picked.has(row.paneId)}
              onChange={(on) => toggle(row.paneId, on)}
            />
          ))}
        </ul>
      </div>
    );
  }

  return (
    <>
      {body}
      {importer.error && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-destructive text-sm">
          {importer.error.message}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {TERMINAL.cancel}
        </Button>
        <Button disabled={picked.size === 0 || importer.isPending} onClick={run}>
          {importer.isPending && <Spinner />}
          {TERMINAL.herdrImport(picked.size)}
        </Button>
      </DialogFooter>
    </>
  );
}

function PaneRow({
  row,
  checked,
  onChange,
}: {
  row: HerdrImportRow;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  const can = row.action === 'add';
  const reason = row.action === 'add' ? null : TERMINAL.herdrReason[row.action];
  return (
    <li className={cn('flex items-start gap-3 bg-card px-4 py-3', !can && 'opacity-70')}>
      <Checkbox
        id={id}
        checked={can && checked}
        disabled={!can}
        onCheckedChange={(on) => onChange(on === true)}
        className="mt-0.5"
      />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <Label htmlFor={id} className="truncate font-medium">
          {row.title}
        </Label>
        <p className="truncate text-muted-foreground text-xs">
          {row.cwd ? shortPath(row.cwd) : '—'}
          {row.claudeSessionId && (
            <span className="font-mono"> · {row.claudeSessionId.slice(0, 8)}</span>
          )}
        </p>
        {reason && <p className="text-muted-foreground text-xs">{reason}</p>}
        {can && row.live && (
          <p className="text-waiting-ink text-xs">{TERMINAL.herdrLive(whereFull(row.liveWhere))}</p>
        )}
      </div>
      <span className="shrink-0 text-muted-foreground text-xs">{row.paneId}</span>
    </li>
  );
}
