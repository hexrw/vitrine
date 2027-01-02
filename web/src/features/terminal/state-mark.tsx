// A hosted session's state as its mark (components/state-shape.tsx), in the Sessions list, its bar
// and the switcher: a diamond when it needs you, a dot while it works, a ring while it is idle, a
// dash while it sleeps, a stop sign when it is blocked, a cross when it stopped with an error, a ring round a dot while it runs
// elsewhere. Decorative: what stands beside it says the state in words too.
import { type Shape, StateShape } from '@/components/state-shape';
import type { StateKey } from '@/lib/terminal-list';

const SHAPE: Record<StateKey, Shape> = {
  needs: 'waiting',
  working: 'working',
  idle: 'idle',
  elsewhere: 'elsewhere',
  sleeping: 'asleep',
};

export function StateMark({
  state,
  failed = false,
  blocked = false,
  label,
  className,
}: {
  state: StateKey;
  /** It sleeps because it stopped with an error. */
  failed?: boolean;
  /** It cannot go on with something (blockerNow in lib/hosted.ts). */
  blocked?: boolean;
  /** Shown on hover. */
  label?: string;
  className?: string;
}) {
  return (
    <StateShape
      shape={blocked ? 'blocked' : failed && state === 'sleeping' ? 'failed' : SHAPE[state]}
      data-state-mark={state}
      label={label}
      className={className}
    />
  );
}
