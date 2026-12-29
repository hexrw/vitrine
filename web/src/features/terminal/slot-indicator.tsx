// The heavy slot on the rail's foot (components/app-sidebar.tsx): its mark and how many are held
// ("2/2"), only while someone holds it or waits for it; asked for from the rail's More it shows too,
// its panel open. The panel has the holder, the queue, the last day and the owner's controls; it is
// a chunk of its own, loaded when it first opens. A session that holds the slot or waits for it
// says so in its row's details (lib/session-row.ts).
import { useQuery } from '@tanstack/react-query';
import { Weight } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { slotQuery } from '@/api/slot';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useNow } from '@/hooks/use-now';
import { loadSlotPanel } from '@/lazy';
import { SLOT } from '@/lib/glossary-terminal';
import { slotCount, slotLook } from '@/lib/slot';
import { cn } from '@/lib/utils';

const SlotPanel = lazy(() => loadSlotPanel().then((m) => ({ default: m.SlotPanel })));

export default function RailSlot({
  asked,
  onAsked,
  className,
}: {
  /** Chosen in More: shown, its panel open, whoever holds it. */
  asked: boolean;
  onAsked: (asked: boolean) => void;
  className?: string;
}) {
  const view = useQuery({ ...slotQuery, retry: false }).data;
  const now = useNow();
  const [open, setOpen] = useState(false);
  const look = slotLook(view, now);
  const taken = look.tone === 'held' || look.tone === 'kept' || look.waiting > 0;
  if (!view || !(taken || asked || open)) return null;
  return (
    <li className="flex">
      <Popover
        open={open || asked}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) onAsked(false);
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button
                type="button"
                data-slot-indicator={look.tone}
                aria-label={look.long || SLOT.name}
                // Preloads the panel while the pointer is on its way.
                onPointerEnter={() => void loadSlotPanel()}
                className={cn(className, 'h-[2.5rem] flex-col gap-0.5')}
              >
                <Weight aria-hidden="true" />
                <span className="font-mono text-[0.6875rem] leading-none tabular-nums">
                  {slotCount(view)}
                </span>
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          {/* What it is, in plain words: "slot" says nothing to someone new. */}
          <TooltipContent side="right" className="max-w-72">
            <p>{look.long}</p>
            <p>{SLOT.about}</p>
          </TooltipContent>
        </Tooltip>
        <PopoverContent
          side="right"
          align="end"
          collisionPadding={8}
          // More hands the focus back to its button as it closes, which is no reason to close.
          onFocusOutside={(event) => event.preventDefault()}
          className="max-h-[min(36rem,calc(100dvh-1rem))] w-[min(23rem,calc(100vw-1rem))] overflow-y-auto p-0"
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
    </li>
  );
}
