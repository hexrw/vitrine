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
import { useSetHidden, useSetPinned } from '@/api/mutations';
import { useNowPoller } from '@/api/now';
import { boardQuery, settingsQuery } from '@/api/queries';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { SkipTarget } from '@/components/skip-links';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { isPairedDevice } from '@/features/remote/caller';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { useSaveSetting } from '@/hooks/use-save-setting';
import { useStored } from '@/hooks/use-stored';
import {
  type BoardEntry,
  type BoardSort,
  type BoardTally,
  boardSections,
  boardTally,
  choicesWord,
  countLabel,
  filterSessions,
  flowView,
  hasHidden,
  isBoardSort,
  parseChoices,
  projectCounts,
  type SectionChoice,
  type SectionChoices,
  type SectionId,
  STATUSES,
  sortEntries,
  toEntries,
} from '@/lib/board';
import { askingWords, EVERYTHING, REMOVE_FOR_GOOD } from '@/lib/glossary';
import {
  type BoardSearch,
  type BoardSearchInput,
  type BoardView,
  effectiveView,
  toFilters,
} from '@/lib/search';
import { BoardFlow, useFirstScreen } from './board-flow';
import { BoardToolbar } from './board-toolbar';
import { CardGrid, preloadVirtualGrid, type Reveal } from './card-grid';
import { CardMenuHost } from './card-menu-host';
import { entryTitle } from './entry-title';
import type { BoardKeysApi } from './use-board-keys';

// What the board rarely shows loads when it does: the columns and list layouts and the empty
// states.
const BoardList = lazy(() => import('./board-list').then((m) => ({ default: m.BoardList })));
const BoardColumns = lazy(() =>
  import('./board-columns').then((m) => ({ default: m.BoardColumns })),
);
// The keyboard comes just after the first paint: nothing on screen needs it to draw.
const BoardKeys = lazy(() => import('./board-keys'));
// Remove for good, from the Archived view: loaded only when asked for.
const RemoveForGoodDialog = lazy(() =>
  import('../session/remove-for-good-dialog').then((m) => ({ default: m.RemoveForGoodDialog })),
);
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

