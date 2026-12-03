import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useEffect } from 'react';
import { BoardPage } from '@/features/board/board-page';
import { rememberBoardSearch } from '@/features/board/last-search';
import { type BoardSearchInput, cleanBoardSearch } from '@/lib/search';

export function BoardRoute(): ReactNode {
  const search = useSearch({ from: '/' });
  const navigate = useNavigate({ from: '/' });

  useEffect(() => {
    rememberBoardSearch(search);
  }, [search]);

  const onSearchChange = (patch: BoardSearchInput) => {
    void navigate({
      search: (prev) => cleanBoardSearch({ ...prev, ...patch }),
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });
  };

  return <BoardPage search={search} onSearchChange={onSearchChange} />;
}
