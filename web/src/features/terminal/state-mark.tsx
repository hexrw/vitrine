// A session's state at a glance in the Sessions list. What runs here is in colour, whatever Claude
// is doing in it, so it never reads as grey: a dot ringed in orange when it needs you, a filled
// green dot while it works, a green ring while it is idle. What does not run here is grey and an
// outline: a thin ring while it sleeps, a ring round a dot while it runs elsewhere, a square once
// it ended. Each state has its own shape as well as its colour; each colour (the --mark-* tokens)
// meets 3:1 against its row in both themes. Decorative: the row says the state in words too.
import type { StateKey } from '@/lib/terminal-list';
import { cn } from '@/lib/utils';

const SHAPE: Record<StateKey, string> = {
  needs:
    'size-[9px] rounded-full bg-mark-waiting outline-[1.5px] outline-offset-[1.5px] outline-mark-waiting outline-solid',
  working: 'size-[9px] rounded-full bg-mark-busy',
  idle: 'size-[9px] rounded-full border-[2.5px] border-mark-busy',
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
