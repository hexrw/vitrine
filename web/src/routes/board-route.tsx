import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useEffect } from 'react';
import { settingsQuery } from '@/api/queries';
import { BoardPage } from '@/features/board/board-page';
import { rememberBoardSearch } from '@/features/board/last-search';
import { type BoardSearchInput, cleanBoardSearch, parseDefaultView } from '@/lib/search';

export function BoardRoute(): ReactNode {
  const search = useSearch({ from: '/everything' });
  const navigate = useNavigate({ from: '/everything' });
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
