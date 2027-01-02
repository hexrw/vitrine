// Where each session stands on the map, and who started whom (GET /api/map; docs/map.md); what the
// nearest ones show (GET /api/map/previews) and what all others showed last (GET /api/map/stills); and
// putting them elsewhere (PUT /api/map/places). Who the sessions are and how they do is in the
// Sessions list's answer, which every page shares.
import type {
  MapChange,
  MapPreviewEvent,
  MapResponse,
  MapStillsResponse,
  MapTidied,
} from '@shared/types';
import { queryOptions } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { bridgeApi } from './hosted-api';
import { followLines } from './line-stream';

export const mapQuery = queryOptions({
  queryKey: ['map'],
  queryFn: ({ signal }) => api<MapResponse>('/api/map', { signal }),
});

/** Puts a session, a region or all of them elsewhere; the map as it is then. */
export const putPlaces = (change: MapChange) =>
  api<MapResponse>('/api/map/places', { method: 'PUT', body: jsonBody(change) });

/** Lays all out anew; how it was, for Undo. */
export const tidyMap = () => api<MapTidied>('/api/map/tidy', { method: 'POST' });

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

/** What the sessions named in `path` (lib/map/still.ts) showed last. */
export const mapStills = (path: string, signal: AbortSignal) =>
  bridgeApi<MapStillsResponse>(path, { signal });
