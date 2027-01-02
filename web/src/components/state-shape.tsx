// The one set of marks a state is drawn with, on every line of the app: in the gutter at its left
// (components/line.tsx), beside a title in a bar. Each state has its own shape as well as its
// colour (the --mark-* tokens, 3:1 or more on every line's ground in both themes), so none rests on
// colour alone. Decorative: the line says the state in words too, on screen where it differs from
// the usual, else for a screen reader; `label` is its tooltip.
import { Check, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Shape } from '@/lib/state-shape';
import { cn } from '@/lib/utils';

export type { Shape };

// Sizes in rem, not on the spacing unit: a mark keeps its size in a button and in any density.
const RING = 'rounded-full border-[1.5px] border-mark-quiet';
const DRAWN: Record<Shape, string> = {
  waiting: 'size-[0.5rem] rotate-45 rounded-[1px] bg-mark-waiting',
  blocked: '',
  working: 'size-[0.5rem] rounded-full bg-mark-busy',
  idle: `size-[0.5rem] ${RING}`,
  asleep: 'h-[1.5px] w-[0.5rem] bg-mark-quiet',
  failed: '',
  elsewhere: `grid size-[0.625rem] place-items-center ${RING}`,
  done: '',
};

function inside(shape: Shape): ReactNode {
  // The colour on the drawing itself: a menu's line sets the colour of an icon that has none.
  if (shape === 'failed')
    return <X className="size-[0.75rem] text-destructive" strokeWidth={2.25} />;
  if (shape === 'blocked')
    return (
      <svg viewBox="0 0 12 12" className="size-[0.75rem]" aria-hidden="true">
        <path d="M4 .5h4L11.5 4v4L8 11.5H4L.5 8V4z" className="fill-mark-waiting" />
        <path d="M3.25 6h5.5" className="stroke-background" strokeWidth="1.75" />
      </svg>
    );
  if (shape === 'done')
    return <Check className="size-[0.75rem] text-mark-quiet" strokeWidth={2.25} />;
  if (shape === 'elsewhere') return <span className="size-[3px] rounded-full bg-mark-quiet" />;
  return null;
}

/** A state's mark, drawn in the middle of a box one size for all, so words beside it line up. */
export function StateShape({
  shape,
  label,
  className,
  ...data
}: {
  shape: Shape;
  /** Shown on hover. */
  label?: string;
  className?: string;
  'data-state-mark'?: string;
}) {
  return (
    <span
      {...data}
      aria-hidden="true"
      data-shape={shape}
      title={label}
      className={cn('inline-grid size-[0.75rem] shrink-0 place-items-center', className)}
    >
      <span className={DRAWN[shape]}>{inside(shape)}</span>
    </span>
  );
}
