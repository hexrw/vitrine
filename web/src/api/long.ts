// A long-living session's memory (src/server/long-routes.ts): its page's query and the owner's
// writes. The routes take a Claude session's id, a hosted record's, or a routine's whose runs share one.
import type {
  LongBoundsRequest,
  LongCharterRequest,
  LongLessonChange,
  LongLessonRequest,
  LongLessonVersionsResponse,
  LongModeRequest,
  LongNextChange,
  LongNextRequest,
  LongPauseRequest,
  LongResponse,
  LongScoreResponse,
  LongUndoRequest,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';

const path = (id: string, rest = '') => `/api/sessions/${encodeURIComponent(id)}/long${rest}`;

/** Under the session's own key: a change of the session makes it stale too (lib/live.ts). */
export const longQuery = (id: string) =>
  queryOptions({
    queryKey: ['session', id, 'long'],
    queryFn: ({ signal }) => api<LongResponse>(path(id), { signal }),
  });

export const lessonVersionsQuery = (id: string, lesson: string) =>
  queryOptions({
    queryKey: ['session', id, 'long', lesson],
    queryFn: ({ signal }) =>
      api<LongLessonVersionsResponse>(path(id, `/lessons/${encodeURIComponent(lesson)}`), {
        signal,
      }),
  });

export const longScoreQuery = (id: string) =>
  queryOptions({
    queryKey: ['session', id, 'long', 'score'],
    queryFn: ({ signal }) => api<LongScoreResponse>(path(id, '/score'), { signal }),
  });

export const longExportUrl = (id: string): string => path(id, '/export');

/** One write of the owner's. */
export type LongWrite =
  | { to: 'mode'; body: LongModeRequest }
  | { to: 'charter'; body: LongCharterRequest }
  | { to: 'lessons'; body: LongLessonRequest }
  | { to: 'lesson'; lesson: string; body: LongLessonChange }
  | { to: 'next'; body: LongNextRequest }
  | { to: 'step'; step: string; body: LongNextChange }
  | { to: 'pause'; body: LongPauseRequest }
  | { to: 'undo'; body: LongUndoRequest }
  | { to: 'bounds'; body: LongBoundsRequest };

/** Where a write goes, under the session's own path. */
function placeOf(write: LongWrite): string {
  if (write.to === 'lesson') return `/lessons/${encodeURIComponent(write.lesson)}`;
  if (write.to === 'step') return `/next/${encodeURIComponent(write.step)}`;
  return `/${write.to}`;
}

/** Changes a session's memory; what shows it is asked again. */
export function useLongWrite() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, write }: { id: string; write: LongWrite }) =>
      api<LongResponse>(path(id, placeOf(write)), { method: 'POST', body: jsonBody(write.body) }),
    onSuccess: async (answer, { id, write }) => {
      client.setQueryData(longQuery(id).queryKey, answer);
      await Promise.all(
        // A lesson shared, or no longer, changes what the project's other sessions show as well.
        [
          ...(write.to === 'lesson' ? [['session']] : [['session', id]]),
          ['hosted-sessions'],
          ['todo'],
          ['board'],
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
  });
}
