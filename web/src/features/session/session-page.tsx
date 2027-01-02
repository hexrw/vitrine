import { BLOCKED } from '@shared/blocked-words';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { sessionBlockedQuery } from '@/api/blocked';
import { ApiError } from '@/api/client';
import { useMarkViewed } from '@/api/item-mutations';
import { activityQuery } from '@/api/page-queries';
import { boardQuery, sessionQuery } from '@/api/queries';
import { KindLine } from '@/components/kind-mark';
import { LongMark } from '@/components/long-mark';
import { PageFrame } from '@/components/page-frame';
import { StartOptionsLine } from '@/components/start-badge';
import { StateShape } from '@/components/state-shape';
import { StatusDot } from '@/components/status-dot';
import { ConversationSection } from '@/features/chat/conversation-section';
import { PageError } from '@/features/errors/error-page';
import { GoneWays } from '@/features/errors/gone-ways';
import { NoticeStrip } from '@/features/inbox/notice-strip';
import { SessionTypeButton } from '@/features/long/session-type';
import { useOfferActions } from '@/features/palette/page-actions';
import { isPairedDevice } from '@/features/remote/caller';
import { looking } from '@/features/terminal/looking';
import { HeavyNotice } from '@/features/usage/heavy-notice';
import { OverlapNote } from '@/features/worktrees/overlap-note';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { usePhoneLayout } from '@/hooks/use-phone';
import { loadLongBlock } from '@/lazy';
import { CHAT } from '@/lib/glossary-chat';
import { ERRORS } from '@/lib/glossary-errors';
import { ROW_MENU } from '@/lib/glossary-menus';
import { FRESH, TERMINAL } from '@/lib/glossary-terminal';
import { hostedTitle } from '@/lib/hosted';
import { displayTitle, titleText } from '@/lib/names';
import { openEntries } from '@/lib/open-with';
import { keyHint } from '@/lib/row-menu';
import { continueEntry } from '@/lib/session-can';
import { comingWait, isComing } from '@/lib/session-coming';
import { noTerminal } from '@/lib/session-kind';
import { todoPaletteEntries } from '@/lib/todo-menu';
import { cn } from '@/lib/utils';
import { PageSkeleton } from '@/routes/root';
import { BlockedSection } from '../blocked/blocked-section';
import { BlockerStrip } from '../blocked/blocker-strip';
import { rememberVisit } from '../board/last-search';
import { openFresh } from '../fresh/fresh-store';
import { IconPickerHost } from '../icons/picker-host';
import { onMac } from '../shortcuts/keys-view';
import { SessionTerminal } from '../terminal/session-terminal';
import { ContextBlock } from './context-block';
import { useInsights } from './insights/use-insights';
import { Overview } from './overview';
import { ScheduledBlock } from './scheduled-block';
import { copyResumeCommand, PinButton, SessionMenu } from './session-actions';
import { SessionRows } from './session-rows';
import { useSessionTodo } from './session-todo';
import { SessionViews, useHostedRecord, useOpenPane } from './session-views';
import { StoppedEarlyStrip } from './stopped-early';
import { useContinueHere, useSessionCan } from './use-continue-here';
import { useExhibitKeys } from './use-exhibit-keys';
import { runOpen, useOpenWith } from './use-open-with';

const LongBlock = lazy(() => loadLongBlock().then((m) => ({ default: m.LongBlock })));

const isNotFound = (error: unknown): boolean => error instanceof ApiError && error.notFound;

/** A line over the page, as wide as the column under it (session-rows.tsx). */
const STRIP = 'mx-auto mb-3 w-full max-w-[51.25rem]';

/**
 * One session's Overview, the first of its three views (Overview, Chat, Terminal): the answer
 * block, then the story of what it did with the index of every other block beside it
 * (session-rows.tsx). Opening the page tells the server the owner has seen it.
 */
