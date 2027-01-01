// Where each session stands on the map, and who started whom (GET /api/map; docs/map.md), and what
// the nearest ones show (GET /api/map/previews). Who the sessions are and how they do is in the
// Sessions list's answer, which every page shares.
import type { MapPreviewEvent, MapResponse } from '@shared/types';
import { queryOptions } from '@tanstack/react-query';
import { api } from './client';
import { followLines } from './line-stream';

export const mapQuery = queryOptions({
  queryKey: ['map'],
  queryFn: ({ signal }) => api<MapResponse>('/api/map', { signal }),
});

/**
 * Follows what the sessions named in `path` (lib/map/live.ts) show until `signal` aborts: each at
 * once, then what changed. Throws when the stream cannot be opened or breaks off.
 */
export const followPreviews = (
  path: string,
  onEvent: (event: MapPreviewEvent) => void,
  signal: AbortSignal,
): Promise<void> =>
  followLines(
    path,
    (line) => {
      let event: MapPreviewEvent;
      try {
        event = JSON.parse(line) as MapPreviewEvent;
      } catch {
        return; // a broken line: the next one of that session says it all again
      }
      onEvent(event);
    },
    signal,
  );
