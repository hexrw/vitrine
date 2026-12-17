// The mark of a session a routine started (docs/scheduling.md, "Routines"): on its board card and
// its Sessions row, a quiet repeat sign and the routine's name; its tooltip and accessible name say
// the routine and how its run stands, red when the run failed. The words: lib/routine-mark.ts.

import type { HostedRoutineMark } from '@shared/types';
import { Repeat } from 'lucide-react';
import { routineMark } from '@/lib/routine-mark';
import { cn } from '@/lib/utils';

export function RoutineMark({
  routine,
  className,
}: {
  /** Undefined from an older server or daemon that does not send it. */
  routine: HostedRoutineMark | null | undefined;
  className?: string;
}) {
  const mark = routineMark({ routine });
  if (!mark) return null;
  return (
    <span
      role="img"
      aria-label={mark.label}
      title={mark.label}
      data-routine-mark=""
      className={cn(
        'inline-flex min-w-0 max-w-40 shrink-0 items-center gap-1 text-muted-foreground text-xs',
        mark.failed && 'text-destructive',
        className,
      )}
    >
      <Repeat aria-hidden="true" className="size-3.5 shrink-0" />
      <span aria-hidden="true" className="truncate">
        {mark.short}
      </span>
    </span>
  );
}
