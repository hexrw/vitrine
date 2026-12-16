// The mark of a session's next wake-up (docs/scheduling.md): on its row a quiet clock and the time
// it wakes; in its terminal's bar the same with what the wake will re-read. Its tooltip and
// accessible name say it in full: when, how, its note, the cost, its state when due or held.
// Nothing when it has none. The words: lib/wake-ups.ts.

import type { HostedSession } from '@shared/types';
import { AlarmClock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { wakeUpMark } from '@/lib/wake-ups';

export function WakeUpMark({
  session,
  now,
  wide = false,
  className,
}: {
  session: Pick<HostedSession, 'wakeUps'>;
  now: number;
  /** The bar: the cost beside the time. */
  wide?: boolean;
  className?: string;
}) {
  const mark = wakeUpMark(session, now);
  if (!mark) return null;
  return (
    <span
      role="img"
      aria-label={mark.label}
      title={mark.label}
      data-wake-up-mark=""
      className={cn(
        'inline-flex shrink-0 items-center gap-1 text-muted-foreground text-xs tabular-nums',
        mark.attention && 'text-waiting-ink',
        className,
      )}
    >
      <AlarmClock aria-hidden="true" className="size-3.5 shrink-0" />
      <span aria-hidden="true">{mark.short}</span>
      {wide && mark.cost && (
        <span aria-hidden="true" className="max-lg:hidden">
          · {mark.cost}
        </span>
      )}
    </span>
  );
}