export function SessionPage({ id }: { id: string }) {
  // Vitrine hosts it: its Chat and Terminal are the other two views (session-views.tsx).
  const hosted = useHostedRecord(id);
  const { data, error, errorUpdateCount, isFetching, refetch } = useQuery({
    ...sessionQuery(id),
    // Just started, the board may not have it yet: asked again until it does (lib/session-coming.ts).
    refetchInterval: ({ state }) =>
      isComing(hosted, isNotFound(state.error), state.errorUpdateCount) &&
      comingWait(state.errorUpdateCount),
  });
  // A session Vitrine does not run is blocked the same, by what it recorded itself.
  const standing = useQuery(sessionBlockedQuery(id)).data?.blockers;
  const activity = useQuery(activityQuery(id));
  // The board's card (always loaded) says what a waiting session needs and how far its plan is.
  const card = useQuery({
    ...boardQuery,
    select: (board) => board.sessions.find((s) => s.id === id),
  }).data;
  const insights = useInsights(id, activity.data, card, data?.work);
  const markViewed = useMarkViewed(id);
  const { stored, open: openPane } = useOpenPane(hosted);
  // What it asks of the owner, as To do lists it: answered and acted on here (session-todo.tsx).
  const todo = useSessionTodo(id);
  const notFound = isNotFound(error);
  const coming = isComing(hosted, notFound, errorUpdateCount);
  const gone = notFound && !coming;
  // What was asked for beside it meanwhile was not found either: asked again once it is there.
  const queryClient = useQueryClient();
  const came = useRef(false);
  useEffect(() => {
    if (coming) came.current = true;
    if (!data || !came.current) return;
    came.current = false;
    void queryClient.refetchQueries({
      type: 'active',
      predicate: ({ queryKey, state }) => queryKey[1] === id && isNotFound(state.error),
    });
  }, [coming, data, id, queryClient]);
  useDocumentTitle(data ? titleText(data.session) : gone ? ERRORS.gone.session.title : null);
  useExhibitKeys();
  useEffect(() => rememberVisit(id), [id]);

  // Its title, renamed in place: the button beside it, R, the page's menu and the palette.
  const [renaming, setRenaming] = useState(false);
  const phone = usePhoneLayout();
  const { can, cost } = useSessionCan(data?.session ?? null, data?.liveWhere);
  const here = continueEntry(can, cost);
  const goOn = useContinueHere();
  const programs = useOpenWith();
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
            // A new session from its handoff, as its Context block's button.
            ...(hosted?.handoffAt
              ? [
                  {
                    id: 'startFresh',
                    label: FRESH.action,
                    hint: null,
                    disabled: null,
                    run: () =>
                      openFresh({ ref: hosted.id, title: hostedTitle(hosted), session: hosted }),
                  },
                ]
              : []),
            // The other two views, while Vitrine hosts it: the one T opens names the key.
            ...(hosted
              ? (['chat', 'terminal'] as const).map((view) => ({
                  id: `view-${view}`,
                  label: view === 'chat' ? CHAT.showChat : CHAT.showTerminal,
                  hint: view === stored ? keyHint({ shortcut: 'session.chat' }, onMac()) : null,
                  disabled: view === 'terminal' ? noTerminal(hosted) : null,
                  run: () => openPane(view),
                }))
              : []),
            {
              id: 'copyResume',
              label: (isPairedDevice() ? ROW_MENU.onMac : ROW_MENU).copyResume,
              hint: null,
              disabled: null,
              run: () => copyResumeCommand(data.session),
            },
            // In the desktop app: its folder in the person's own programs, as its menu has them.
            ...(data.session.cwd ? openEntries(programs) : []).map(({ id: action, label }) => ({
              id: action,
              label,
              hint: null,
              disabled: null,
              run: () => runOpen(data.session.id, action),
            })),
            // Not in Vitrine: Continue in Vitrine, as its menu has it, or why not now.
            ...(here
              ? [
                  {
                    id: here.id,
                    label: here.label,
                    hint: null,
                    disabled: here.disabled ?? null,
                    note: here.note ?? null,
                    run: () => goOn.run(data.session),
                  },
                ]
              : []),
            // Its open items' actions, as their rows' menus name them, the item after the name.
            ...todoPaletteEntries(todo.items, todo.busy).map(({ item, entry, label }) => ({
              id: `todo-${item.record.id}-${entry.id}${entry.arg ?? ''}`,
              label,
              hint: null,
              disabled: entry.disabled ?? null,
              run: () => todo.run(item, entry.id, entry.arg),
            })),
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
  }, [data]);
  // Seen once the person does something here, not as the page loads: a session can have its address
  // opened in their browser, by a page of its own that leads on to it too.
  const { mutate: view } = markViewed;
  const known = seenAt !== undefined;
  useEffect(() => (known ? looking.whenLooked(() => view()) : undefined), [known, view]);

  if (!data || notFound) {
    return (
      <PageFrame crumb={error && !coming ? 'Session' : null}>
        {error && !coming ? (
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
  const named = [title.ticket, title.name].filter(Boolean).join(' ');
  const first = session.archived ? undefined : standing?.[0];
  const blocker = first ? { ...first, more: (standing?.length ?? 1) - 1 } : null;
  const mark = blocker ? (
    <StateShape shape="blocked" label={BLOCKED} />
  ) : (
    <StatusDot status={session.status} />
  );
  return (
    <PageFrame
      width="pane"
      // One row (docs/web.md, "The header"): the title with its state mark; Pin, the views and the
      // menu at the right.
      crumb={
        <>
          <span className="mr-1.5 inline-flex align-middle">{mark}</span>
          {named}
          {/* At a desk its type stands at the right, where it is changed; here the menu changes it. */}
          {phone && data.long?.mode === 'long' && (
            <span className="ml-1 inline-flex align-middle">
              <LongMark long />
            </span>
          )}
        </>
      }
      session={{
        title: named,
        icon: session.icon,
        seed: session.id,
        mark,
      }}
      actions={
        <>
          {/* On a phone the views and Pin are in the one menu (docs/web.md, "On a phone"). */}
          {!phone && data.long !== undefined && !session.archived && (
            <SessionTypeButton
              target={{ ref: session.id, title: named }}
              long={data.long?.mode === 'long'}
            />
          )}
          {!phone && <PinButton session={session} />}
          {/* Right before the menu, as in the Sessions page's bar: it stays put between views. */}
          {!phone && <SessionViews hosted={hosted} />}
          <SessionMenu
            session={session}
            hosted={hosted}
            onRename={() => setRenaming(true)}
            carryOn={data.carryOns?.find((c) => c.state === 'held') ?? null}
            liveWhere={data.liveWhere}
            long={data.long}
          />
        </>
      }
    >
      <IconPickerHost />
      <BlockerStrip blocker={blocker} hostedId={hosted?.id ?? null} className={STRIP} />
      <NoticeStrip sessionId={session.id} className={STRIP} />
      <HeavyNotice sessionId={session.id} heavy={session.heavy} className={STRIP} />
      {hosted && (
        <StoppedEarlyStrip session={hosted} className={cn('card card-pad-compact', STRIP)} />
      )}
      <SessionRows
        sessionId={session.id}
        cwd={session.cwd}
        items={items}
        records={work?.records ?? []}
        checksLinked={work?.checksLinked === true}
        workItems={work?.workItems ?? []}
        pullRequests={work?.pullRequests ?? []}
        activity={activity.data}
        insights={insights}
        seenAt={seenAt ?? null}
        coverId={session.coverItemId ?? null}
        sections={data.sections ?? []}
        todo={todo}
        top={
          <>
            <Overview
              session={session}
              items={items}
              card={card}
              work={work}
              activity={activity.data}
              renaming={renaming}
              onRenaming={setRenaming}
              todo={todo}
              branchOf={data.branchOf}
              branches={data.branches}
              rewoundFrom={data.rewoundFrom}
              rewoundTo={data.rewoundTo}
              continuedIn={data.continuedIn}
              continuedFrom={data.continuedFrom}
            />
            {/* How Vitrine started it (its start options), under its folder. */}
            {hosted && <KindLine session={hosted} className="mt-3 px-1" />}
            {hosted && <StartOptionsLine options={hosted.startOptions} className="mt-3 px-1" />}
            <OverlapNote overlaps={data.overlaps} className="mt-3 px-1" />
            {/* Hosted, its terminal is the bar's Terminal view; otherwise where it runs, or
                Continue in Vitrine. */}
            {!hosted && <SessionTerminal session={session} liveWhere={data.liveWhere} />}
            {data.long && (
              <Suspense fallback={null}>
                <LongBlock sessionId={session.id} />
              </Suspense>
            )}
            <ScheduledBlock
              selfControl={data.selfControl}
              wakeUps={data.wakeUps}
              carryOns={data.carryOns}
            />
            <BlockedSection sessionId={session.id} />
            <ContextBlock hosted={hosted} compactions={data.compactions} />
          </>
        }
        conversation={<ConversationSection session={session} liveWhere={data.liveWhere} />}
      />
    </PageFrame>
  );
}
