// One ticket of a project's board, as a card of a column and as a row of the list
// (docs/tickets-board.md, "The page"). A card is two lines: the key and the title; the session that
// works on it, its pull request and one more fact. The title leads to the ticket, the button that
// comes with the pointer or the focus to its session, or to New session filled in; the menu has
// everything (lib/ticket-menu.ts).
import type { BoardTicket } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { Line, lineClass } from '@/components/line';
import { MoreButton, type RowMenuControl } from '@/components/row-menu';
import { StateShape } from '@/components/state-shape';
import { StatusDot } from '@/components/status-dot';
import { Button } from '@/components/ui/button';
import { PullRequestMark } from '@/components/work-mark';
import { usePhoneLayout } from '@/hooks/use-phone';
import { loadNewSessionDialog } from '@/lazy';
import { STATUS_LABEL } from '@/lib/board';
import { ago } from '@/lib/format';
import { TICKET_BOARD } from '@/lib/glossary-ticket-board';
import { TICKET_SOURCES } from '@/lib/glossary-tickets';
import { sessionName } from '@/lib/names';
import { waitsWords } from '@/lib/ticket-board';
import { mainAction, ticketPlace } from '@/lib/ticket-menu';
import { cn } from '@/lib/utils';

export interface TicketProps {
  ticket: BoardTicket;
  menu: RowMenuControl<BoardTicket>;
  /** Opens New session filled in with the ticket, from the button pressed. */
  onStart: (ticket: BoardTicket, from: HTMLElement) => void;
}

/** What a ticket is called in its menu and its buttons: its key, which every one has. */
export const ticketName = (t: Pick<BoardTicket, 'key'>): string => t.key;

/** The ticket's own link: its page in Vitrine, else the tracker's in a new tab, with the outside mark. */
function TicketLink({
  ticket,
  className,
  children,
}: {
  ticket: BoardTicket;
  className: string;
  children: ReactNode;
}): ReactNode {
  const place = ticketPlace(ticket);
  if (place.at === 'tracker') {
    return (
      <a
        href={place.url}
        target="_blank"
        rel="noopener noreferrer"
        // The mark after a long title is cut off with it.
        title={TICKET_BOARD.openIn(TICKET_SOURCES[ticket.source])}
        data-row-focus=""
        className={className}
      >
        {children}
      </a>
    );
  }
  return place.at === 'work' ? (
    <Link to="/w/$id" params={{ id: place.id }} data-row-focus="" className={className}>
      {children}
    </Link>
  ) : (
    <Link to="/t/$ticket" params={{ ticket: place.key }} data-row-focus="" className={className}>
      {children}
    </Link>
  );
}

/** The key and the title, with the outside mark after it where it leads to the tracker. */
function Words({ ticket }: { ticket: BoardTicket }): ReactNode {
  const outside = ticketPlace(ticket).at === 'tracker';
  const title = ticket.title ?? '';
  const cut = title.lastIndexOf(' ') + 1;
  const [head, last] = [title.slice(0, cut), title.slice(cut)];
  return (
    <>
      <span className="font-mono font-normal text-muted-foreground text-xs">{ticket.key}</span>{' '}
      {head}
      {/* The mark never stands alone on a second line; a word as long as a line may still break. */}
      <span className={cn(outside && last.length < 20 && 'whitespace-nowrap')}>
        {last}
        {outside && (
          <ExternalLink
            aria-hidden="true"
            className="ml-1 inline size-3 align-[-0.0625rem] text-muted-foreground"
          />
        )}
      </span>
      {outside && (
        <span className="sr-only"> ({TICKET_BOARD.outside(TICKET_SOURCES[ticket.source])})</span>
      )}
    </>
  );
}

/** The state of the session shown: the one that waits for the owner first. */
const SessionMark = ({ ticket }: { ticket: BoardTicket }): ReactNode =>
  ticket.waits ? (
    <StateShape shape="waiting" label={TICKET_BOARD.waitsForYou} />
  ) : (
    ticket.session && <StatusDot status={ticket.session.status} />
  );

const stateWords = (ticket: BoardTicket): string | null =>
  ticket.waits
    ? TICKET_BOARD.waitsForYou
    : ticket.session
      ? STATUS_LABEL[ticket.session.status]
      : null;

const markWords = (ticket: BoardTicket): string =>
  ticket.marks.map((mark) => TICKET_BOARD.mark[mark]).join('. ');

/** The first label, else the type Jira gives it; GitHub's are all issues. */
const firstFact = (ticket: BoardTicket): string | null =>
  ticket.labels[0] ?? (ticket.source === 'jira' ? ticket.kind : null);

/** When it last changed at the tracker. */
const ChangedAt = ({
  at,
  now,
  className,
}: {
  at: number;
  now: number;
  className?: string;
}): ReactNode => (
  <time
    dateTime={new Date(at).toISOString()}
    title={TICKET_BOARD.changed(ago(at, now))}
    className={className}
  >
    {ago(at, now)}
  </time>
);

const MoreSessions = ({ count }: { count: number }): ReactNode =>
  count > 0 && (
    <span className="shrink-0" title={TICKET_BOARD.moreSessionsLong(count)}>
      {TICKET_BOARD.moreSessions(count)}
    </span>
  );

/**
 * The ticket's button and the "more" button, over the end of its last line while it is pointed at or
 * has the focus. A finger has the "more" button alone, always there: its sheet has the rest.
 */
