import type { SessionCard, SessionResponse } from '@shared/types';
import { type UseQueryResult, useQueries, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ApiError } from '@/api/client';
import { boardQuery, sessionQuery } from '@/api/queries';
import { BackLink } from '@/components/back-link';
import { EmptyState, Phrase } from '@/components/empty-state';
import { KindCounts } from '@/components/kind-counts';
import { PageFrame } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { sessionsOfTicket } from '@/lib/board';
import { ago } from '@/lib/format';
import { type Counts, totalCount } from '@/lib/kinds';
import { lastActive, sessionName } from '@/lib/names';
import { ExhibitHall } from '../session/exhibit-hall';
import { SessionFacts } from '../session/session-facts';

/** Every session of one ticket, newest first, each with its exhibits. */
export function TicketPage({ ticket }: { ticket: string }) {
  useDocumentTitle(ticket);
  const now = useNow();
  const board = useQuery(boardQuery);
  const sessions = sessionsOfTicket(board.data?.sessions ?? [], ticket);
  const details = useQueries({ queries: sessions.map((s) => sessionQuery(s.id)) });

  if (!board.data) {
    const error = board.error;
    return (
      <PageFrame>
        <BackLink />
        {error && (
          <EmptyState
            title={
              error instanceof ApiError && error.unreachable
                ? 'The Vitrine server did not answer'
                : 'This ticket could not be opened'
            }
            action={
              <Button variant="outline" onClick={() => void board.refetch()}>
                Try again
              </Button>
            }
          >
            <p>
              {error instanceof ApiError && error.unreachable ? (
                <>
                  Start it with <Phrase>vitrine serve</Phrase>. This page reconnects by itself once
                  it is back.
                </>
              ) : (
                `The server said: ${error.message}`
              )}
            </p>
          </EmptyState>
        )}
      </PageFrame>
    );
  }

  if (sessions.length === 0) {
    return (
      <PageFrame>
        <BackLink />
        <EmptyState title={`No session is working on ${ticket}`}>
          <p>
            A session gets its ticket from its name or its worktree folder. Check the spelling in
            the address, or find the session on the board.
          </p>
        </EmptyState>
      </PageFrame>
    );
  }

  const counts: Counts = {};
  for (const s of sessions) {
    for (const [kind, n] of Object.entries(s.counts) as [keyof Counts, number][]) {
      counts[kind] = (counts[kind] ?? 0) + n;
    }
  }
  const newest = sessions[0];

  return (
    <PageFrame>
      <BackLink />
      <h1 className="mt-2.5 mb-2 break-words font-bold text-[24px] leading-[1.15] tracking-[-0.015em] sm:text-[30px]">
        {ticket}
      </h1>
      <p className="flex flex-wrap items-center gap-x-[18px] gap-y-1 text-muted-foreground">
        <span className="font-semibold text-foreground">
          {sessions.length === 1 ? '1 session' : `${sessions.length} sessions`}
        </span>
        {newest?.project && <span>{newest.project}</span>}
        {newest && <span>Active {ago(lastActive(newest), now)}</span>}
        {totalCount(counts) > 0 && <KindCounts counts={counts} className="text-base" />}
      </p>
      {sessions.map((session, i) => (
        <TicketSession key={session.id} card={session} detail={details[i]} />
      ))}
    </PageFrame>
  );
}

function TicketSession({
  card,
  detail,
}: {
  card: SessionCard;
  detail: UseQueryResult<SessionResponse> | undefined;
}) {
  const name = sessionName(card);
  const headingId = `session-${card.id}`;
  return (
    <section aria-labelledby={headingId} className="mt-12 border-t pt-8">
      <h2 id={headingId} className="break-words font-semibold text-[22px] leading-tight">
        <Link
          to="/s/$id"
          params={{ id: card.id }}
          className="text-foreground no-underline hover:underline"
        >
          {name}
        </Link>
      </h2>
      <SessionFacts session={card} started={false} className="mt-1.5" />
      {card.summary && <p className="mt-3 max-w-[68ch] whitespace-pre-wrap">{card.summary}</p>}
      {detail?.data ? (
        <ExhibitHall items={detail.data.items} filterable={false} headingLevel={3} />
      ) : detail?.error ? (
        <p className="mt-6 text-muted-foreground">
          The exhibits could not be loaded: {detail.error.message}
        </p>
      ) : (
        <p className="mt-6 text-muted-foreground">Loading the exhibits</p>
      )}
    </section>
  );
}
