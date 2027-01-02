// How a plan limit stands, drawn (docs/usage.md, "The colours"): a thick bar in the colour of its
// step, well within, getting close, nearly spent or over, with a mark where an even use would stand
// now and the part past it striped, so that being ahead is seen and not only said. Its word and its
// mark stand beside it: the colour is never alone. Without a step (an old reading) it is grey.
import type { CSSProperties, ReactNode } from 'react';
import { type Shape, StateShape } from '@/components/state-shape';
import type { Level } from '@/lib/plan-limits';
import { cn } from '@/lib/utils';

/** The colour of a step's meter; grey without one. */
export const levelInk = (level: Level | null): string =>
  level ? `var(--level-${level})` : 'var(--series-other)';
/** The colour of a step's word and figures, on a card. */
export const LEVEL_TEXT: Record<Level, string> = {
  ok: 'text-level-ok-ink',
  near: 'text-level-near-ink',
  spent: 'text-level-spent-ink',
};

export function Meter({
  percent,
  level,
  label,
  even = null,
  evenLabel,
  thin = false,
  className,
}: {
  percent: number;
  level: Level | null;
  /** Read out: whose meter it is and how full. */
  label: string;
  /** Where an even use would stand, percent. */
  even?: number | null;
  evenLabel?: string;
  /** In a line: half as thick. */
  thin?: boolean;
  className?: string;
}) {
  const full = Math.max(0, Math.min(100, percent));
  const ink = levelInk(level);
  // What is used past an even pace is striped; a spent one is one colour to its end.
  const ahead = even !== null && full > even && full < 100;
  return (
    <span className={cn('relative flex items-center', thin ? 'h-3' : 'h-5', className)}>
      <span
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={full}
        data-level={level ?? 'unknown'}
        className={cn('block w-full overflow-hidden rounded-full', thin ? 'h-1.5' : 'h-3')}
        style={{ background: `color-mix(in oklab, ${ink} 18%, var(--card))` }}
      >
        {full > 0 && (
          <span
            className="grow-across relative block h-full overflow-hidden rounded-full"
            style={{
              width: `${Math.max(2, full)}%`,
              background: ink,
            }}
          >
            {ahead && (
              <span
                className="absolute inset-y-0 right-0"
                style={{
                  left: `${(even / full) * 100}%`,
                  background: `repeating-linear-gradient(135deg, ${ink} 0 5px, color-mix(in oklab, ${ink} 60%, var(--card)) 5px 8px)`,
                }}
              />
            )}
          </span>
        )}
      </span>
      {even !== null && (
        <span
          {...(evenLabel ? { role: 'img', 'aria-label': evenLabel, title: evenLabel } : {})}
          aria-hidden={evenLabel ? undefined : true}
          data-limit-even={even}
          className={cn(
            'absolute w-[3px] -translate-x-1/2 rounded-full bg-foreground ring-2 ring-(--card)',
            thin ? 'h-3' : 'h-5',
          )}
          style={{ left: `${even}%` }}
        />
      )}
    </span>
  );
}

/** The word of how a subscription stands, with its mark, on the wash of its step. */
export function LevelWord({
  level,
  shape,
  children,
  className,
  ...data
}: {
  level: Level | null;
  shape: Shape;
  children: ReactNode;
  className?: string;
  'data-limit-state'?: string;
}) {
  // The mark's own greys and red take the word's ink.
  const mark = level
    ? ({
        '--mark-quiet': `var(--level-${level}-ink)`,
        '--destructive': `var(--level-${level}-ink)`,
        background: `color-mix(in srgb, ${levelInk(level)} var(--level-wash), var(--card))`,
      } as CSSProperties)
    : undefined;
  return (
    <span
      {...data}
      style={mark}
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 font-semibold text-sm',
        level ? LEVEL_TEXT[level] : 'bg-fill text-foreground',
        className,
      )}
    >
      <StateShape shape={shape} />
      {children}
    </span>
  );
}
