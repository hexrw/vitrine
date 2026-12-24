// The user guide's answers (docs/guide.md), asked for by the Guide page and loaded with it. The
// guide changes with an install, never by a session's work, so none of these keys is live.
import type { GuidePageResponse, GuideResponse, GuideSearchResponse } from '@shared/types';
import { queryOptions } from '@tanstack/react-query';
import { api } from './client';

export const guideQuery = queryOptions({
  queryKey: ['guide'],
  queryFn: ({ signal }) => api<GuideResponse>('/api/guide', { signal }),
});

export const guideSearchQuery = (words: string) =>
  queryOptions({
    queryKey: ['guide', 'search', words],
    queryFn: ({ signal }) =>
      api<GuideSearchResponse>(`/api/guide/search?q=${encodeURIComponent(words)}`, { signal }),
  });

export const guidePageQuery = (id: string) =>
  queryOptions({
    queryKey: ['guide', 'page', id],
    queryFn: ({ signal }) =>
      api<GuidePageResponse>(`/api/guide/page?id=${encodeURIComponent(id)}`, { signal }),
  });
