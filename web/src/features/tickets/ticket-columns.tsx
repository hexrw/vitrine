// The tickets of one source by status (docs/tickets-board.md, "The page"): columns beside each
// other, the same columns one under another where they do not fit, or the list. All three have the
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

export function TicketColumns({
  columns,
  modes,
  view,
  side,
  cols,
  state,
  now,
  ...props
}: Omit<TicketProps, 'ticket'> & {
  columns: readonly TicketColumn[];
  modes: readonly ColumnMode[];
  view: TicketView;
  /** The columns stand beside each other. */
  side: boolean;
  /** How many cards stand beside each other in a column over the whole width. */
  cols: number;
  state: ReturnType<typeof useColumnState>;
  now: number;
}): ReactNode {
  const list = view === 'list';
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
    <div
      data-page-list=""
      data-ticket-view={list ? 'list' : side ? 'columns' : 'stacked'}
      className={cn(columnsGrid(side), !side && 'grid-cols-[minmax(0,1fr)]')}
      style={{ '--columns': modesTemplate(narrowed(modes)) } as CSSProperties}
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
          <section key={id} aria-labelledby={heading} data-column={id} className="min-w-0">
            <h2
              id={heading}
              // Over the list's rows as the other grouped lists' headings are; over cards, their edge.
              className={cn(COLUMN_HEADING, list && 'mb-0 px-3', mode === 'empty' && 'mb-0')}
            >
              <span className="min-w-0 truncate">{label}</span>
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
  );
}
