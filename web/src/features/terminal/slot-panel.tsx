// The heavy slot's panel, opened from the Sessions page's bar: who holds it and since when, kept
// or not, the owner's Release (asked again in place, since it stops processes) and Keep or
// Unkeep; then who waits, in order; then the last day. Loaded on demand (src/lazy.ts).
import type { SlotHolder, SlotResponse } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { ChevronDown, Pin, PinOff, Square } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useSlotAction } from '@/api/slot';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { clockTime } from '@/lib/format';
import { SLOT } from '@/lib/glossary-terminal';
import { historyLine, holderFacts, keptWords, limitWords, spanWords } from '@/lib/slot';
import { TOUCH_ITEM } from './touch';

const HEADING = 'font-medium text-muted-foreground text-xs';

function SessionLink({
  session,
  hosted,
  name,
}: {
  session: string;
  hosted: string | null;
  name: string;
}) {
  const className =
    'min-w-0 truncate font-medium text-foreground underline-offset-2 hover:underline focus-visible:underline';
  return hosted ? (
    <Link to="/sessions/{-$id}" params={{ id: hosted }} className={className}>
      {name}
    </Link>
  ) : (
    <Link to="/s/$id" params={{ id: session }} className={className}>
      {name}
    </Link>
  );
}

function Holder({ holder, now }: { holder: SlotHolder; now: number }) {
  const action = useSlotAction();
  const [asking, setAsking] = useState(false);
  const kept = keptWords(holder);
  const fail = (error: Error) => toast.error(SLOT.failed, { description: error.message });
  return (
    <div className="grid gap-2">
      <div className="grid gap-0.5">
        <SessionLink session={holder.session} hosted={holder.hosted} name={holder.name} />
        <p className="text-muted-foreground text-xs">{holderFacts(holder, now)}</p>
        {holder.command && (
          <code
            className="mt-1 block truncate rounded-md bg-fill px-2 py-1 text-[0.75rem]"
            title={holder.command}
          >
            {holder.command}
          </code>
        )}
        {kept && <p className="mt-1 font-medium text-primary text-xs">{kept}</p>}
      </div>
      {asking ? (
        <fieldset className="grid gap-2 rounded-xl bg-fill/70 p-3">
          <legend className="float-left font-medium">{SLOT.releaseAsk}</legend>
          <p className="text-muted-foreground text-xs">
            {SLOT.releaseStops(holder.processes)} {SLOT.releaseNext}
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="destructive"
              autoFocus
              disabled={action.isPending}
              className="pointer-coarse:h-11"
              onClick={() =>
                action.mutate(
                  { action: 'release' },
                  {
                    onSuccess: () => {
                      setAsking(false);
                      toast.success(SLOT.releaseDone(holder.name));
                    },
                    onError: fail,
                  },
                )
              }
            >
              {SLOT.release}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="pointer-coarse:h-11"
              onClick={() => setAsking(false)}
            >
              {SLOT.cancel}
            </Button>
          </div>
        </fieldset>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            className="pointer-coarse:h-11"
            onClick={() => setAsking(true)}
          >
            <Square aria-hidden="true" /> {SLOT.release}
          </Button>
          {kept ? (
            <Button
              size="sm"
              variant="outline"
              className="pointer-coarse:h-11"
              disabled={action.isPending}
              onClick={() =>
                action.mutate(
                  { action: 'unkeep' },
                  { onSuccess: () => toast.success(SLOT.unkeptDone), onError: fail },
                )
              }
            >
              <PinOff aria-hidden="true" /> {SLOT.unkeep}
            </Button>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="sm"
                  variant="outline"
                  className="pointer-coarse:h-11"
                  disabled={action.isPending}
                  title={SLOT.keepHint}
                >
                  <Pin aria-hidden="true" /> {SLOT.keep}
                  <ChevronDown aria-hidden="true" className="opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-44">
                {([2, 4, null] as const).map((hours) => (
                  <DropdownMenuItem
                    key={String(hours)}
                    className={TOUCH_ITEM}
                    onSelect={() =>
                      action.mutate(
                        { action: 'keep', minutes: hours === null ? null : hours * 60 },
                        { onSuccess: () => toast.success(SLOT.keptDone), onError: fail },
                      )
                    }
                  >
                    {hours === null ? SLOT.keepForever : SLOT.keepFor(hours)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
    </div>
  );
}

export function SlotPanel({ view, now }: { view: SlotResponse; now: number }) {
  return (
    <div className="grid text-sm" data-slot-panel="">
      <div className="px-4 pt-3.5 pb-3">
        <h2 className="font-semibold text-[0.9375rem]">{SLOT.name}</h2>
        <p className="mt-0.5 text-muted-foreground text-xs">
          {view.enabled ? SLOT.about : SLOT.off}
        </p>
      </div>
      <section aria-label={SLOT.holder} className="border-t px-4 py-3">
        {view.holder ? (
          <Holder holder={view.holder} now={now} />
        ) : (
          <p className="text-muted-foreground">{SLOT.freeBody}</p>
        )}
      </section>
      <section aria-labelledby="slot-queue" className="border-t px-4 py-3">
        <h3 id="slot-queue" className={HEADING}>
          {SLOT.queue}
        </h3>
        {view.queue.length === 0 ? (
          <p className="mt-1 text-muted-foreground">{SLOT.queueEmpty}</p>
        ) : (
          <ol className="mt-1.5 grid gap-1.5">
            {view.queue.map((w, i) => (
              <li key={w.session} className="flex min-w-0 items-baseline gap-2">
                <span className="w-4 shrink-0 text-right text-muted-foreground text-xs tabular-nums">
                  {i + 1}
                </span>
                <SessionLink session={w.session} hosted={w.hosted} name={w.name} />
                <span className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums">
                  {spanWords(now - w.since)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section aria-labelledby="slot-history" className="border-t px-4 py-3">
        <h3 id="slot-history" className={HEADING}>
          {SLOT.history}
        </h3>
        {view.history.length === 0 ? (
          <p className="mt-1 text-muted-foreground">{SLOT.historyEmpty}</p>
        ) : (
          <ol className="mt-1.5 grid gap-1 md:max-h-44 md:overflow-y-auto md:pr-1">
            {view.history.map((e) => (
              <li key={e.id} className="flex gap-2 text-xs leading-5">
                <time
                  dateTime={new Date(e.at).toISOString()}
                  className="w-16 shrink-0 text-muted-foreground tabular-nums"
                >
                  {clockTime(e.at)}
                </time>
                <span className="min-w-0">{historyLine(e)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
      <p className="border-t px-4 py-3 text-muted-foreground text-xs">{limitWords(view)}</p>
    </div>
  );
}
