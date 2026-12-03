import type { Density, SessionStatus } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import {
  lazy,
  type ReactNode,
  Suspense,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from 'react';
import { usePatchSettings, useSetHidden, useSetPinned } from '@/api/mutations';
import { boardQuery, settingsQuery } from '@/api/queries';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Skeleton } from '@/components/ui/skeleton';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { useStored } from '@/hooks/use-stored';
import {
  type BoardEntry,
  type BoardSort,
  type BoardTally,
  boardTally,
  byStatus,
  filterSessions,
  hasHidden,
  isBoardSort,
  projectCounts,
  STATUS_LABEL,
  STATUSES,
  sortEntries,
  splitPinned,
  toEntries,
} from '@/lib/board';
import {
  type BoardSearch,
  type BoardSearchInput,
  type BoardView,
  effectiveView,
  toFilters,
} from '@/lib/search';
import { BoardColumns, PinnedGroup, preloadVirtualGrid, type Reveal } from './board-columns';
import { BoardToolbar } from './board-toolbar';
import { entryTitle } from './entry-title';
import type { BoardKeysApi } from './use-board-keys';

// What the board rarely shows loads when it does: the list layout and the empty states.
const BoardList = lazy(() => import('./board-list').then((m) => ({ default: m.BoardList })));
// The keyboard comes just after the first paint: nothing on screen needs it to draw.
const BoardKeys = lazy(() => import('./board-keys'));
const NoSessions = lazy(() => import('./board-empty').then((m) => ({ default: m.NoSessions })));
const NothingNew = lazy(() => import('./board-empty').then((m) => ({ default: m.NothingNew })));
const NoMatch = lazy(() => import('./board-empty').then((m) => ({ default: m.NoMatch })));
const Unreachable = lazy(() => import('./board-empty').then((m) => ({ default: m.Unreachable })));

function Later({ children }: { children: ReactNode }) {
  return <Suspense fallback={<BoardSkeleton bare />}>{children}</Suspense>;
}

const entryName = (entry: BoardEntry) => {
  const title = entryTitle(entry);
  return title.ticket ? `${title.ticket} ${title.name}` : title.name;
};

const sessionIds = (entry: BoardEntry) =>
  entry.kind === 'ticket' ? entry.sessions.map((s) => s.id) : [entry.session.id];

const parseSort = (raw: string | null): BoardSort => (isBoardSort(raw) ? raw : 'active');
const parseOpened = (raw: string | null): SessionStatus[] =>
  (raw ?? '')
    .split(',')
    .filter((s): s is SessionStatus => (STATUSES as readonly string[]).includes(s));

