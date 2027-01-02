// The Scheduled block of a session's page (docs/scheduling.md): first the sleep or the archive it
// asked for itself and waits for its turn to end (docs/sessions.md, "A session ends itself"), with
// Cancel; then each wake-up the session asked for
// and still has pending, with its time (or what it waits for, until when, and what the last look
// saw), its note, who set it and when, how it will wake and what
// that will re-read, and its two actions as visible buttons: Wake now and Cancel. Under them, its
// carry-ons after the Mac slept: a held one's words with its Carry on button, and those typed in
// the last week. Nothing when it has none. The wake-ups' actions are in the session's menus and the
// palette on the Sessions page too.
import type { CarryOnView, SelfControlView, WakeUpView } from '@shared/types';
import { Archive, Moon, MoonStar } from 'lucide-react';
import { toast } from 'sonner';
import { useCancelSelfControl, useWakeUpAction } from '@/api/lifecycle';
import { GROUP, GROUP_HEADING } from '@/components/page-group';
import { Button } from '@/components/ui/button';
import { useNow } from '@/hooks/use-now';
import { carryOnLine } from '@/lib/after-sleep';
import { ago, clockTime } from '@/lib/format';
import { AFTER_SLEEP, SELF_CONTROL, WAKE_UP } from '@/lib/glossary-terminal';
import { selfControlLine } from '@/lib/self-control';
import { cn } from '@/lib/utils';
import {
  costSentence,
  inWords,
  lastLook,
  limitWords,
  stateWords,
  waitWords,
  wakeUpActs,
  whenWords,
  wokenWords,
} from '@/lib/wake-ups';
import { useCarryOnAction } from './use-carry-on';

/** One of them: its words, and what can be done with it under them. */
const ITEM = 'grid min-w-0 gap-1 px-3 py-2.5';
/** 44 px to a finger. */
const TOUCH = 'pointer-coarse:min-h-11';

export function ScheduledBlock({
  selfControl,
  wakeUps,
  carryOns,
}: {
  selfControl?: SelfControlView | null | undefined;
  wakeUps: readonly WakeUpView[] | undefined;
  carryOns?: readonly CarryOnView[] | undefined;
}) {
  const now = useNow();
  const act = useWakeUpAction();
  const carry = useCarryOnAction();
  const undo = useCancelSelfControl();
  const wakes = wakeUps ?? [];
  const carried = carryOns ?? [];
  if (!selfControl && wakes.length === 0 && carried.length === 0) return null;
  const carryOn = (c: CarryOnView) => carry.run(c.id);
  const cancelSelf = (asked: SelfControlView) =>
    undo.mutate(asked.id, {
      onSuccess: () => toast.success(SELF_CONTROL.cancelled[asked.action]),
      onError: (error) => toast.error(`${SELF_CONTROL.failed}: ${error.message}`),
    });
  const run = (w: WakeUpView, action: 'now' | 'cancel') =>
    act.mutate(
      { id: w.id, action },
      {
        onSuccess: () => toast.success(action === 'now' ? wokenWords(w) : WAKE_UP.cancelled),
        onError: (error) => toast.error(`${WAKE_UP.failed}: ${error.message}`),
      },
    );
  return (
    <section aria-labelledby="session-scheduled" className="mt-4 min-w-0">
      <h2 id="session-scheduled" className={GROUP_HEADING}>
        {WAKE_UP.scheduled}
      </h2>
      <ul className={GROUP}>
        {selfControl && (
          <li data-self-control={selfControl.action} className={ITEM}>
            <p className="flex items-start gap-2 text-sm">
              {selfControl.action === 'archive' ? (
                <Archive aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              ) : (
                <Moon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              )}
              <span className="font-semibold">{selfControlLine(selfControl)}</span>
            </p>
            <p className="text-muted-foreground text-xs">
              {SELF_CONTROL.asked(ago(selfControl.at, now))} · {SELF_CONTROL.note}
            </p>
            <div className="mt-1 flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className={TOUCH}
                disabled={undo.isPending}
                onClick={() => cancelSelf(selfControl)}
              >
                {SELF_CONTROL.cancel[selfControl.action]}
              </Button>
            </div>
          </li>
        )}
        {[...wakes]
          .sort((a, b) => a.at - b.at)
          .map((w) => {
            const state = stateWords(w, now);
            const acts = wakeUpActs(w, now);
            const waits = waitWords(w, now);
            const seen = lastLook(w, now);
            return (
              <li key={w.id} data-wake-up={w.id} className={ITEM}>
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="wrap-anywhere font-semibold tabular-nums">
                    {waits ?? (w.limit ? limitWords(w, now) : WAKE_UP.wakes(whenWords(w.at, now)))}
                  </span>
                  <span className="text-muted-foreground">
                    {w.limit
                      ? inWords(w.at, now)
                      : [
                          inWords(w.at, now),
                          WAKE_UP.as[w.as] ?? WAKE_UP.as.same,
                          w.chain > 0 ? WAKE_UP.chain(w.chain) : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                  </span>
                </p>
                {state && (
                  <p className={cn('text-sm', w.state !== 'active' && 'text-waiting-ink')}>
                    {state}
                  </p>
                )}
                {w.waits?.command && (
                  <p className="text-muted-foreground text-xs">
                    {WAKE_UP.waitCheck}{' '}
                    <code className="wrap-anywhere font-mono">{w.waits.command}</code>
                  </p>
                )}
                {seen && (
                  <p className="wrap-anywhere whitespace-pre-line text-muted-foreground text-xs">
                    {seen}
                  </p>
                )}
                <p className="text-sm">“{w.note}”</p>
                <p className="text-muted-foreground text-xs">
                  {[
                    w.limit
                      ? WAKE_UP.limit.setBy(ago(w.setAt, now))
                      : WAKE_UP.setBy(w.setBy, ago(w.setAt, now)),
                    waits ? WAKE_UP.waitNote : null,
                    costSentence(w),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <div className="mt-1 flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className={TOUCH}
                    onClick={() => run(w, 'now')}
                  >
                    {acts.now}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={TOUCH}
                    onClick={() => run(w, 'cancel')}
                  >
                    {waits || w.limit || w.as === 'start' ? acts.cancel : WAKE_UP.cancelName}
                  </Button>
                </div>
              </li>
            );
          })}
        {carried.map((c) => (
          <li key={c.id} data-carry-on={c.id} data-state={c.state} className={ITEM}>
            <p
              className={cn(
                'flex items-start gap-2 text-sm',
                c.state === 'done' && 'text-muted-foreground',
              )}
            >
              <MoonStar aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>{carryOnLine(c, clockTime)}</span>
            </p>
            {c.state === 'held' && (
              <div className="mt-1 flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className={TOUCH}
                  title={AFTER_SLEEP.carryOnNote}
                  disabled={carry.pending}
                  onClick={() => carryOn(c)}
                >
                  {AFTER_SLEEP.carryOn}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
