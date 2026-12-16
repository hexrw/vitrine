import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import { useMarkViewed } from '@/api/item-mutations';
import { activityQuery } from '@/api/page-queries';
import { boardQuery, sessionQuery } from '@/api/queries';
import { PageFrame } from '@/components/page-frame';
import { ConversationSection } from '@/features/chat/conversation-section';
import { PageError } from '@/features/errors/error-page';
import { GoneWays } from '@/features/errors/gone-ways';
import { NoticeStrip } from '@/features/inbox/notice-strip';
import { useOfferActions } from '@/features/palette/page-actions';
import { HeavyNotice } from '@/features/usage/heavy-notice';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { ERRORS } from '@/lib/glossary-errors';
import { TERMINAL } from '@/lib/glossary-terminal';
import { displayTitle, titleText } from '@/lib/names';
import { keyHint } from '@/lib/row-menu';
import { PageSkeleton } from '@/routes/root';
import { rememberVisit } from '../board/last-search';
import { IconPickerHost } from '../icons/picker-host';
import { onMac } from '../shortcuts/keys-view';
import { SessionTerminal } from '../terminal/session-terminal';
import { useInsights } from './insights/use-insights';
import { Overview } from './overview';
import { ScheduledBlock } from './scheduled-block';
import { BringBackOnOpen, CopyResumeButton, PinButton, SessionMenu } from './session-actions';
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
  const insights = useInsights(id, activity.data, card, data?.work);
  const markViewed = useMarkViewed(id);
  const gone = error instanceof ApiError && error.notFound;
  useDocumentTitle(data ? titleText(data.session) : gone ? ERRORS.gone.session.title : null);
  useExhibitKeys();
  useEffect(() => rememberVisit(id), [id]);

  // Its title, renamed in place: the button beside it, R, the page's menu and the palette.
  const [renaming, setRenaming] = useState(false);
  useOfferActions(
    data
      ? {
          title: titleText(data.session),
          actions: [
            {
              id: 'rename',
              label: TERMINAL.rename,
              hint: keyHint({ shortcut: 'session.rename' }, onMac()),
              disabled: null,
              run: () => setRenaming(true),
            },
          ],
        }
      : null,
  );

  // When the owner last looked, before this visit: what is newer is marked new on the rows.
  const [seenAt, setSeenAt] = useState<number | null | undefined>(undefined);
  const marked = useRef(false);
  useEffect(() => {
    if (!data || marked.current) return;
    marked.current = true;
    setSeenAt(data.session.viewedAt ?? null);
    markViewed.mutate();
  }, [data, markViewed]);

  if (!data || gone) {
    return (
      <PageFrame crumb={gone || error ? 'Session' : null}>
        {error ? (
          <PageError
            error={error}
            thing="session"
            retrying={isFetching}
            onTryAgain={() => void refetch()}
            goneActions={<GoneWays />}
          />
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
          <SessionMenu session={session} onRename={() => setRenaming(true)} />
        </>
      }
    >
      <IconPickerHost />
      <BringBackOnOpen session={session} />
      <NoticeStrip sessionId={session.id} className="mb-3" />
      <HeavyNotice sessionId={session.id} heavy={session.heavy} className="mb-3" />
      <Overview
        session={session}
        card={card}
        work={work}
        activity={activity.data}
        renaming={renaming}
        onRenaming={setRenaming}
      />
      <SessionTerminal session={session} liveWhere={data.liveWhere} />
      <ScheduledBlock wakeUps={data.wakeUps} />
      <ConversationSection session={session} />
      <SessionRows
        sessionId={session.id}
        cwd={session.cwd}
        items={items}
        records={work?.records ?? []}
        workItems={work?.workItems ?? []}
        pullRequests={work?.pullRequests ?? []}
        activity={activity.data}
        insights={insights}
        seenAt={seenAt ?? null}
        coverId={session.coverItemId ?? null}
        sections={data.sections ?? []}
      />
    </PageFrame>
  );
}
