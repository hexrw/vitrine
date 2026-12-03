import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useEffect } from 'react';
import { settingsQuery } from '@/api/queries';
import { PageFrame } from '@/components/page-frame';
import { BoardPage, BoardSkeleton } from '@/features/board/board-page';
import { rememberBoardSearch } from '@/features/board/last-search';
import { type BoardSearchInput, cleanBoardSearch, parseDefaultView } from '@/lib/search';

export function BoardRoute(): ReactNode {
  const search = useSearch({ from: '/' });
  const navigate = useNavigate({ from: '/' });
  // The owner's default view; the URL names a layout or grouping only when it differs.
  const view = parseDefaultView(useQuery(settingsQuery).data?.settings.defaultView);

  useEffect(() => {
    rememberBoardSearch(search);
  }, [search]);

  const onSearchChange = (patch: BoardSearchInput) => {
    void navigate({
      search: (prev) => cleanBoardSearch({ ...prev, ...patch }, view),
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });
  };

  return <BoardPage search={search} defaultView={view} onSearchChange={onSearchChange} />;
}

/** The board while its first data loads. */
export function BoardPending(): ReactNode {
  return (
    <PageFrame>
      <BoardSkeleton />
    </PageFrame>
  );
}
