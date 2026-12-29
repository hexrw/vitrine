// Remote access (docs/remote.md): the switch, the pairing code, the devices and Revoke on the
// terminal bridge with its token, answered only to this board's own page on this Mac; Forget this
// device from a paired one.
import type {
  RemoteDevicesResponse,
  RemoteOnRequest,
  RemotePairCodeResponse,
  RemoteStatusResponse,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { COMPUTERS_KEY } from './computers';
import { bridgeApi } from './hosted';

export const REMOTE_KEY = ['remote'] as const;
export const REMOTE_DEVICES_KEY = [...REMOTE_KEY, 'devices'] as const;

export const remoteQuery = queryOptions({
  queryKey: REMOTE_KEY,
  queryFn: ({ signal }) => bridgeApi<RemoteStatusResponse>('/api/remote', { signal }),
  // Waiting for the way in after a start: the page hears when it goes on again.
  refetchInterval: (query) => (query.state.data?.waiting ? 5_000 : false),
});

/** While a code is shown: how many wrong tries it has seen, read again every few seconds. */
export const remoteCodeQuery = queryOptions({ ...remoteQuery, refetchInterval: 3_000 });

/** The devices, refreshed every half minute while shown: "last seen" moves. */
export const remoteDevicesQuery = queryOptions({
  queryKey: REMOTE_DEVICES_KEY,
  queryFn: ({ signal }) => bridgeApi<RemoteDevicesResponse>('/api/remote/devices', { signal }),
  refetchInterval: 30_000,
});

/** On (with the certificate logs' warning confirmed, the first time) or Off. */
export function useRemoteSwitch() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ on, acknowledged }: { on: boolean } & RemoteOnRequest) =>
      bridgeApi<RemoteStatusResponse>(`/api/remote/${on ? 'on' : 'off'}`, {
        method: 'POST',
        body: jsonBody({ acknowledged: acknowledged === true }),
      }),
    onSuccess: (status) => {
      client.setQueryData(REMOTE_KEY, status);
      // Whether another computer can reach this one follows the switch (Settings, Computers).
      void client.invalidateQueries({ queryKey: COMPUTERS_KEY });
      void client.invalidateQueries({ queryKey: REMOTE_DEVICES_KEY });
    },
  });
}

/** A new pairing code, shown with its countdown; the one before works no more. */
export function usePairCode() {
  return useMutation({
    mutationFn: () =>
      bridgeApi<RemotePairCodeResponse>('/api/remote/pair-code', {
        method: 'POST',
        body: jsonBody({}),
      }),
  });
}

export function useRevokeDevice() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      bridgeApi<RemoteDevicesResponse>(`/api/remote/devices/${encodeURIComponent(id)}/revoke`, {
        method: 'POST',
        body: jsonBody({}),
      }),
    onSuccess: (devices) => client.setQueryData(REMOTE_DEVICES_KEY, devices),
  });
}

/** A paired device forgets itself: its cookie goes, and the page shows the pairing screen. */
export function useForgetDevice() {
  return useMutation({
    mutationFn: () =>
      api<{ ok: true }>('/api/remote/forget', { method: 'POST', body: jsonBody({}) }),
  });
}
