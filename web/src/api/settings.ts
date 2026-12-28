// Settings back to their defaults: loaded with the Settings page only.
import { SETTINGS } from '@shared/settings-registry';
import type {
  AppSettings,
  KeepAwakeResponse,
  MachineResponse,
  SettingsReset,
  SettingsResponse,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { putSettings } from './mutations';
import { settingKeys, settingsQuery, settingsWrites } from './queries';

/**
 * What Keep this Mac awake does now (GET /api/settings/keep-awake): under the settings' key, so a
 * change event asks it again.
 */
export const keepAwakeQuery = queryOptions({
  queryKey: ['settings', 'keep-awake'],
  queryFn: ({ signal }) => api<KeepAwakeResponse>('/api/settings/keep-awake', { signal }),
});

/**
 * What this computer is and whether you are at it (GET /api/machine): under the settings' key, so a
 * change of This computer asks it again; and every half minute while the page is open.
 */
export const machineQuery = queryOptions({
  queryKey: ['settings', 'machine'],
  queryFn: ({ signal }) => api<MachineResponse>('/api/machine', { signal }),
  refetchInterval: 30_000,
});

/** The named settings (or every one) at their defaults, as the server will answer. */
function withDefaults(settings: AppSettings, keys: readonly string[] | undefined): AppSettings {
  const next: Record<string, unknown> = { ...settings };
  for (const def of SETTINGS) {
    if (keys && !keys.includes(def.key)) continue;
    next[def.key] = Array.isArray(def.default) ? [...def.default] : def.default;
  }
  return next as unknown as AppSettings;
}

/** Puts settings back to their defaults; the page shows it at once, the server confirms it. */
export function useResetSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reset: SettingsReset) =>
      settingsWrites.write(() =>
        api<SettingsResponse>('/api/settings/reset', { method: 'POST', body: jsonBody(reset) }),
      ),
    onMutate: async (reset) => {
      await queryClient.cancelQueries({ queryKey: settingsQuery.queryKey });
      const before = queryClient.getQueryData(settingsQuery.queryKey);
      const keys = reset.keys ?? SETTINGS.map((def) => def.key);
      const write = settingKeys.start(keys);
      if (before) {
        queryClient.setQueryData(settingsQuery.queryKey, {
          settings: withDefaults(before.settings, reset.keys),
        });
      }
      return { before, keys, write };
    },
    onError: (_error, _reset, context) => {
      if (context?.before) putSettings(queryClient, context.before, context);
    },
    onSuccess: (data, _reset, context) => putSettings(queryClient, data, context),
  });
}
