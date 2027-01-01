// The session daemon as Settings shows it, and its restart once nothing works (GET
// /api/session-daemon, POST and DELETE .../restart): under the settings' key, so a change event asks
// it again, and every 15 seconds while a restart waits, as often as the server looks.
import type { DaemonRestartResponse } from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { jsonBody } from './client';
import { bridgeApi } from './hosted';

const PATH = '/api/session-daemon';
const EVERY_MS = 15_000;

export const sessionDaemonQuery = queryOptions({
  queryKey: ['settings', 'session-daemon'],
  queryFn: ({ signal }) => bridgeApi<DaemonRestartResponse>(PATH, { signal }),
  refetchInterval: ({ state }) => (state.data?.request ? EVERY_MS : false),
});

/** Asks for the restart (`byMs`: how long it may wait), or calls off the one that waits (null). */
export function useDaemonRestart() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (byMs: number | null) =>
      bridgeApi<DaemonRestartResponse>(
        `${PATH}/restart`,
        byMs === null ? { method: 'DELETE' } : { method: 'POST', body: jsonBody({ byMs }) },
      ),
    onSuccess: (data) => client.setQueryData(sessionDaemonQuery.queryKey, data),
    onError: () => void client.invalidateQueries({ queryKey: sessionDaemonQuery.queryKey }),
  });
}
