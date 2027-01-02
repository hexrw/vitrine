// What a page in columns is drawn with, Everything's (features/board/board-columns.tsx) and a
// project's tickets (features/tickets/): the quiet heading over a column's cards, the button that
// folds a column, and the column folded to a rail. Which columns are open and whether they stand
// side by side is lib/columns.ts.
import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Over a column's cards: quiet, as a group's heading in the Sessions list. */
export const COLUMN_HEADING =
  'mb-2 flex h-7 items-center gap-2 px-1 font-semibold text-muted-foreground text-xs phone:text-sm';

/** The columns' own grid; `--columns` has their widths while they stand side by side. */
export const columnsGrid = (side: boolean): string =>
  cn('grid items-start gap-x-5 gap-y-4', side && '[grid-template-columns:var(--columns)]');

/** Folds an open column, at the end of its heading. */
export function FoldColumn({
  id,
  label,
  title,
  side,
  onFold,
}: {
  id: string;
  label: string;
  title: string;
  side: boolean;
  onFold: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      data-touch=""
      data-section-head={id}
      onClick={onFold}
      className="ml-auto grid size-7 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ChevronDown
        aria-hidden="true"
        className={cn('size-4', side ? '-rotate-90' : 'rotate-180')}
      />
    </button>
  );
}

const RAIL =
  'flex w-full items-center gap-2 px-3 py-2.5 text-left font-semibold text-sm outline-none';
const RAIL_SIDE = 'min-h-48 flex-col px-0 py-3';

/** A folded column: a narrow rail beside the others, a bar where they stack; pressed, it opens. */
export function ColumnRail({
  id,
  name,
  count,
  label,
  mark,
  side,
  onOpen,
}: {
  id: string;
  /** The column's name, also its region's. */
  name: string;
  count: number;
  /** What pressing it does, with its count. */
  label: string;
  mark?: ReactNode;
  side: boolean;
  /** Left out for a column with nothing to open: its name and its count, and no button. */
  onOpen?: () => void;
}): ReactNode {
  const words = (
    <>
      {mark}
      <span className={cn('fact font-normal', side && 'order-first')}>{count}</span>
      <span className={cn(side && '[writing-mode:vertical-rl]')}>{name}</span>
    </>
  );
  return (
    <section
      aria-label={name}
      data-rail={id}
      className={cn('min-w-0', side && 'sticky top-[calc(var(--bar-h)+0.5rem)]')}
    >
      {onOpen ? (
        <button
          type="button"
          aria-expanded={false}
          aria-label={label}
          title={label}
          data-section-head={id}
          onClick={onOpen}
          className={cn(
            RAIL,
            'card card-press focus-visible:ring-2 focus-visible:ring-ring',
            side && RAIL_SIDE,
          )}
        >
          {words}
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-4 text-muted-foreground',
              side ? 'mt-auto rotate-90' : 'ml-auto -rotate-90',
            )}
          />
        </button>
      ) : (
        <div className={cn(RAIL, 'text-muted-foreground', side && RAIL_SIDE)}>{words}</div>
      )}
    </section>
  );
}
