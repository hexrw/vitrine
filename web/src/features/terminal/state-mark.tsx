// A session's state at a glance in the Sessions list: filled while it runs here (orange when it
// needs you, green while it works, grey when idle), an outline when it does not (a ring while it
// sleeps, a ring round a dot while it runs elsewhere, a square once it ended). Shape tells running
// from not running without the colours; each colour (the --mark-* tokens) meets 3:1 against its
// row in both themes. Decorative: the row says the state in words too.
import type { StateKey } from '@/lib/terminal-list';
import { cn } from '@/lib/utils';

const SHAPE: Record<StateKey, string> = {
  needs: 'size-[9px] rounded-full bg-mark-waiting',
  working: 'size-[9px] rounded-full bg-mark-busy',
  idle: 'size-[9px] rounded-full bg-mark-idle',
  elsewhere: 'grid size-[9px] place-items-center rounded-full border-[1.5px] border-mark-quiet',
  sleeping: 'size-[9px] rounded-full border-[1.5px] border-mark-quiet',
  ended: 'size-[9px] rounded-[2px] border-[1.5px] border-mark-quiet',
};

export function StateMark({
  state,
  label,
  className,
}: {
  state: StateKey;
  /** Shown on hover. */
  label?: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-state-mark={state}
      title={label}
      className={cn('inline-block shrink-0', SHAPE[state], className)}
    >
      {state === 'elsewhere' && <span className="block size-[3px] rounded-full bg-mark-quiet" />}
    </span>
  );
}
