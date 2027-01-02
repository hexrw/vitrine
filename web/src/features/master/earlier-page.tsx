// The master's earlier conversations (docs/master.md, "Earlier conversations"): the list, the one
// left last first, each with its first words, its last use, its length and when it is deleted; and
// one of them (`?id=`), to read, with one action: Continue this conversation. Delete now is in a
// line's menu and in the bar of the one read, with Undo in its toast.
import type { MasterEarlier, MasterEarlierList } from '@shared/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useRouter } from '@tanstack/react-router';
import { type ReactNode, useMemo } from 'react';
import { ApiError } from '@/api/client';
import { hostedSessionsQuery } from '@/api/hosted';
import {
  continueEarlier,
  deleteEarlier,
  keepEarlier,
  masterEarlier,
  readEarlier,
} from '@/api/master';
import { BACK_LOOK, BackFace } from '@/components/bar-back';
import { EmptyLine } from '@/components/empty-state';
import { Line, lineClass } from '@/components/line';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { GROUP, GROUP_NOTE } from '@/components/page-group';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ConversationColumn } from '@/features/conversation/column';
import { ReadOnly } from '@/features/conversation/read-only';
import { toastFailure } from '@/features/errors/toast-failure';
import { toastUndo } from '@/features/todo/undo';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { MASTER, MASTER_EARLIER } from '@/lib/glossary';
import { EARLIER_TEXT } from '@/lib/glossary-master';
import { ROW_MENU } from '@/lib/glossary-menus';
import { repliesUnder } from '@/lib/master';
import {
  continueNote,
  deletedIn,
  type EarlierAction,
  earlierLine,
  earlierMenu,
  earlierTitle,
} from '@/lib/master-earlier';
import { cn } from '@/lib/utils';
import { Message } from './master-message';
import { rememberMaster } from './master-state';

const LIST_KEY = ['master', 'earlier'] as const;

/** Continue and Delete now, the same from the list and from the conversation that is read. */
function useEarlierActions() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const show = (list: MasterEarlierList) => queryClient.setQueryData(LIST_KEY, list);
  const go = useMutation({
    mutationFn: continueEarlier,
    onSuccess: (state) => {
      rememberMaster(state);
      void queryClient.invalidateQueries({ queryKey: LIST_KEY });
      void navigate({ to: '/master' });
    },
    onError: (error) => toastFailure(EARLIER_TEXT.continueFailed, error),
  });
  const remove = useMutation({
    mutationFn: deleteEarlier,
    onSuccess: (list, id) => {
      show(list);
      const undo = () =>
        void keepEarlier(id).then(show, (error: unknown) =>
          toastFailure(EARLIER_TEXT.keepFailed, error),
        );
      toastUndo(EARLIER_TEXT.deleted, undo, EARLIER_TEXT.deletedNote);
      // Forgotten once nothing shows it, so it is not asked for again while the list comes.
      void navigate({ to: '/master/earlier', search: {}, replace: true }).then(() =>
        queryClient.removeQueries({ queryKey: [...LIST_KEY, id] }),
      );
    },
    onError: (error) => toastFailure(EARLIER_TEXT.deleteFailed, error),
  });
  return { go, remove, busy: go.isPending || remove.isPending };
}

export function EarlierPage({ id }: { id: string | null }): ReactNode {
  return id ? <EarlierConversation key={id} id={id} /> : <EarlierList />;
}

function LoadError({ error }: { error: unknown }): ReactNode {
  return (
    <p role="alert" className="px-3 text-destructive text-sm">
      {error instanceof Error ? error.message : String(error)}
    </p>
  );
}