export function BoardPage({
  search,
  defaultView,
  onSearchChange,
}: {
  search: BoardSearch;
  defaultView: BoardView;
  onSearchChange: (patch: BoardSearchInput) => void;
}) {
  const { data, error, refetch, isFetching } = useQuery(boardQuery);
  const settings = useQuery(settingsQuery).data?.settings;
  const patchSettings = usePatchSettings();
  const now = useNow();
  const [sort, setSort] = useStored('vitrine.board.sort', parseSort);
  const [opened, setOpened] = useStored('vitrine.board.columns', parseOpened, (v) => v.join(','));
  const density: Density = settings?.density ?? 'comfortable';
  const view = effectiveView(search, defaultView);
  const filters = { ...toFilters(search), hiddenProjects: settings?.hiddenProjects ?? [] };
  const query = useDeferredValue(filters.query);
  const sessions = data?.sessions ?? [];
  const visible = filterSessions(sessions, { ...filters, query });
  const grouping = view.group;
  const entries = sortEntries(toEntries(visible, grouping), sort);
  const { pinned, rest } = splitPinned(entries);
  const projects = projectCounts(sessions, filters.showHidden);
  const tally = boardTally(sessions);
  const [reveal] = useState<Reveal>(() => new Map());
  const setHidden = useSetHidden();
  const setPinned = useSetPinned();
  const list = view.layout === 'list';
  // Once the board has painted, fetch what opening a long column needs.
  useEffect(() => {
    const id = window.setTimeout(preloadVirtualGrid, 1500);
    return () => window.clearTimeout(id);
  }, []);
  useDocumentTitle(search.unread ? 'Unread' : search.project ? search.project : null);
  const keys = useRef<BoardKeysApi | null>(null);
  const focusLater = (session: string) => keys.current?.focusLater(session);

  // What h and p did, in a toast with a way back; the undo's own toast offers none. Sonner
  // loads with the first toast, so the board's first load does not carry it.
  const changeHidden = (ids: readonly string[], archived: boolean, name: string, undo = true) =>
    setHidden.mutate(
      { ids, archived },
      {
        onSuccess: async () => {
          const { toast } = await import('sonner');
          toast.success(archived ? `Hidden: ${name}` : `Back on the board: ${name}`, {
            action: undo
              ? {
                  label: 'Undo',
                  onClick: () => {
                    const first = ids[0];
                    if (first) focusLater(first);
                    changeHidden(ids, !archived, name, false);
                  },
                }
              : undefined,
          });
        },
        onError: async (failure) => {
          const { toast } = await import('sonner');
          toast.error(archived ? `Could not hide ${name}` : `Could not show ${name}`, {
            description: failure.message,
          });
        },
      },
    );

  const pin = (entry: BoardEntry) => {
    const next = !entry.pinned;
    setPinned.mutate(
      { ids: sessionIds(entry), pinned: next },
      {
        onError: async (failure) => {
          const { toast } = await import('sonner');
          toast.error(
            next ? `Could not pin ${entryName(entry)}` : `Could not unpin ${entryName(entry)}`,
            {
              description: failure.message,
            },
          );
        },
      },
    );
  };

  const columns = byStatus(rest);
  const keyOptions = {
    entries,
    groups: list
      ? [{ id: 'list', keys: entries.map((e) => e.key) }]
      : [
          { id: 'pinned', keys: pinned.map((e) => e.key) },
          ...STATUSES.map((status) => ({ id: status, keys: columns[status].map((e) => e.key) })),
        ],
    grouping,
    reveal,
    hidesFromView: !filters.showHidden,
    onToggleGroup: () => onSearchChange({ group: grouping === 'tickets' ? 'sessions' : 'tickets' }),
    onHide: (entry: BoardEntry) =>
      changeHidden(sessionIds(entry), !entry.archived, entryName(entry)),
    onPin: pin,
  };

  let body: ReactNode;
  if (!data) {
    body = error ? (
      <Later>
        <Unreachable error={error} retrying={isFetching} onRetry={() => void refetch()} />
      </Later>
    ) : (
      <BoardSkeleton bare />
    );
  } else if (sessions.length === 0) {
    body = (
      <Later>
        <NoSessions />
      </Later>
    );
  } else if (entries.length === 0) {
    body = (
      <Later>
        {search.unread ? (
          <NothingNew onShowAll={() => onSearchChange({ unread: false })} />
        ) : (
          <NoMatch
            onClear={() => onSearchChange({ q: '', project: '', evidence: false, unread: false })}
          />
        )}
      </Later>
    );
  } else if (list) {
    body = (
      <Later>
        <BoardList entries={entries} now={now} reveal={reveal} />
      </Later>
    );
  } else {
    body = (
      <>
        <PinnedGroup entries={pinned} now={now} density={density} reveal={reveal} onPin={pin} />
        <BoardColumns
          entries={rest}
          now={now}
          density={density}
          reveal={reveal}
          opened={opened}
          onOpenedChange={setOpened}
          onPin={pin}
        />
      </>
    );
  }

  return (
    <PageFrame>
      <Suspense fallback={null}>
        <BoardKeys options={keyOptions} api={keys} />
      </Suspense>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <PageTitle>Sessions</PageTitle>
        {data ? <Tally tally={tally} /> : !error && <Skeleton className="h-4 w-64 self-center" />}
      </div>
      {data && sessions.length > 0 && (
        <BoardToolbar
          search={search}
          view={view}
          projects={projects}
          shown={entries.length}
          showHiddenToggle={hasHidden(sessions)}
          unread={tally.unread}
          sort={sort}
          density={density}
          onSort={setSort}
          onDensity={(next) => patchSettings.mutate({ density: next })}
          onChange={onSearchChange}
        />
      )}
      {body}
    </PageFrame>
  );
}

/** The board's finding, first: what waits on you, what is working, what has something to show. */
function Tally({ tally }: { tally: BoardTally }) {
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-waiting" />
        {tally.waiting === 0 ? (
          'Nothing waits on you'
        ) : (
          <span className="font-medium text-foreground">{tally.waiting} waiting on you</span>
        )}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-busy" />
        {tally.working} working
      </span>
      {tally.unread > 0 && (
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 rounded-full bg-primary" />
          {tally.unread} with something new
        </span>
      )}
      <span>{tally.withEvidence} with something to show</span>
    </p>
  );
}

/** The board's shape while it loads: the title, the toolbar and the four columns. */
export function BoardSkeleton({ bare = false }: { bare?: boolean }) {
  return (
    <div role="status" aria-label="Loading the board">
      {!bare && (
        <>
          <Skeleton className="h-7 w-40" />
          <div className="mt-4 mb-5 flex gap-3">
            <Skeleton className="h-8 w-44 rounded-full" />
            <Skeleton className="h-8 w-64 rounded-full" />
            <Skeleton className="h-8 w-56 rounded-full" />
          </div>
        </>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)_3.25rem_3.25rem]">
        {STATUSES.map((status) =>
          status === 'idle' || status === 'ended' ? (
            <Skeleton key={status} className="h-12 rounded-2xl lg:h-48" />
          ) : (
            <div key={status} className="grid gap-3">
              <p className="font-medium text-muted-foreground text-sm">{STATUS_LABEL[status]}</p>
              <Skeleton className="h-[184px] w-full rounded-2xl" />
            </div>
          ),
        )}
      </div>
    </div>
  );
}
