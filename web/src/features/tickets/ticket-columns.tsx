// The tickets of one source by status (docs/tickets-board.md, "The page"): columns beside each
// other, scrolling sideways in the board where even narrow ones do not fit, the same columns one
// under another, or the list. All have the
// same groups under the same headings; what is over starts folded (lib/ticket-board.ts).
import type { BoardTicket } from '@shared/types';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { COLUMN_HEADING, ColumnRail, columnsGrid, FoldColumn } from '@/components/column-parts';
import { GROUP } from '@/components/page-group';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { type ColumnMode, modesTemplate } from '@/lib/columns';
import { TICKET_BOARD } from '@/lib/glossary-ticket-board';
import type { TicketView } from '@/lib/route-search';
import {
  type Beside,
  boardLeast,
  narrowed,
  SHOWN,
  shownOf,
  startsFolded,
  type TicketColumn,
  waitingIn,
} from '@/lib/ticket-board';
import { cn } from '@/lib/utils';
import { TicketCard, type TicketProps, TicketRow } from './ticket-card';

/** Folding a column draws another button in the place of the one pressed: the focus goes on to it. */
const toHead = (id: string) =>
  window.requestAnimationFrame(() =>
    document
      .querySelector<HTMLElement>(`[data-section-head="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true }),
  );

/** Which folded columns were opened, and which long ones show all their tickets. */
export function useColumnState() {
  const [opened, setOpened] = useState<readonly string[]>([]);
  const [whole, setWhole] = useState<readonly string[]>([]);
  const toggled = (list: readonly string[], id: string, on: boolean) =>
    on ? [...list.filter((other) => other !== id), id] : list.filter((other) => other !== id);
  return {
    opened,
    whole,
    open: (id: string, on: boolean) => {
      setOpened((list) => toggled(list, id, on));
      toHead(id);
    },
    showWhole: (id: string, on: boolean) => setWhole((list) => toggled(list, id, on)),
  };
}

/**
 * Columns wider than the page, each as narrow as it gets (COLUMN_LEAST, lib/ticket-board.ts). A row
 * of boxes and not the grid: what sticks in it may then go over its whole width.
 */
const SCROLLED =
  'flex min-w-full items-start gap-5 px-1 pt-1 pb-2 *:data-column:min-w-44 *:data-column:flex-1 *:data-rail:static *:data-rail:w-13 *:data-rail:shrink-0';
/**
 * What holds them: a card an arrow leads to comes out from under the column that stays. `relative`
 * keeps words for a screen reader in it too: they are positioned, and would widen the page instead.
 */
const SCROLLER =
  'relative -mx-1 -mt-1 overflow-x-auto overscroll-x-contain scroll-pl-49 [scrollbar-width:thin]';
/** The first open column stays in view, the others pass under it: as wide as they are, on the page's ground. */
const STAYS = 'sticky left-0 z-1 -mr-2 -ml-1 min-w-47! self-stretch bg-(--group-ground) pr-2 pl-1';

export function TicketColumns({
  columns,
  modes,
  view,
  beside,
  cols,
  state,
  now,
  ...props
}: Omit<TicketProps, 'ticket'> & {
  columns: readonly TicketColumn[];
  modes: readonly ColumnMode[];
  view: TicketView;
  /** The columns stand beside each other, and whether they scroll there. */
  beside: Beside | null;
  /** How many cards stand beside each other in a column over the whole width. */
  cols: number;
  state: ReturnType<typeof useColumnState>;
  now: number;
}): ReactNode {
  const list = view === 'list';
  const side = beside !== null;
  const scrolls = beside === 'scroll';
  const stays = scrolls ? modes.indexOf('open') : -1;
  const rows = (tickets: readonly BoardTicket[]) =>
    list ? (
      <ul className={GROUP}>
        {tickets.map((ticket) => (
          <TicketRow key={ticket.ref} ticket={ticket} now={now} {...props} />
        ))}
      </ul>
    ) : (
      <ul
        className="grid gap-2 [grid-template-columns:var(--cards)]"
        style={{ '--cards': `repeat(${side ? 1 : cols}, minmax(0, 1fr))` } as CSSProperties}
      >
        {tickets.map((ticket) => (
          <TicketCard key={ticket.ref} ticket={ticket} now={now} {...props} />
        ))}
      </ul>
    );

  return (
    <div data-board-scroll={scrolls || undefined} className={cn(scrolls && SCROLLER)}>
      <div
        data-page-list=""
        data-ticket-view={list ? 'list' : side ? 'columns' : 'stacked'}
        className={scrolls ? SCROLLED : cn(columnsGrid(side), !side && 'grid-cols-[minmax(0,1fr)]')}
        style={
          scrolls
            ? { minWidth: `calc(${boardLeast(modes)}rem + 0.5rem)` }
            : ({ '--columns': modesTemplate(narrowed(modes)) } as CSSProperties)
        }
      >
        {columns.map((column, i) => {
          const { id, label, tickets } = column;
          const mode = modes[i] ?? 'open';
          const heading = `tickets-${i}`;
          if (mode === 'rail' || (mode === 'empty' && side)) {
            return (
              <ColumnRail
                key={id}
                id={id}
                name={label}
                count={tickets.length}
                label={`${TICKET_BOARD.show(label)}, ${tickets.length}`}
                side={side}
                onOpen={mode === 'rail' ? () => state.open(id, true) : undefined}
              />
            );
          }
          const whole = state.whole.includes(id);
          const waiting = waitingIn(tickets);
          return (
            <section
              key={id}
              aria-labelledby={heading}
              data-column={id}
              className={cn('min-w-0', i === stays && STAYS)}
            >
              <h2
                id={heading}
                // Over the list's rows as the other grouped lists' headings are; over cards, their edge.
                className={cn(COLUMN_HEADING, list && 'mb-0 px-3', mode === 'empty' && 'mb-0')}
              >
                <span title={side ? label : undefined} className="min-w-0 truncate">
                  {label}
                </span>
                <span className="fact font-normal">{tickets.length}</span>
                {waiting > 0 && (
                  <span
                    title={TICKET_BOARD.waits(waiting)}
                    className="flex items-center gap-1 font-normal text-waiting-ink"
                  >
                    <StateShape shape="waiting" />
                    <span aria-hidden="true">{waiting}</span>
                    <span className="sr-only">{TICKET_BOARD.waits(waiting)}</span>
                  </span>
                )}
                {startsFolded(column) && state.opened.includes(id) && (
                  <FoldColumn
                    id={id}
                    label={TICKET_BOARD.fold(label)}
                    title={TICKET_BOARD.fold(label)}
                    side={side}
                    onFold={() => state.open(id, false)}
                  />
                )}
              </h2>
              {mode === 'open' && rows(shownOf(tickets, whole))}
              {mode === 'open' && tickets.length > SHOWN && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-2"
                  onClick={() => state.showWhole(id, !whole)}
                >
                  {whole ? TICKET_BOARD.showFewer : TICKET_BOARD.showAll(tickets.length)}
                </Button>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
