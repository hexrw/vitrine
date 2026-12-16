// The Scheduled block of a session's page (docs/scheduling.md): each wake-up the session asked for
// and still has pending, with its time, its note, who set it and when, how it will wake and what
// that will re-read, and its two actions as visible buttons: Wake now and Cancel. Nothing when it
// has none. The same actions are in the session's menus and the palette on the Sessions page.
import type { WakeUpView } from '@shared/types';
import { AlarmClock } from 'lucide-react';
import { toast } from 'sonner';
import { useWakeUpAction } from '@/api/lifecycle';
import { Button } from '@/components/ui/button';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { WAKE_UP } from '@/lib/glossary-terminal';
import { cn } from '@/lib/utils';
import { costSentence, inWords, stateWords, whenWords } from '@/lib/wake-ups';

export function ScheduledBlock({ wakeUps }: { wakeUps: readonly WakeUpView[] | undefined }) {
  const now = useNow();
  const act = useWakeUpAction();
  if (!wakeUps || wakeUps.length === 0) return null;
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
        {[...wakeUps]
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
      </ul>
    </section>
  );
}
