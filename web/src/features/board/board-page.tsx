import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useDeferredValue } from 'react';
import { ApiError } from '@/api/client';
import { boardQuery } from '@/api/queries';
import { AppHeader } from '@/components/app-header';
import { EmptyState, Phrase } from '@/components/empty-state';
import { Button } from '@/components/ui/button';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { filterSessions, hasHidden, projectCounts, toEntries } from '@/lib/board';
import { type BoardSearch, type BoardSearchInput, toFilters } from '@/lib/search';
import { BoardColumns } from './board-columns';
import { BoardList } from './board-list';
import { BoardToolbar } from './board-toolbar';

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

  let body: ReactNode;
  if (!data) {
    body = error ? (
      <Padded>
        <Unreachable error={error} retrying={isFetching} onRetry={() => void refetch()} />
      </Padded>
    ) : null;
  } else if (sessions.length === 0) {
    body = (
      <Padded>
        <EmptyState title="No sessions yet">
          <p>Sessions appear here as soon as Claude Code is running on this machine.</p>
          <p>
            To bring in older ones, run <Phrase>vitrine import-history</Phrase>.
          </p>
        </EmptyState>
      </Padded>
    );
  } else if (entries.length === 0) {
    body = (
      <Padded>
        <EmptyState
          title="No session matches"
          action={
            <Button
              variant="outline"
              onClick={() => onSearchChange({ q: '', project: '', evidence: false })}
            >
              Clear the search and filters
            </Button>
          }
        >
          <p>Nothing on the board fits the search and filters above.</p>
        </EmptyState>
      </Padded>
    );
  } else if (search.layout === 'list') {
    body = <BoardList entries={entries} now={now} />;
  } else {
    body = <BoardColumns entries={entries} now={now} />;
  }

  return (
    <>
      <AppHeader>
        {data && sessions.length > 0 && (
          <BoardToolbar
            search={search}
            projects={projects}
            showHiddenToggle={hasHidden(sessions)}
            onChange={onSearchChange}
          />
        )}
      </AppHeader>
      <main id="main" tabIndex={-1} className="outline-none">
        <h1 className="sr-only">Sessions</h1>
        {body}
      </main>
    </>
  );
}

function Padded({ children }: { children: ReactNode }) {
  return <div className="px-4 sm:px-6">{children}</div>;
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
        <Button variant="outline" onClick={onRetry} disabled={retrying}>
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
