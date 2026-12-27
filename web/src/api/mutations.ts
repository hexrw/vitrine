// What the UI changes on the server.
import type {
  SessionPatch,
  SettingsPatch,
  SettingsResponse,
  WorkItemRemovalResponse,
} from '@shared/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { boardQuery, sessionQuery, settingsQuery, settingsWrites } from './queries';

const sessionPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}`;

export function usePatchSession(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: SessionPatch) =>
      api<{ ok: boolean }>(sessionPath(id), { method: 'PATCH', body: jsonBody(patch) }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionQuery(id).queryKey }),
        queryClient.invalidateQueries({ queryKey: boardQuery.queryKey }),
      ]),
  });
}

/** Pins sessions to the top of the board, or unpins them. */
export function useSetPinned() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, pinned }: { ids: readonly string[]; pinned: boolean }) =>
      Promise.all(
        ids.map((id) =>
          api<{ ok: boolean }>(sessionPath(id), { method: 'PATCH', body: jsonBody({ pinned }) }),
        ),
      ),
    onSuccess: (_, { ids }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: boardQuery.queryKey }),
        ...ids.map((id) => queryClient.invalidateQueries({ queryKey: sessionQuery(id).queryKey })),
      ]),
  });
}

/** Changes settings; the page shows the change at once and the server's answer confirms it. */
export function usePatchSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: SettingsPatch) =>
      settingsWrites.write(() =>
        api<SettingsResponse>('/api/settings', { method: 'PATCH', body: jsonBody(patch) }),
      ),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: settingsQuery.queryKey });
      const before = queryClient.getQueryData(settingsQuery.queryKey);
      if (before) {
        queryClient.setQueryData(settingsQuery.queryKey, {
          settings: { ...before.settings, ...patch },
        });
      }
      return { before };
    },
    onError: (_error, _patch, context) => {
      if (context?.before) queryClient.setQueryData(settingsQuery.queryKey, context.before);
    },
    onSuccess: (data) => queryClient.setQueryData(settingsQuery.queryKey, data),
  });
}

/** Hides sessions from the board, or shows them again: the board's h key and its Undo. */
export function useSetHidden() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, archived }: { ids: readonly string[]; archived: boolean }) =>
      Promise.all(
        ids.map((id) =>
          api<{ ok: boolean }>(sessionPath(id), { method: 'PATCH', body: jsonBody({ archived }) }),
        ),
      ),
    onSuccess: (_, { ids }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: boardQuery.queryKey }),
        ...ids.map((id) => queryClient.invalidateQueries({ queryKey: sessionQuery(id).queryKey })),
      ]),
  });
}

/**
 * Removes a work item for good from its page (DELETE /api/work-items/:id): its links go, its
 * sessions and pull requests stay. The work views are asked again.
 */
export function useRemoveWorkItem() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<WorkItemRemovalResponse>(`/api/work-items/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['work-items'] }),
        client.invalidateQueries({ queryKey: boardQuery.queryKey }),
      ]),
  });
}
