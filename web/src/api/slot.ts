// The heavy slot: its state and the owner's controls (on the hosted sessions' endpoints, with the
// terminal token: a release stops processes), and what counts as heavy (Settings).
import type {
  SlotConfigPatch,
  SlotConfigResponse,
  SlotKeepRequest,
  SlotResponse,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { hostedApi } from './hosted';

export const SLOT_KEY = ['slot'] as const;

/** Who holds it and who waits; the server's change events say when that changed. */
export const slotQuery = queryOptions({
  queryKey: SLOT_KEY,
  queryFn: ({ signal }) => hostedApi<SlotResponse>('/slot', { signal }),
});

export type SlotAction =
  | { action: 'release' }
  | ({ action: 'keep' } & SlotKeepRequest)
  | { action: 'unkeep' };

/** Release, Keep or Unkeep; the answer is the slot as it is after. */
export function useSlotAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (what: SlotAction) =>
      hostedApi<SlotResponse>(`/slot/${what.action}`, {
        method: 'POST',
        body: jsonBody(what.action === 'keep' ? { minutes: what.minutes } : {}),
      }),
    onSuccess: (view) => client.setQueryData(SLOT_KEY, view),
  });
}

export const slotConfigQuery = queryOptions({
  queryKey: ['slot-config'],
  queryFn: ({ signal }) => api<SlotConfigResponse>('/api/slot/config', { signal }),
});

export function usePatchSlotConfig() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: SlotConfigPatch) =>
      api<SlotConfigResponse>('/api/slot/config', { method: 'PATCH', body: jsonBody(patch) }),
    onSuccess: (config) => client.setQueryData(slotConfigQuery.queryKey, config),
  });
}
