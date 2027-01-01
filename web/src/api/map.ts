// Where each session stands on the map, and who started whom (GET /api/map; docs/map.md). Who the
// sessions are and how they do is in the Sessions list's answer, which every page shares.
import type { MapResponse } from '@shared/types';
import { queryOptions } from '@tanstack/react-query';
import { api } from './client';

export const mapQuery = queryOptions({
  queryKey: ['map'],
  queryFn: ({ signal }) => api<MapResponse>('/api/map', { signal }),
});
