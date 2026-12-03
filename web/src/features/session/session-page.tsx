import { useQuery } from '@tanstack/react-query';
import { SearchX, ServerOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import { useMarkViewed } from '@/api/item-mutations';
import { activityQuery, boardQuery, sessionQuery } from '@/api/queries';
import { EmptyState, Phrase } from '@/components/empty-state';
import { PageFrame } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { displayTitle, titleText } from '@/lib/names';
import { PageSkeleton } from '@/routes/root';
import { rememberVisit } from '../board/last-search';
import { useInsights } from './insights/use-insights';
import { Overview } from './overview';
import { CopyResumeButton, PinButton, SessionMenu } from './session-actions';
import { SessionRows } from './session-rows';
import { useExhibitKeys } from './use-exhibit-keys';

/**
 * One session: the overview on first look, then a collapsed row per section of
 * evidence, per kind of work record and for the activity. Opening the page
 * tells the server the owner has seen it.
 */
export function SessionPage({ id }: { id: string }) {
  const { data, error, isFetching, refetch } = useQuery(sessionQuery(id));
  const activity = useQuery(activityQuery(id));
  // The board's card (always loaded) says what a waiting session needs and how far its plan is.
  const card = useQuery({
    ...boardQuery,
    select: (board) => board.sessions.find((s) => s.id === id),
  }).data;
  const insights = useInsights(id, activity.data, card);
  const markViewed = useMarkViewed(id);
  useDocumentTitle(data ? titleText(data.session) : null);
  useExhibitKeys();
  useEffect(() => rememberVisit(id), [id]);

  // When the owner last looked, before this visit: what is newer is marked new on the rows.
  const [seenAt, setSeenAt] = useState<number | null | undefined>(undefined);
  const marked = useRef(false);
  useEffect(() => {
    if (!data || marked.current) return;
    marked.current = true;
    setSeenAt(data.session.viewedAt ?? null);
    markViewed.mutate();
  }, [data, markViewed]);

  const gone = error instanceof ApiError && error.notFound;
  if (!data || gone) {
    return (
      <PageFrame crumb={gone || error ? 'Session' : null}>
        {gone ? (
          <EmptyState icon={SearchX} title="There is no such session">
            <p>
              Nothing is stored under <Phrase>{id}</Phrase>. The link may be cut short, or the
              session's data was removed. ⌘K finds a session by its name.
            </p>
          </EmptyState>
        ) : error ? (
          <EmptyState
            icon={ServerOff}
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

  const { session, items, work } = data;
  const title = displayTitle(session);
  return (
    <PageFrame
      crumb={title.ticket ?? title.name}
      actions={
        <>
          <PinButton session={session} />
          <CopyResumeButton session={session} />
          <SessionMenu session={session} />
        </>
      }
    >
      <Overview session={session} card={card} work={work} activity={activity.data} />
      <SessionRows
        sessionId={session.id}
        items={items}
        records={work?.records ?? []}
        activity={activity.data}
        insights={insights}
        seenAt={seenAt ?? null}
        coverId={session.coverItemId ?? null}
      />
    </PageFrame>
  );
}
