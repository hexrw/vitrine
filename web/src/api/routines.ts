// Routines (docs/scheduling.md, "Routines"): the list, one routine's runs and the owner's
// changes. Every route is on the terminal bridge, so each call carries the terminal token
// (bridgeApi); the changes also need the page's own Sec-Fetch-Site, which fetch sends.
import type {
  RoutineCalendarResponse,
  RoutineCheckTried,
  RoutineCheckTry,
  RoutineCreate,
  RoutineEdit,
  RoutineResponse,
  RoutineRunStarted,
  RoutineSaved,
  RoutinesResponse,
  RoutineWhenRead,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { jsonBody } from './client';
import { bridgeApi } from './hosted';

export const ROUTINES_KEY = ['routines'] as const;

export const routinesQuery = queryOptions({
  queryKey: ROUTINES_KEY,
  queryFn: ({ signal }) => bridgeApi<RoutinesResponse>('/api/routines', { signal }),
  // A run's outcome changes on the server's clock; ask again now and then while the page shows.
  refetchInterval: 15_000,
});

export const routineQuery = (id: string) =>
  queryOptions({
    queryKey: [...ROUTINES_KEY, id],
    queryFn: ({ signal }) =>
      bridgeApi<RoutineResponse>(`/api/routines/${encodeURIComponent(id)}`, { signal }),
    refetchInterval: 10_000,
  });

/** Runs and times to come in [from, to) for the Calendar's routine layer (at most 100 days). */
export const routineCalendarQuery = (from: number, to: number) =>
  queryOptions({
    queryKey: [...ROUTINES_KEY, 'calendar', from, to],
    queryFn: ({ signal }) =>
      bridgeApi<RoutineCalendarResponse>(`/api/routines/calendar?from=${from}&to=${to}`, {
        signal,
      }),
    refetchInterval: 60_000,
  });

const path = (id: string, action = '') =>
  `/api/routines/${encodeURIComponent(id)}${action ? `/${action}` : ''}`;

/** What a change touches: the list, the routine's runs, and the Calendar's routine layer. */
function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ROUTINES_KEY });
}

export function useCreateRoutine() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: RoutineCreate) =>
      bridgeApi<RoutineSaved>('/api/routines', { method: 'POST', body: jsonBody(body) }),
    onSuccess: refresh,
  });
}

export function useEditRoutine() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, edit }: { id: string; edit: RoutineEdit }) =>
      bridgeApi<RoutineSaved>(path(id), { method: 'PATCH', body: jsonBody(edit) }),
    onSuccess: refresh,
  });
}

/**
 * The routes a routine's actions call: Run now, Pause, Resume, Accept, Decline (dismiss), Delete,
 * Skip the next one, and what takes one back: unskip (a skipped time, by its `dueAt`) and restore
 * (after Delete or Decline).
 */
export type RoutineCall =
  | 'run'
  | 'pause'
  | 'resume'
  | 'accept'
  | 'dismiss'
  | 'delete'
  | 'skip-next'
  | 'unskip'
  | 'restore';

export function useRoutineCall() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({
      id,
      call,
      dueAt,
      check,
    }: {
      id: string;
      call: RoutineCall;
      dueAt?: number;
      /** For accept: the proposal's check, as the owner was shown it. */
      check?: string;
    }): Promise<{ ok: true } | RoutineSaved | RoutineRunStarted> =>
      call === 'delete'
        ? bridgeApi<{ ok: true }>(path(id), { method: 'DELETE' })
        : bridgeApi<RoutineSaved | RoutineRunStarted>(path(id, call), {
            method: 'POST',
            body: jsonBody({
              ...(dueAt === undefined ? {} : { dueAt }),
              ...(check === undefined ? {} : { check }),
            }),
          }),
    onSuccess: refresh,
  });
}

/**
 * Words the When box's reader refused, read by the small model on the server (POST
 * /api/routines/read-when): a schedule in the reader's words, not understood, or unavailable.
 */
export const readWhenByModel = (text: string, tz: string): Promise<RoutineWhenRead> =>
  bridgeApi<RoutineWhenRead>('/api/routines/read-when', {
    method: 'POST',
    body: jsonBody({ text, tz }),
  });

/** The form's Try it now: the check alone, in its folder; no session starts and nothing is kept. */
export const tryCheck = (asked: RoutineCheckTry): Promise<RoutineCheckTried> =>
  bridgeApi<RoutineCheckTried>('/api/routines/try-check', {
    method: 'POST',
    body: jsonBody(asked),
  });
