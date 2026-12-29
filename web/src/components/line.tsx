// One line of a list, on every page: the gutter, which holds the state's mark and nothing else
// (components/state-shape.tsx), then the words, then the facts at the right edge in monospace. 28 px;
// 46 with a second line, which it takes only when it has something to say (what waits, what it does
// now, why it failed). No line carries a colour for its state. docs/web.md, "Lines and marks".
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** The columns: gutter, words, facts. The parts `Line` draws lie in them. */
export const LINE_GRID =
  'grid min-w-0 grid-cols-[var(--gutter-w)_minmax(0,1fr)_auto] content-center items-center gap-x-1 pr-2 pl-1 text-left text-sm';

/**
 * A list's own padding, and a group's heading in it: the words of every list start under the page's
 * name in the bar, and its first line at the same height on every page.
 */
export const LIST_PAD = 'px-2 pb-3';
export const LIST_GROUP = 'pt-2';
export const LIST_HEADING =
  'flex h-(--row-h) min-w-0 items-center gap-1.5 px-1 font-semibold text-sm phone:h-11';

/**
 * The classes of what a line is: the link, the button or the item that holds `Line`'s parts. A
 * list whose lines hold more than one control puts the look on the line and the columns on its link
 * (features/terminal/session-list.tsx).
 */
export function lineClass({
  open = false,
  current = false,
  two = false,
}: {
  /** What it leads to is shown beside the list. */
  open?: boolean;
  /** The keys act on it, while the focus is elsewhere. */
  current?: boolean;
  /** It has a second line. */
  two?: boolean;
} = {}): string {
  return cn(
    LINE_GRID,
    'group/line w-full rounded-sm text-foreground no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
    // A finger gets 44 px; two lines are taller already.
    two ? 'min-h-(--row-two-h)' : 'min-h-(--row-h) pointer-coarse:min-h-11',
    open ? 'bg-fill-strong' : cn('hover:bg-fill', current && 'bg-fill'),
  );
}

/** What a second line says: what waits on the owner, what failed, or a plain fact. */
export type LineTone = 'plain' | 'waiting' | 'failed';

const TONE: Record<LineTone, string> = {
  plain: 'text-muted-foreground',
  waiting: 'text-waiting-ink',
  failed: 'text-destructive',
};

const SECOND = 'col-start-2 col-end-4 truncate';

/** A line's parts, to be put in an element with `lineClass` (or LINE_GRID). */
export function Line({
  mark,
  children,
  facts,
  second,
  tone = 'plain',
  quiet,
  unread = false,
  wrap = false,
}: {
  /** The state's shape (StateShape), in the gutter; none for a line without a state. */
  mark?: ReactNode;
  /** The words: one line, cut with an ellipsis. */
  children: ReactNode;
  /** At most two short facts, the last one its time: monospace, on one right edge. */
  facts?: ReactNode;
  second?: ReactNode;
  /** The second line's ink. */
  tone?: LineTone;
  /**
   * For a line with no second one: what it leaves unsaid (the state its mark shows), for a screen
   * reader; on screen only where the Sessions list is set Comfortable, which gives every line two.
   */
  quiet?: ReactNode;
  /** Unread is weight: the words are semibold. No mark and no colour. */
  unread?: boolean;
  /** The words may take a second line: the open line of a narrow list. */
  wrap?: boolean;
}): ReactNode {
  return (
    <>
      <span data-line-mark="" className="grid h-5 place-items-center self-start">
        {mark}
      </span>
      <span
        data-line-words=""
        className={cn(
          'min-w-0',
          wrap ? 'line-clamp-2 [overflow-wrap:anywhere]' : 'truncate',
          unread && 'font-semibold',
        )}
      >
        {children}
      </span>
      <span
        data-line-facts=""
        className="fact flex min-h-5 items-center gap-2 self-start leading-5 empty:hidden"
      >
        {facts}
      </span>
      {(second ?? quiet) && (
        <span
          data-line-second=""
          className={cn(
            'text-xs',
            second
              ? cn(SECOND, TONE[tone])
              : 'sr-only text-muted-foreground in-data-[list-density=comfortable]:not-sr-only in-data-[list-density=comfortable]:col-start-2 in-data-[list-density=comfortable]:col-end-4 in-data-[list-density=comfortable]:truncate',
          )}
        >
          {second ?? quiet}
        </span>
      )}
    </>
  );
}
