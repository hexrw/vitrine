// What the UI changes on the server.
import type {
  SessionPatch,
  SettingsPatch,
  SettingsResponse,
  WorkItemRemovalResponse,
} from '@shared/types';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { withKeys } from '@/lib/settings-writes';
import { api, jsonBody } from './client';
import { boardQuery, sessionQuery, settingKeys, settingsQuery, settingsWrites } from './queries';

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

/**
 * Puts settings into what the page shows after a write: the answer's, or on a failure those from
 * before, for the settings of that write no later one has changed (lib/settings-writes.ts).
 */
export function putSettings(
  queryClient: QueryClient,
  from: SettingsResponse,
  { keys, write }: { keys: readonly string[]; write: number },
): void {
  queryClient.setQueryData(settingsQuery.queryKey, (shown) =>
    shown
      ? {
          ...shown,
          settings: withKeys(shown.settings, from.settings, settingKeys.own(write, keys)),
        }
      : from,
  );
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
      const keys = Object.keys(patch);
      const write = settingKeys.start(keys);
      if (before) {
        queryClient.setQueryData(settingsQuery.queryKey, {
          settings: { ...before.settings, ...patch },
        });
      }
      return { before, keys, write };
    },
    onError: (_error, _patch, context) => {
      if (context?.before) putSettings(queryClient, context.before, context);
    },
    onSuccess: (data, _patch, context) => putSettings(queryClient, data, context),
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
