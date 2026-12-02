import { useQuery } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import { sessionQuery } from '@/api/queries';
import { BackLink } from '@/components/back-link';
import { EmptyState, Phrase } from '@/components/empty-state';
import { PageFrame } from '@/components/page-frame';
import { SessionTitle } from '@/components/session-title';
import { Button } from '@/components/ui/button';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { displayTitle, titleText } from '@/lib/names';
import { ExhibitHall } from './exhibit-hall';
import { CopyResumeButton, HideButton } from './session-actions';
import { SessionFacts } from './session-facts';

export function SessionPage({ id }: { id: string }) {
  const { data, error, isFetching, refetch } = useQuery(sessionQuery(id));
  useDocumentTitle(data ? titleText(data.session) : null);

  const gone = error instanceof ApiError && error.notFound;
  if (!data || gone) {
    return (
      <PageFrame>
        <BackLink />
        {gone ? (
          <EmptyState title="There is no such session">
            <p>
              Nothing is stored under <Phrase>{id}</Phrase>. The link may be cut short, or the
              session's data was removed.
            </p>
          </EmptyState>
        ) : error ? (
          <EmptyState
            title={
              error instanceof ApiError && error.unreachable
                ? 'The Vitrine server did not answer'
                : 'This session could not be opened'
            }
            action={
              <Button variant="outline" disabled={isFetching} onClick={() => void refetch()}>
                {isFetching ? 'Trying again' : 'Try again'}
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
        ) : null}
      </PageFrame>
    );
  }

  const { session, items } = data;
  return (
    <PageFrame>
      <BackLink />
      <h1 className="mt-2.5 mb-2 break-words font-bold text-[24px] leading-[1.15] tracking-[-0.015em] sm:text-[30px]">
        <SessionTitle
          title={displayTitle(session)}
          ticketClassName="font-semibold text-muted-foreground"
        />
      </h1>
      <SessionFacts session={session} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <CopyResumeButton session={session} />
        <HideButton session={session} />
      </div>
      {session.summary && (
        <p className="mt-[18px] max-w-[68ch] whitespace-pre-wrap text-lg">{session.summary}</p>
      )}
      <ExhibitHall items={items} />
    </PageFrame>
  );
}
