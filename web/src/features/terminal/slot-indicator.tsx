// The heavy slot in the Sessions page's bar: free, held (by whom) or kept, and how many wait; over
// an open session only its icon and count ("1/2"), the words in its name and tooltip.
// Opens a panel with the holder, the queue, the last day and the owner's controls; the panel is
// a chunk of its own, loaded when it first opens. A mark on a row says that session holds the
// slot or waits for it. Hidden while coordinating is off and nothing holds the slot.
import type { SlotResponse } from '@shared/types';
import { Weight } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { loadSlotPanel } from '@/lazy';
import { SLOT } from '@/lib/glossary-terminal';
import { type SlotRole, type SlotTone, slotCount, slotLook } from '@/lib/slot';
import { cn } from '@/lib/utils';

const SlotPanel = lazy(() => loadSlotPanel().then((m) => ({ default: m.SlotPanel })));

const ICON: Record<SlotTone, string> = {
  off: '',
  free: 'text-muted-foreground',
  held: 'text-mark-busy',
  kept: 'text-primary',
};

export function SlotIndicator({
  view,
  now,
  compact = false,
}: {
  view: SlotResponse | undefined;
  now: number;
  /** In an open session's bar: the icon and the count, quiet, as it is about the machine. */
  compact?: boolean;
}) {
  const look = slotLook(view, now);
  if (look.tone === 'off' || !view) return null;
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant={compact ? 'ghost' : 'outline'}
              size="sm"
              data-slot-indicator={look.tone}
              aria-label={look.long}
              // Preloads the panel while the pointer is on its way.
              onPointerEnter={() => void loadSlotPanel()}
              className={cn(
                'max-w-[18rem] gap-1.5 pointer-coarse:h-11 pointer-coarse:min-w-11',
                compact && 'shrink-0 text-muted-foreground tabular-nums',
              )}
            >
              <Weight aria-hidden="true" className={compact ? undefined : ICON[look.tone]} />
              <span className="truncate max-md:hidden">
                {compact ? slotCount(view) : look.short}
              </span>
              {look.waiting > 0 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1 font-semibold text-[0.6875rem] tabular-nums',
                    compact ? 'bg-fill text-foreground' : 'bg-waiting-wash text-waiting-ink',
                  )}
                >
                  {look.waiting}
                </span>
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        {/* What it is, in plain words: "slot" says nothing to someone new. */}
        <TooltipContent className="max-w-72">
          <p>{look.long}</p>
          <p>{SLOT.about}</p>
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        collisionPadding={8}
        className="max-h-[min(36rem,calc(100dvh-5rem))] w-[min(23rem,calc(100vw-1rem))] overflow-y-auto p-0"
      >
        <Suspense
          fallback={
            <div role="status" aria-label="Loading" className="grid gap-2 p-4">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-16" />
            </div>
          }
        >
          <SlotPanel view={view} now={now} />
        </Suspense>
      </PopoverContent>
    </Popover>
  );
}

/** A row's mark: this session holds the slot, or waits for it (its place in line). */
export function SlotRowMark({ role }: { role: SlotRole }) {
  if (!role) return null;
  const holds = role.role === 'holds';
  const long = holds ? SLOT.rowHoldsLong : SLOT.rowWaitsLong(role.place);
  return (
    <span
      title={`${long}\n${SLOT.about}`}
      data-slot-role={role.role}
      className={cn(
        'inline-flex h-4 shrink-0 items-center gap-0.5 rounded-full px-1.5 font-semibold text-xs leading-none',
        holds ? 'bg-fill text-foreground' : 'bg-waiting-wash text-waiting-ink',
      )}
    >
      <Weight aria-hidden="true" className={cn('size-3', holds && 'text-mark-busy')} />
      <span aria-hidden="true">{holds ? SLOT.rowHolds : SLOT.rowWaits(role.place)}</span>
      <span className="sr-only">{long}</span>
    </span>
  );
}