const parseSort = (raw: string | null): BoardSort | null => (isBoardSort(raw) ? raw : null);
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
  const saveSetting = useSaveSetting();
  const now = useNow();
  // The order this browser chose, else the owner's default; choosing the default stores nothing.
  const [chosenSort, setChosenSort] = useStored('vitrine.board.sort', parseSort, (v) => v ?? '');
  const defaultSort: BoardSort = settings?.boardSort ?? 'active';
  const sort = chosenSort ?? defaultSort;
  const setSort = (next: BoardSort) => setChosenSort(next === defaultSort ? null : next);
  const [opened, setOpened] = useStored('vitrine.board.columns', parseOpened, (v) => v.join(','));
  const [choices, setChoices] = useStored('vitrine.board.sections', parseChoices, choicesWord);
  const density: Density = settings?.density ?? 'comfortable';
  const view = effectiveView(search, defaultView);
  const filters = { ...toFilters(search), hiddenProjects: settings?.hiddenProjects ?? [] };
  const query = useDeferredValue(filters.query);
  const sessions = data?.sessions ?? [];
  // What working sessions do now, for their cards (api/now.ts).
  useNowPoller(sessions.some((s) => s.status === 'busy'));
  const visible = filterSessions(sessions, { ...filters, query });
  const grouping = view.group;
  const entries = sortEntries(toEntries(visible, grouping), sort);
  const first = useFirstScreen(density);
  const sections = flowView(boardSections(entries, choices), {
    room: first.room,
    cols: first.cols,
    density,
  });
  const refs = new Map((data?.projects ?? []).map((p) => [p.name, p]));
  const projects = projectCounts(sessions, filters.archivedOnly === true).map((p) => ({
    ...p,
    ref: refs.get(p.project),
  }));
  const tally = boardTally(sessions);
  // The Archived view: every archived session shown under the filter, for Remove for good.
  const archivedShown = filters.archivedOnly === true ? visible.filter((s) => s.archived) : [];
  const [forGood, setForGood] = useState<string[] | null>(null);
  const [reveal] = useState<Reveal>(() => new Map());
  const setHidden = useSetHidden();
  const setPinned = useSetPinned();
  const layout = view.layout;
  // Once the board has painted, fetch what opening a long section needs.
  useEffect(() => {
    const id = window.setTimeout(preloadVirtualGrid, 1500);
    return () => window.clearTimeout(id);
  }, []);
  useDocumentTitle(search.unread ? 'Unread' : search.project ? search.project : EVERYTHING);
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
          toast.success(archived ? `Archived: ${name}` : `Back on the board: ${name}`, {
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
          const { toastFailure } = await import('@/features/errors/toast-failure');
          toastFailure(
            archived ? `Could not archive ${name}` : `Could not bring back ${name}`,
            failure,
            {
              retry: () => changeHidden(ids, archived, name, undo),
            },
          );
        },
      },
    );

  const pin = (entry: BoardEntry) => {
    const next = !entry.pinned;
    setPinned.mutate(
      { ids: sessionIds(entry), pinned: next },
      {
        onError: async (failure) => {
          const { toastFailure } = await import('@/features/errors/toast-failure');
          toastFailure(
            next ? `Could not pin ${entryName(entry)}` : `Could not unpin ${entryName(entry)}`,
            failure,
            { retry: () => pin(entry) },
          );
        },
      },
    );
  };

  // The owner's choice, remembered: a heading closes what shows (whole or in part) and opens
  // what is closed; Show all opens a partly open section in full.
  const choose = (id: SectionId, choice: SectionChoice) => {
    const next: SectionChoices = { ...choices };
    next[id] = choice;
    setChoices(next);
  };
  const toggle = (id: SectionId) => {
    const section = sections.find((s) => s.id === id);
    if (section?.collapsible) choose(id, section.view === 'closed' ? 'open' : 'closed');
  };
  // o on a partly open section shows the rest; on any other, it opens or closes.
  const toggleByKey = (id: SectionId) => {
    if (sections.find((s) => s.id === id)?.view === 'peek') choose(id, 'open');
    else toggle(id);
  };

  const keyOptions = {
    entries,
    layout,
    sections,
    grouping,
    reveal,
    onToggleGroup: () => onSearchChange({ group: grouping === 'tickets' ? 'sessions' : 'tickets' }),
    onToggleSection: toggleByKey,
    onToggleColumn: (status: SessionStatus) =>
      setOpened(opened.includes(status) ? opened.filter((s) => s !== status) : [...opened, status]),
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
            onClear={() =>
              onSearchChange({ q: '', project: '', evidence: false, unread: false, check: false })
            }
          />
        )}
      </Later>
    );
  } else if (layout === 'list') {
    body = (
      <Later>
        <BoardList entries={entries} now={now} reveal={reveal} />
      </Later>
    );
  } else if (layout === 'columns') {
    body = (
      <Later>
        <BoardColumns
          entries={entries}
          density={density}
          opened={opened}
          onOpenedChange={setOpened}
          grid={(lane, list) => (
            <CardGrid
              lane={lane}
              entries={list}
              now={now}
              density={density}
              reveal={reveal}
              onPin={pin}
            />
          )}
        />
      </Later>
    );
  } else {
    body = (
      <BoardFlow
        sections={sections}
        rootRef={first.ref}
        now={now}
        density={density}
        reveal={reveal}
        onToggle={toggle}
        onShowAll={(id) => choose(id, 'open')}
        onPin={pin}
      />
    );
  }

  return (
    <PageFrame>
      <Suspense fallback={null}>
        <BoardKeys options={keyOptions} api={keys} />
      </Suspense>
      {/* A card's menu: Archive and Pin do what h and p do, through the board's keys once loaded. */}
      <CardMenuHost
        onHide={(entry) => (keys.current ? keys.current.hide(entry) : keyOptions.onHide(entry))}
        onPin={(entry) => (keys.current ? keys.current.pin(entry) : keyOptions.onPin(entry))}
      />
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <PageTitle>{EVERYTHING}</PageTitle>
        {data ? <Tally tally={tally} /> : !error && <Skeleton className="h-4 w-64 self-center" />}
        {archivedShown.length > 0 && !isPairedDevice() && (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto self-center text-muted-foreground"
            data-remove-for-good-button=""
            onClick={() => setForGood(archivedShown.map((s) => s.id))}
          >
            {REMOVE_FOR_GOOD.allShown(archivedShown.length)}
          </Button>
        )}
      </div>
      {forGood && (
        <Suspense fallback={null}>
          <RemoveForGoodDialog ids={forGood} onClose={() => setForGood(null)} />
        </Suspense>
      )}
      {data && sessions.length > 0 && (
        <BoardToolbar
          search={search}
          view={view}
          projects={projects}
          shown={countLabel(entries)}
          showHiddenToggle={hasHidden(sessions)}
          unread={tally.unread}
          toCheck={tally.toCheck}
          sort={sort}
          density={density}
          onSort={setSort}
          onDensity={(next) => saveSetting({ density: next })}
          onChange={onSearchChange}
        />
      )}
      {/* The cards: Skip to the list lands on the first; the arrows and j, k move between them. */}
      <div data-page-list="">
        {data && sessions.length > 0 && <SkipTarget />}
        {body}
      </div>
    </PageFrame>
  );
}

/** The board's finding, first: what waits on you, what is working, what has something to show. */
function Tally({ tally }: { tally: BoardTally }) {
  'use no memo';
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        {/* The orange dot only while a session asks: orange is "waiting on you" and nothing else. */}
        {tally.waiting === 0 ? (
          askingWords(0)
        ) : (
          <>
            <span aria-hidden="true" className="size-2 rounded-full bg-waiting" />
            <span className="font-medium text-foreground">{askingWords(tally.waiting)}</span>
          </>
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

/**
 * The board's shape while it loads: the title, the toolbar, then a section heading over a
 * row of cards and two closed lines.
 */
export function BoardSkeleton({ bare = false }: { bare?: boolean }) {
  'use no memo';
  return (
    <div role="status" aria-label="Loading the board">
      {!bare && (
        <>
          <Skeleton className="h-7 w-40" />
          <div className="mt-4 mb-5 flex gap-3">
            <Skeleton className="h-8 w-44 rounded-full phone:h-11 phone:flex-1" />
            <Skeleton className="h-8 w-64 rounded-full phone:h-11 phone:w-28" />
            <Skeleton className="h-8 w-56 rounded-full phone:hidden" />
          </div>
        </>
      )}
      <Skeleton className="mb-2 h-8 w-32 rounded-full" />
      <div className="mb-6 grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-3">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[198px] rounded-2xl max-sm:[&:nth-child(n+2)]:hidden" />
        ))}
      </div>
      <Skeleton className="mb-6 h-11 rounded-2xl" />
      <Skeleton className="h-11 rounded-2xl" />
    </div>
  );
}
