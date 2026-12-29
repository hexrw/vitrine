// "Close older items…" in To do's menu: drops everything nobody changed in as many days as typed,
// after saying how many that is.
import type { TodoItem } from '@shared/types';
import { useId, useState } from 'react';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TODO_VIEW } from '@/lib/glossary-todo';

const DAY = 86_400_000;

export function CloseOlder({
  items,
  now,
  onDrop,
  onClose,
}: {
  items: readonly TodoItem[];
  now: number;
  /** Drops them, with Undo in the toast. */
  onDrop: (days: number) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [days, setDays] = useState('14');
  const n = Number(days);
  const valid = Number.isInteger(n) && n >= 1 && n <= 3650;
  const count = valid ? items.filter((i) => i.record.updatedAt < now - n * DAY).length : 0;
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Drop everything older?</AlertDialogTitle>
          <AlertDialogDescription>
            Open items nobody changed in this many days are dropped as no longer needed. They stay
            in {TODO_VIEW.closed} until they go for good, and can be reopened there.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor={id}>Not changed in</Label>
          <div className="flex items-center gap-2">
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={1}
              max={3650}
              value={days}
              aria-invalid={!valid}
              onChange={(event) => setDays(event.target.value)}
              className="h-8 w-24 text-right tabular-nums"
            />
            <span className="text-muted-foreground">days</span>
          </div>
          <p role="status" className="text-muted-foreground text-sm">
            {valid
              ? `${count} ${count === 1 ? 'item' : 'items'} would be dropped.`
              : 'Enter a whole number of days from 1 to 3,650.'}
          </p>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep them</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={!valid || count === 0}
            onClick={() => onDrop(n)}
          >
            Drop {count} {count === 1 ? 'item' : 'items'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
