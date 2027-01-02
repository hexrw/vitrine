// A project's Tickets heading on its page: how its tickets stand, and the way to their board
// (docs/tickets-board.md). It shows what was last read and asks no tracker; with no source, while
// that is not known, or where the board does not open, it is the heading the list under it always had.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from '@/api/client';
import { ticketBoardQuery } from '@/api/ticket-board';
import { GROUP_HEADING } from '@/components/page-group';
import { StateShape } from '@/components/state-shape';
import { TICKET_SOURCES_ANCHOR } from '@/features/projects/ticket-sources';
import { isPairedDevice } from '@/features/remote/caller';
import { TICKET_BOARD } from '@/lib/glossary-ticket-board';
import { TICKET_SOURCES } from '@/lib/glossary-tickets';
import { countParts, headingShown } from '@/lib/ticket-board';

export function TicketsLine({
  project,
  known,
}: {
  project: string;
  /** How many tickets its sessions had or named: the list under the heading. */
  known: number;
}): ReactNode {
  // A paired device does not ask for what it would be refused.
  const { data, error } = useQuery({ ...ticketBoardQuery(project), enabled: !isPairedDevice() });
  const shown = headingShown(data, error instanceof ApiError ? error.status : undefined);
  if (!data || shown !== 'board') {
    return (
      <div className="flex items-center justify-between">
        <h2 id="project-tickets" className={GROUP_HEADING}>
          {TICKET_BOARD.title} <span className="fact font-normal">{known}</span>
        </h2>
        {shown === 'sources' && (
          <Link
            to="/p/$id"
            params={{ id: project }}
            hash={TICKET_SOURCES_ANCHOR}
            data-touch=""
            className="px-3 text-link text-xs underline-offset-2 hover:underline"
          >
            {TICKET_SOURCES.title}
          </Link>
        )}
      </div>
    );
  }
  const { stages, waits } = countParts(data.counts);
  const read = data.sources.some((s) => s.readAt !== null);
  return (
    <h2 id="project-tickets" className="font-semibold">
      <Link
        to="/p/$id/tickets"
        params={{ id: project }}
        data-touch=""
        className={`${GROUP_HEADING} flex-wrap gap-y-0 rounded-sm no-underline outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`}
      >
        {TICKET_BOARD.title}
        <span className="fact font-normal">{read ? stages : TICKET_BOARD.neverRead}</span>
        {waits && (
          <span className="flex items-center gap-1 font-normal text-waiting-ink text-xs">
            <StateShape shape="waiting" />
            {waits}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1 font-normal text-xs">
          <span className="max-sm:hidden">{TICKET_BOARD.all}</span>
          <ChevronRight aria-hidden="true" className="size-3.5" />
        </span>
      </Link>
    </h2>
  );
}
