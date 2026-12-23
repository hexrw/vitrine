// The board every page waits for before it draws, asked by the root route: on a phone opening on
// Sessions the brief one first, then the whole one (lib/first-board.ts); else the whole one.
import type { BoardResponse } from '@shared/types';
import type { QueryClient } from '@tanstack/react-query';
import { phoneNow } from '@/hooks/use-phone';
import { briefFirst, FULL_BOARD_AFTER } from '@/lib/first-board';
import { api } from './client';
import { boardQuery } from './queries';

export async function prefetchBoard(client: QueryClient, pathname: string): Promise<void> {
  const cached = client.getQueryData(boardQuery.queryKey) !== undefined;
  if (!briefFirst({ phone: phoneNow(), pathname, cached })) {
    return client.prefetchQuery(boardQuery);
  }
  await client.prefetchQuery({
    ...boardQuery,
    queryFn: ({ signal }) => api<BoardResponse>('/api/sessions?brief=1', { signal }),
  });
  window.setTimeout(
    () => void client.prefetchQuery({ ...boardQuery, staleTime: 0 }),
    FULL_BOARD_AFTER,
  );
}
