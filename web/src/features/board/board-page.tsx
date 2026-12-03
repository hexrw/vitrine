import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useDeferredValue, useEffect, useState } from 'react';
import { ApiError } from '@/api/client';
import { useSetHidden } from '@/api/mutations';
import { boardQuery } from '@/api/queries';
import { EmptyState, Phrase } from '@/components/empty-state';
import { PageFrame } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import {
  type BoardEntry,
  type BoardTally,
  boardTally,
  filterSessions,
  hasHidden,
  projectCounts,
  STATUS_LABEL,
  STATUSES,
  toEntries,
} from '@/lib/board';
import { type BoardSearch, type BoardSearchInput, toFilters } from '@/lib/search';
import { BoardColumns, type Reveal } from './board-columns';
import { BoardList } from './board-list';
import { BoardToolbar } from './board-toolbar';
import { entryTitle } from './entry-title';
import { useBoardKeys } from './use-board-keys';

interface Notice {
  /** Tells one notice from the next, so each gets its own time on screen. */
  n: number;
  text: string;
  /** Whose card it was, for the undo's own notice. */
  name: string;
  /** What Undo puts back; empty when there is nothing to undo. */
  ids: readonly string[];
  archived: boolean;
}

const entryName = (entry: BoardEntry) => {
  const title = entryTitle(entry);
  return title.ticket ? `${title.ticket} ${title.name}` : title.name;
};

export function BoardPage({
  search,
  onSearchChange,
}: {
  search: BoardSearch;
  onSearchChange: (patch: BoardSearchInput) => void;
}) {
  useDocumentTitle(null);
  const { data, error, refetch, isFetching } = useQuery(boardQuery);
  const now = useNow();
  const filters = toFilters(search);
  const query = useDeferredValue(filters.query);
  const sessions = data?.sessions ?? [];
  const visible = filterSessions(sessions, { ...filters, query });
  const entries = toEntries(visible, search.group === 'tickets' ? 'tickets' : 'sessions');
  const projects = projectCounts(sessions, filters.showHidden);
  const grouping = search.group === 'tickets' ? 'tickets' : 'sessions';
  const [reveal] = useState<Reveal>(() => new Map());
  const [notice, setNotice] = useState<Notice | null>(null);
  const setHidden = useSetHidden();

  const changeHidden = (ids: readonly string[], archived: boolean, name: string) =>
    setHidden.mutate(
      { ids, archived },
      {
        onSuccess: () =>
          setNotice({
            n: Date.now(),
            text: archived ? `Hidden: ${name}` : `Back on the board: ${name}`,
            name,
            ids,
            archived,
          }),
        onError: (error) =>
          setNotice({
            n: Date.now(),
            text: `Could not change it: ${error.message}`,
            name,
            ids: [],
            archived,
          }),
      },
    );

  const { focusLater } = useBoardKeys({
    entries,
    layout: search.layout === 'list' ? 'list' : 'board',
    grouping,
    reveal,
    hidesFromView: !filters.showHidden,
    onToggleGroup: () => onSearchChange({ group: grouping === 'tickets' ? 'sessions' : 'tickets' }),
    onHide: (entry) => {
      const ids = entry.kind === 'ticket' ? entry.sessions.map((s) => s.id) : [entry.session.id];
      changeHidden(ids, !entry.archived, entryName(entry));
    },
  });

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  let body: ReactNode;
  if (!data) {
    body = error ? (
      <Unreachable error={error} retrying={isFetching} onRetry={() => void refetch()} />
    ) : (
      <BoardSkeleton />
    );
  } else if (sessions.length === 0) {
    body = (
      <EmptyState title="No sessions yet">
        <p>Sessions appear here as soon as Claude Code is running on this machine.</p>
        <p>
          To bring in older ones, run <Phrase>vitrine import-history</Phrase>.
        </p>
      </EmptyState>
    );
  } else if (entries.length === 0) {
    body = (
      <EmptyState
        title="No session matches"
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => onSearchChange({ q: '', project: '', evidence: false })}
          >
            Clear the search and filters
          </Button>
        }
      >
        <p>Nothing on the board fits the search and filters above.</p>
      </EmptyState>
    );
  } else if (search.layout === 'list') {
    body = <BoardList entries={entries} now={now} reveal={reveal} />;
  } else {
    body = <BoardColumns entries={entries} now={now} reveal={reveal} />;
  }

  return (
    <PageFrame wide>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h1 className="font-semibold text-[22px] leading-7 tracking-[-0.01em]">Sessions</h1>
        {data ? (
          <Tally tally={boardTally(sessions)} />
        ) : (
          !error && <Skeleton className="h-4 w-64 self-center" />
        )}
      </div>
      {data && sessions.length > 0 && (
        <BoardToolbar
          search={search}
          projects={projects}
          shown={entries.length}
          showHiddenToggle={hasHidden(sessions)}
          onChange={onSearchChange}
        />
      )}
      {body}
      {notice && (
        <HideNotice
          key={notice.n}
          notice={notice}
          onUndo={() => {
            const first = notice.ids[0];
            if (first) focusLater(first);
            changeHidden(notice.ids, !notice.archived, notice.name);
          }}
        />
      )}
    </PageFrame>
  );
}

/** What h did, for six seconds, with a way back. */
function HideNotice({ notice, onUndo }: { notice: Notice; onUndo: () => void }) {
  return (
    <div
      role="status"
      className="notice glass fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-full py-1.5 pr-1.5 pl-4 text-sm"
    >
      <span className="min-w-0 truncate">{notice.text}</span>
      {notice.ids.length > 0 && (
        <Button variant="secondary" size="xs" onClick={onUndo}>
          Undo
        </Button>
      )}
    </div>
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
      <span>{tally.withEvidence} with something to show</span>
    </p>
  );
}

function BoardSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading the board"
      className="mt-6 grid items-start gap-6 md:grid-cols-2 xl:grid-cols-4"
    >
      {STATUSES.map((status) => (
        <div key={status} className="grid gap-3">
          <p className="font-medium text-muted-foreground text-sm">{STATUS_LABEL[status]}</p>
          <Skeleton className="aspect-[16/12] w-full rounded-lg" />
          <Skeleton className="h-20 w-full rounded-lg" />
        </div>
      ))}
    </div>
  );
}

function Unreachable({
  error,
  retrying,
  onRetry,
}: {
  error: Error;
  retrying: boolean;
  onRetry: () => void;
}) {
  const unreachable = error instanceof ApiError && error.unreachable;
  return (
    <EmptyState
      title={unreachable ? 'The Vitrine server did not answer' : 'The board could not be loaded'}
      action={
        <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          {retrying ? 'Trying again' : 'Try again'}
        </Button>
      }
    >
      {unreachable ? (
        <p>
          Start it with <Phrase>vitrine serve</Phrase>. This page reconnects by itself once it is
          back.
        </p>
      ) : (
        <p>The server said: {error.message}</p>
      )}
    </EmptyState>
  );
}