function EarlierList(): ReactNode {
  useDocumentTitle(MASTER_EARLIER);
  const navigate = useNavigate();
  const now = useNow();
  const { data, error } = useQuery({
    queryKey: LIST_KEY,
    queryFn: masterEarlier,
    refetchOnMount: 'always',
  });
  const actions = useEarlierActions();
  const menu = useRowMenu<MasterEarlier>((a, b) => a.id === b.id);
  const list = data?.conversations ?? [];
  const run = (c: MasterEarlier, action: EarlierAction) => {
    if (action === 'open') void navigate({ to: '/master/earlier', search: { id: c.id } });
    else if (action === 'continue') actions.go.mutate(c.id);
    else actions.remove.mutate(c.id);
  };
  return (
    <PageFrame
      ground="grouped"
      width="reading"
      crumb={EARLIER_TEXT.title}
      underBoard={false}
      parents={[
        <Link key="master" to="/master">
          {MASTER}
        </Link>,
      ]}
      back={
        <Button asChild variant="ghost" size="sm" className={BACK_LOOK}>
          <Link to="/master">
            <BackFace name={MASTER} />
          </Link>
        </Button>
      }
      count={list.length > 0 ? list.length : undefined}
    >
      <div className="flex flex-col gap-2">
        <PageTitle>{EARLIER_TEXT.title}</PageTitle>
        {error && !data && <LoadError error={error} />}
        {!data && !error && <Skeleton className="h-24 rounded-lg" />}
        {data && list.length === 0 && <EmptyLine>{EARLIER_TEXT.empty(data.keepDays)}</EmptyLine>}
        {list.length > 0 && (
          <ul className={GROUP} aria-label={EARLIER_TEXT.title}>
            {list.map((c) => (
              <li
                key={c.id}
                data-earlier={c.id}
                className="flex min-w-0 items-center gap-1 rounded-sm pr-1 hover:bg-fill"
                {...menu.triggers(c)}
              >
                <Link
                  to="/master/earlier"
                  search={{ id: c.id }}
                  className={cn(lineClass({ two: true }), 'min-w-0 flex-1 hover:bg-transparent')}
                >
                  <Line facts={ago(c.lastAt, now)} second={earlierLine(c, now)}>
                    {earlierTitle(c)}
                  </Line>
                </Link>
                <MoreButton
                  name={earlierTitle(c)}
                  expanded={menu.isOpenFor(c)}
                  onOpen={(button) => menu.openAt(c, button, 'button')}
                  className="pointer-coarse:size-11"
                />
              </li>
            ))}
          </ul>
        )}
        {data && (
          <p className={GROUP_NOTE} data-earlier-kept="">
            {EARLIER_TEXT.kept(data.keepDays)}{' '}
            <Button asChild variant="link" size="sm" className="h-auto p-0 text-link text-xs">
              <Link to="/settings" search={{ q: EARLIER_TEXT.setting }}>
                {EARLIER_TEXT.change}
              </Link>
            </Button>
          </p>
        )}
      </div>
      <RowMenu menu={menu} label={(c) => ROW_MENU.menuFor(earlierTitle(c))}>
        {(c) => <MenuEntries<EarlierAction> entries={earlierMenu()} run={(id) => run(c, id)} />}
      </RowMenu>
    </PageFrame>
  );
}

/** One of them, to read: nothing in it can be pressed until it is continued. */
function EarlierConversation({ id }: { id: string }): ReactNode {
  const router = useRouter();
  const now = useNow();
  const { data, error } = useQuery({
    queryKey: [...LIST_KEY, id],
    queryFn: () => readEarlier(id),
    refetchOnMount: 'always',
    retry: false,
  });
  const sessions = useQuery(hostedSessionsQuery).data?.sessions;
  const actions = useEarlierActions();
  const title = data ? earlierTitle(data) : EARLIER_TEXT.title;
  // Deleted, or the current one: an address kept, or another page that was quicker.
  const gone = error instanceof ApiError && (error.status === 404 || error.status === 409);
  useDocumentTitle(title);
  const messages = data?.messages ?? [];
  const under = useMemo(() => repliesUnder(data?.messages ?? []), [data]);
  return (
    <PageFrame
      crumb={title}
      underBoard={false}
      parents={[
        <Link key="master" to="/master">
          {MASTER}
        </Link>,
        <Link key="earlier" to="/master/earlier">
          {EARLIER_TEXT.title}
        </Link>,
      ]}
      back={
        <Button asChild variant="ghost" size="sm" className={BACK_LOOK}>
          <Link to="/master/earlier">
            <BackFace name={EARLIER_TEXT.title} />
          </Link>
        </Button>
      }
      actions={
        data && (
          <Button
            variant="ghost"
            size="sm"
            disabled={actions.busy}
            onClick={() => actions.remove.mutate(id)}
          >
            {EARLIER_TEXT.delete}
          </Button>
        )
      }
    >
      <ConversationColumn className="-mb-12 flex min-h-[calc(100dvh-var(--bar-h)-0.75rem-var(--hidden-line,0px))] flex-col gap-4 phone:-mb-5! phone:min-h-[calc(100dvh-var(--phone-bar)-env(safe-area-inset-top)-var(--bar-h)-0.75rem-var(--hidden-line,0px))]!">
        <PageTitle>{title}</PageTitle>
        {error &&
          !data &&
          (gone ? <EmptyLine>{EARLIER_TEXT.gone}</EmptyLine> : <LoadError error={error} />)}
        {!data && !error && <Skeleton className="h-40 rounded-lg" />}
        {data && (
          <>
            <ReadOnly.Provider value={true}>
              <ol aria-label={title} data-reading="" className="grid gap-4">
                {messages.map((m) =>
                  m.note?.card && under.has(m.note.card) ? null : (
                    <Message
                      key={m.id}
                      message={m}
                      answering={false}
                      now={now}
                      go={(path) => void router.history.push(path)}
                      run={async () => false}
                      onReply={() => {}}
                      under={under}
                      hostedOf={(hosted) => sessions?.find((h) => h.id === hosted)}
                    />
                  ),
                )}
              </ol>
            </ReadOnly.Provider>
            <div className="sticky bottom-0 -mx-1 mt-auto grid justify-items-start gap-2 border-t bg-background p-1 pt-3 pb-3 phone:justify-items-stretch">
              <p className="text-muted-foreground text-xs">
                {deletedIn(data.deleteAt, now)}. {continueNote(data)}
              </p>
              <Button
                className="pointer-coarse:h-11"
                disabled={actions.busy}
                onClick={() => actions.go.mutate(id)}
              >
                {EARLIER_TEXT.continue}
              </Button>
            </div>
          </>
        )}
      </ConversationColumn>
    </PageFrame>
  );
}
