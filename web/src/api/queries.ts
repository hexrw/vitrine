// What the UI reads from the server, as TanStack Query options.
import type { BoardResponse, SessionResponse } from '@shared/types';
import { QueryClient, queryOptions } from '@tanstack/react-query';
import { fileUrl } from '@/lib/files';
import { ApiError, api } from './client';

/** Keys that the server's change events make stale. */
export const LIVE_KEYS = ['board', 'session'] as const;

export const boardQuery = queryOptions({
  queryKey: ['board'],
  queryFn: ({ signal }) => api<BoardResponse>('/api/sessions', { signal }),
});

export const sessionQuery = (id: string) =>
  queryOptions({
    queryKey: ['session', id],
    queryFn: ({ signal }) =>
      api<SessionResponse>(`/api/sessions/${encodeURIComponent(id)}`, { signal }),
  });

export const PREVIEW_BYTES = 65_536;

/** The first 64 KB of a stored text file. Stored files never change, so this is cached for good. */
export const textHeadQuery = (key: string) =>
  queryOptions({
    queryKey: ['file-head', key],
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async ({ signal }) => {
      let res: Response;
      try {
        res = await fetch(fileUrl(key), {
          headers: { Range: `bytes=0-${PREVIEW_BYTES - 1}` },
          signal,
        });
      } catch {
        throw new ApiError(0, 'The Vitrine server did not answer.');
      }
      if (res.status === 416) return ''; // an empty file has no first byte
      if (!res.ok) throw new ApiError(res.status, 'This file could not be loaded.');
      return res.text();
    },
  });

function shouldRetry(count: number, error: Error): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  return count < 2;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // The server says when anything changed (see live.ts); until then the cache is right.
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: 30 * 60_000,
        refetchOnWindowFocus: false,
        retry: shouldRetry,
      },
    },
  });
}