function Actions({
  ticket,
  menu,
  onStart,
  className,
}: TicketProps & { className?: string }): ReactNode {
  const main = mainAction(ticket);
  const name = ticketName(ticket);
  const look = { size: 'xs', variant: 'secondary', className: 'pointer-coarse:hidden' } as const;
  return (
    <span
      data-ticket-actions=""
      className={cn(
        'absolute flex items-center gap-0.5 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-data-[state=open]:opacity-100 pointer-coarse:inset-y-0 pointer-coarse:right-0 pointer-coarse:bg-transparent pointer-coarse:opacity-100',
        className,
      )}
    >
      {main === 'openSession' && ticket.session ? (
        <Button asChild {...look}>
          <Link
            to="/s/$id"
            params={{ id: ticket.session.id }}
            aria-label={`${TICKET_BOARD.openSession}: ${name}`}
          >
            {TICKET_BOARD.openSession}
          </Link>
        </Button>
      ) : (
        <Button
          {...look}
          aria-haspopup="dialog"
          aria-label={`${TICKET_BOARD.start}: ${name}`}
          onPointerEnter={() => void loadNewSessionDialog()}
          onFocus={() => void loadNewSessionDialog()}
          onClick={(event) => onStart(ticket, event.currentTarget)}
        >
          {TICKET_BOARD.start}
        </Button>
      )}
      <MoreButton
        name={name}
        expanded={menu.isOpenFor(ticket)}
        onOpen={(button) => menu.openAt(ticket, button, 'button')}
        className="size-6 pointer-coarse:size-11"
      />
    </span>
  );
}

/** Clear of the bar when an arrow brings it into view. */
const SCROLL = 'scroll-mt-[calc(var(--bar-h)+2.75rem)] scroll-mb-4 phone:scroll-mb-24';

/** A ticket in a column: the look of a session's card, without a colour of its own. */
export function TicketCard({
  ticket,
  menu,
  onStart,
  now,
}: TicketProps & { now: number }): ReactNode {
  const fact = ticket.marks.length === 0 ? firstFact(ticket) : null;
  // A card with nothing else to say has when it last changed, so that no card ends in a blank line.
  const plain = !fact && !ticket.session && !ticket.pullRequest && ticket.marks.length === 0;
  const state = stateWords(ticket);
  return (
    <li
      data-ticket={ticket.ref}
      data-needs={ticket.waits || undefined}
      {...menu.triggers(ticket)}
      className={cn(
        'session-card group/row relative grid min-w-0 content-start gap-1 px-(--session-pad) py-2 [--session-tint-rest:0%] pointer-coarse:pr-11',
        SCROLL,
      )}
    >
      <TicketLink
        ticket={ticket}
        className="line-clamp-2 font-[500] text-base text-foreground leading-5 no-underline outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-(--list-radius) focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset phone:leading-[1.375rem]"
      >
        <Words ticket={ticket} />
      </TicketLink>
      <div className="flex min-h-5 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs">
        {/* What does not fit goes on a line of its own before the session's name is cut short. */}
        <span className="flex min-w-0 max-w-full items-center gap-2 empty:hidden">
          {ticket.session && (
            <span
              className={cn('flex min-w-14 items-center gap-1', ticket.waits && 'text-waiting-ink')}
            >
              <SessionMark ticket={ticket} />
              <span className="truncate">{sessionName(ticket.session)}</span>
              <span className="sr-only"> ({state})</span>
            </span>
          )}
          <MoreSessions count={ticket.moreSessions} />
          {ticket.pullRequest && <PullRequestMark pr={ticket.pullRequest} />}
          {fact && <span className="min-w-10 truncate">{fact}</span>}
          {plain && ticket.updatedAt !== null && <ChangedAt at={ticket.updatedAt} now={now} />}
        </span>
        {ticket.marks.length > 0 && <span className="text-foreground">{markWords(ticket)}</span>}
      </div>
      <Actions
        ticket={ticket}
        menu={menu}
        onStart={onStart}
        className="right-1 bottom-1.5 rounded-sm bg-inherit pl-1.5"
      />
    </li>
  );
}

/** A ticket in the list: one line, a second only for what waits on the owner and for what does not fit. */
export function TicketRow({
  ticket,
  menu,
  onStart,
  now,
}: TicketProps & { now: number }): ReactNode {
  const { session } = ticket;
  const second = [waitsWords(ticket), markWords(ticket)].filter(Boolean).join('. ');
  const fact = firstFact(ticket);
  const state = stateWords(ticket);
  // A phone's line has room for three words of a title: two lines of it there.
  const phone = usePhoneLayout();
  return (
    <li
      data-ticket={ticket.ref}
      {...menu.triggers(ticket)}
      className={cn('group/row relative', SCROLL)}
    >
      <TicketLink
        ticket={ticket}
        className={cn(lineClass({ two: second !== '' }), 'pointer-coarse:pr-12 phone:py-2')}
      >
        <Line
          mark={<SessionMark ticket={ticket} />}
          wrap={phone}
          second={second || null}
          tone={ticket.waits ? 'waiting' : 'blocked'}
          quiet={session && `${sessionName(session)}: ${state}`}
          facts={
            <span
              // The button and the "more" button take its place at a desk, so it has their width.
              className="flex items-center justify-end gap-2 pl-3 pointer-fine:min-w-32 pointer-fine:group-focus-within/row:opacity-0 pointer-fine:group-hover/row:opacity-0 group-has-data-[state=open]/row:opacity-0"
            >
              {fact && <span className="max-w-44 truncate xl:max-w-56 max-sm:hidden">{fact}</span>}
              {ticket.pullRequest && <PullRequestMark pr={ticket.pullRequest} />}
              {ticket.updatedAt !== null && (
                <ChangedAt
                  at={ticket.updatedAt}
                  now={now}
                  className="min-w-16 text-right max-sm:hidden"
                />
              )}
            </span>
          }
        >
          <Words ticket={ticket} />
        </Line>
      </TicketLink>
      <Actions ticket={ticket} menu={menu} onStart={onStart} className="inset-y-0 right-1.5" />
    </li>
  );
}
