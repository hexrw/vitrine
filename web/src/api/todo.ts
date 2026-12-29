// The To do page's other reads and its writes: a record's versions, closing and reopening.
// Loaded with the pages that use them; the list itself is todoQuery in queries.ts.
import type {
  RecordResponse,
  RecordVersionsResponse,
  TodoBackResponse,
  TodoCloseResponse,
  TodoLaterResponse,
  TodoLeaveResponse,
  TodoReopenResponse,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';

export const recordVersionsQuery = (id: string) =>
  queryOptions({
    queryKey: ['record-versions', id],
    queryFn: ({ signal }) =>
      api<RecordVersionsResponse>(`/api/records/${encodeURIComponent(id)}/versions`, { signal }),
  });

/** What a change touches: the lists, the board's counts, the sessions' pages. */
function useRefresh() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      ['todo', 'board', 'session', 'record-versions'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
}

/** Marks open items done (a question answered) or drops them, as the owner. */
export function useCloseTodo() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ ids, state }: { ids: readonly string[]; state: 'done' | 'dropped' }) =>
      api<TodoCloseResponse>('/api/todo/close', {
        method: 'POST',
        body: jsonBody({ ids, state }),
      }),
    onSuccess: refresh,
  });
}

/** Drops every open item nobody changed in the last `days` days. */
export function useCloseOlder() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (days: number) =>
      api<TodoCloseResponse>('/api/todo/close-older', {
        method: 'POST',
        body: jsonBody({ days }),
      }),
    onSuccess: refresh,
  });
}

/** Puts open items off until a time; those away already get the new one. */
export function useLaterTodo() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ ids, until }: { ids: readonly string[]; until: number }) =>
      api<TodoLaterResponse>('/api/todo/later', {
        method: 'POST',
        body: jsonBody({ ids, until }),
      }),
    onSuccess: refresh,
  });
}

/** Brings items that are away back to the open list now. */
export function useBackTodo() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (ids: readonly string[]) =>
      api<TodoBackResponse>('/api/todo/back', { method: 'POST', body: jsonBody({ ids }) }),
    onSuccess: refresh,
  });
}

/** Leaves a missed run, or a carry-on held after a sleep, as it is (TodoAutomation.key). */
export function useLeaveTodo() {
  return useMutation({
    mutationFn: (key: string) =>
      api<TodoLeaveResponse>('/api/todo/leave', { method: 'POST', body: jsonBody({ key }) }),
  });
}

/** Opens closed items again at once: Undo of a close, of one or of many. */
export function useReopenMany() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (ids: readonly string[]) =>
      api<TodoReopenResponse>('/api/todo/reopen', { method: 'POST', body: jsonBody({ ids }) }),
    onSuccess: refresh,
  });
}

/** Opens a closed item again: back on the list, its expiry clock started over. */
export function useReopen() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) =>
      api<RecordResponse>(`/api/records/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: jsonBody({ state: 'open' }),
      }),
    onSuccess: refresh,
  });
}
