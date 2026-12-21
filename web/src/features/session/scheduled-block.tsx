// The Scheduled block of a session's page (docs/scheduling.md): each wake-up the session asked for
// and still has pending, with its time, its note, who set it and when, how it will wake and what
// that will re-read, and its two actions as visible buttons: Wake now and Cancel. Under them, its
// carry-ons after the Mac slept: a held one's words with its Carry on button, and those typed in
// the last week. Nothing when it has none. The wake-ups' actions are in the session's menus and the
// palette on the Sessions page too.
import type { CarryOnView, WakeUpView } from '@shared/types';
import { AlarmClock, MoonStar } from 'lucide-react';
import { toast } from 'sonner';
import { useCarryOn, useWakeUpAction } from '@/api/lifecycle';
import { Button } from '@/components/ui/button';
import { useNow } from '@/hooks/use-now';
import { carryOnLine } from '@/lib/after-sleep';
import { ago, clockTime } from '@/lib/format';
import { AFTER_SLEEP, WAKE_UP } from '@/lib/glossary-terminal';
import { cn } from '@/lib/utils';
import { costSentence, inWords, stateWords, whenWords } from '@/lib/wake-ups';

export function ScheduledBlock({
  wakeUps,
  carryOns,
}: {
  wakeUps: readonly WakeUpView[] | undefined;
  carryOns?: readonly CarryOnView[] | undefined;
}) {
  const now = useNow();
  const act = useWakeUpAction();
  const carry = useCarryOn();
  const wakes = wakeUps ?? [];
  const carried = carryOns ?? [];
  if (wakes.length === 0 && carried.length === 0) return null;
  const carryOn = (c: CarryOnView) =>
    carry.mutate(c.id, {
      onSuccess: () => toast.success(AFTER_SLEEP.carriedOn),
      onError: (error) => toast.error(`${AFTER_SLEEP.failed}: ${error.message}`),
    });
  const run = (w: WakeUpView, action: 'now' | 'cancel') =>
    act.mutate(
      { id: w.id, action },
      {
        onSuccess: () => toast.success(action === 'now' ? WAKE_UP.woken : WAKE_UP.cancelled),
        onError: (error) => toast.error(`${WAKE_UP.failed}: ${error.message}`),
      },
    );
  return (
    <section
      aria-labelledby="session-scheduled"
      className="mt-6 rounded-2xl border border-black/[0.06] bg-card px-5 py-4 dark:border-white/[0.08]"
    >
      <h2
        id="session-scheduled"
        className="flex items-center gap-2 font-semibold text-[0.9375rem] tracking-[-0.01em]"
      >
        <AlarmClock aria-hidden="true" className="size-5 text-muted-foreground" />
        {WAKE_UP.scheduled}
      </h2>
      <ul className="mt-3 grid gap-3">
        {[...wakes]
          .sort((a, b) => a.at - b.at)
          .map((w) => {
            const state = stateWords(w, now);
            return (
              <li key={w.id} data-wake-up={w.id} className="grid gap-1">
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-medium tabular-nums">
                    {WAKE_UP.wakes(whenWords(w.at, now))}
                  </span>
                  <span className="text-muted-foreground">
                    {inWords(w.at, now)} · {WAKE_UP.as[w.as] ?? WAKE_UP.as.same} ·{' '}
                    {WAKE_UP.chain(w.chain)}
                  </span>
                </p>
                {state && (
                  <p className={cn('text-sm', w.state !== 'active' && 'text-waiting-ink')}>
                    {state}
                  </p>
                )}
                <p className="text-sm">“{w.note}”</p>
                <p className="text-muted-foreground text-xs">
                  {[WAKE_UP.setBy(w.setBy, ago(w.setAt, now)), costSentence(w)]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <div className="mt-1 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => run(w, 'now')}>
                    {WAKE_UP.wakeNow}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => run(w, 'cancel')}>
                    {WAKE_UP.cancelName}
                  </Button>
                </div>
              </li>
            );
          })}
        {carried.map((c) => (
          <li key={c.id} data-carry-on={c.id} data-state={c.state} className="grid gap-1">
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
                  title={AFTER_SLEEP.carryOnNote}
                  disabled={carry.isPending}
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
