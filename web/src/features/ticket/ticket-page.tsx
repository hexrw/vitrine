import type { SessionCard, SessionResponse } from '@shared/types';
import { type UseQueryResult, useQueries, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { ApiError } from '@/api/client';
import { boardQuery, sessionQuery } from '@/api/queries';
import { EmptyState, Phrase } from '@/components/empty-state';
import { KindCounts } from '@/components/kind-counts';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { sessionsOfTicket } from '@/lib/board';
import { ago } from '@/lib/format';
import { NEW_SESSION } from '@/lib/glossary';
import { type Counts, totalCount } from '@/lib/kinds';
import { lastActive, sessionName } from '@/lib/names';
import { projectOfTicket, ticketSessionSearch } from '@/lib/new-session';
import { PageSkeleton } from '@/routes/root';
import { ExhibitHall } from '../session/exhibit-hall';
import { SessionMenu } from '../session/session-actions';
import { SessionFacts } from '../session/session-facts';
import { useExhibitKeys } from '../session/use-exhibit-keys';

/** Every session of one ticket, newest first, each with its exhibits. */
export function TicketPage({ ticket }: { ticket: string }) {
  useDocumentTitle(ticket);
  useExhibitKeys();
  const now = useNow();
  const board = useQuery(boardQuery);
  const sessions = sessionsOfTicket(board.data?.sessions ?? [], ticket);
  const details = useQueries({ queries: sessions.map((s) => sessionQuery(s.id)) });

  if (!board.data) {
    const error = board.error;
    return (
      <PageFrame crumb={ticket}>
        {error ? (
          <EmptyState
            title={
              error instanceof ApiError && error.unreachable
                ? 'The Vitrine server did not answer'
                : 'This ticket could not be opened'
            }
            action={
              <Button variant="outline" size="sm" onClick={() => void board.refetch()}>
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
        ) : (
          <PageSkeleton />
        )}
      </PageFrame>
    );
  }

  if (sessions.length === 0) {
    return (
      <PageFrame crumb={ticket}>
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
    <PageFrame
      crumb={ticket}
      actions={
        <Button asChild size="sm">
          <Link
            to="/sessions/{-$id}"
            params={{ id: undefined }}
            search={ticketSessionSearch(
              ticket,
              null,
              projectOfTicket(
                null,
                sessions.map((s) => s.projectId),
              ),
            )}
            className="no-underline"
          >
            <Plus aria-hidden="true" />
            <span className="max-sm:sr-only">{NEW_SESSION}</span>
          </Link>
        </Button>
      }
    >
      <PageTitle>{ticket}</PageTitle>
      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
        <span className="font-semibold text-foreground">
          {sessions.length === 1 ? '1 session' : `${sessions.length} sessions`}
        </span>
        {newest?.project && <span>{newest.project}</span>}
        {newest && <span>Active {ago(lastActive(newest), now)}</span>}
        {totalCount(counts) > 0 && <KindCounts counts={counts} />}
      </p>
      {sessions.map((session, i) => (
        <TicketSession key={session.id} card={session} detail={details[i]} />
      ))}
    </PageFrame>
  );
}

export function TicketSession({
  card,
  detail,
}: {
  card: SessionCard;
  detail: UseQueryResult<SessionResponse> | undefined;
}) {
  const name = sessionName(card);
  const headingId = `session-${card.id}`;
  return (
    <section aria-labelledby={headingId} className="mt-8">
      <Card className="gap-0 rounded-2xl border border-black/[0.06] dark:border-white/[0.08] py-5 sm:py-6">
        <CardHeader className="gap-1.5 px-5 sm:px-6">
          <CardTitle>
            <h2
              id={headingId}
              className="break-words font-semibold text-[20px] leading-7 tracking-[-0.015em]"
            >
              <Link
                to="/s/$id"
                params={{ id: card.id }}
                className="text-foreground no-underline hover:underline"
              >
                {name}
              </Link>
            </h2>
          </CardTitle>
          <CardAction>
            <SessionMenu session={card} resume />
          </CardAction>
          <SessionFacts session={card} started={false} />
        </CardHeader>
        <CardContent className="px-5 sm:px-6">
          {card.summary && (
            <p className="mt-3 max-w-[72ch] whitespace-pre-wrap text-[15px] leading-6">
              {card.summary}
            </p>
          )}
          {detail?.data ? (
            <ExhibitHall
              items={detail.data.items}
              filterable={false}
              headingLevel={3}
              anchorPrefix={`${card.id.slice(0, 8)}-`}
            />
          ) : detail?.error ? (
            <p className="mt-6 text-muted-foreground">
              The exhibits could not be loaded: {detail.error.message}
            </p>
          ) : (
            <div role="status" aria-label="Loading the exhibits" className="mt-6 flex gap-5">
              <Skeleton className="aspect-[16/10] w-72 rounded-xl" />
              <Skeleton className="aspect-[16/10] w-72 rounded-xl max-sm:hidden" />
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
