import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { ApiError } from '@/api/client';
import { sessionQuery } from '@/api/queries';
import { EmptyState, Phrase } from '@/components/empty-state';
import { PageFrame } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { displayTitle, titleText } from '@/lib/names';
import { PageSkeleton } from '@/routes/root';
import { rememberVisit } from '../board/last-search';
import { ExhibitHall } from './exhibit-hall';
import { CopyResumeButton, SessionMenu } from './session-actions';
import { SessionFacts } from './session-facts';
import { useExhibitKeys } from './use-exhibit-keys';

export function SessionPage({ id }: { id: string }) {
  const { data, error, isFetching, refetch } = useQuery(sessionQuery(id));
  useDocumentTitle(data ? titleText(data.session) : null);
  useExhibitKeys();
  useEffect(() => rememberVisit(id), [id]);

  const gone = error instanceof ApiError && error.notFound;
  if (!data || gone) {
    return (
      <PageFrame crumb={gone || error ? 'Session' : null}>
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
              <Button
                variant="outline"
                size="sm"
                disabled={isFetching}
                onClick={() => void refetch()}
              >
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
        ) : (
          <PageSkeleton />
        )}
      </PageFrame>
    );
  }

  const { session, items } = data;
  const title = displayTitle(session);
  return (
    <PageFrame crumb={title.ticket ?? title.name}>
      <header className="flex flex-wrap items-start gap-x-8 gap-y-4">
        <div className="min-w-0 flex-[1_1_36rem]">
          <h1 className="break-words font-semibold text-[19px] leading-6 tracking-[-0.015em] sm:text-[22px] sm:leading-7">
            {title.ticket && <span className="mr-2 text-muted-foreground">{title.ticket}</span>}
            {title.name}
          </h1>
          <SessionFacts session={session} className="mt-2" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CopyResumeButton session={session} />
          <SessionMenu session={session} />
        </div>
      </header>
      {session.summary && (
        <p className="mt-5 max-w-[72ch] whitespace-pre-wrap text-[15px] leading-6">
          {session.summary}
        </p>
      )}
      <ExhibitHall items={items} />
    </PageFrame>
  );
}
