// The linked computers (docs/computers.md): the list with each one's sessions, a code that lets
// another one in, linking with another's address and code, and ending a link. On the terminal bridge
// with its token. Nothing polls: the event stream names this list alone (`only: ['computers']`), so
// what shows it is asked again when a linked computer says something new.
import type {
  ComputerCodeResponse,
  ComputerLevel,
  ComputerLinkRequest,
  ComputerLinkResponse,
  ComputerRevokeResponse,
  ComputersResponse,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { jsonBody } from './client';
import { bridgeApi } from './hosted';

export const COMPUTERS_KEY = ['computers'] as const;

/**
 * Every linked computer with its state and its sessions. Not for the first load: Settings asks it
 * while it is open, the Sessions page once its own list stands (features/computers/).
 */
export const computersQuery = queryOptions({
  queryKey: COMPUTERS_KEY,
  queryFn: ({ signal }) => bridgeApi<ComputersResponse>('/api/computers', { signal }),
});

/** While a code is shown: its wrong tries, and whether it was used, read every few seconds. */
export const computersCodeQuery = queryOptions({ ...computersQuery, refetchInterval: 3_000 });

/** A new code for another computer, shown with its countdown; the one before works no more. */
export function useComputerCode() {
  return useMutation({
    mutationFn: () =>
      bridgeApi<ComputerCodeResponse>('/api/computers/code', {
        method: 'POST',
        body: jsonBody({}),
      }),
  });
}

/**
 * Links this computer with the one at an address, by the code it shows. The two try each other's
 * address first, which can take 20 seconds.
 */
export function useLinkComputer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: ComputerLinkRequest) =>
      bridgeApi<ComputerLinkResponse>('/api/computers', {
        method: 'POST',
        body: jsonBody(request),
      }),
    onSuccess: ({ id: _id, twoWay: _twoWay, ...list }) => client.setQueryData(COMPUTERS_KEY, list),
  });
}

/** What a linked computer may do here, set on this computer's own page. */
export function useComputerLevel() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, level }: { id: string; level: ComputerLevel }) =>
      bridgeApi<ComputersResponse>(`/api/computers/${encodeURIComponent(id)}/level`, {
        method: 'POST',
        body: jsonBody({ level }),
      }),
    onSuccess: (list) => client.setQueryData(COMPUTERS_KEY, list),
  });
}

/** Ends a link here at once; `told` says whether the other computer knows. */
export function useEndLink() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      bridgeApi<ComputerRevokeResponse>(`/api/computers/${encodeURIComponent(id)}/revoke`, {
        method: 'POST',
        body: jsonBody({}),
      }),
    onSuccess: ({ told: _told, ...list }) => client.setQueryData(COMPUTERS_KEY, list),
  });
}
