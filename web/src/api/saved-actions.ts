// The owner's saved actions (src/server/saved-routes.ts), read and run at this computer alone. A run
// is asked after until it is over: the desktop app does it, a moment after it was started.
import type {
  SavedActionResponse,
  SavedActionsResponse,
  SavedDraft,
  SavedRun,
  SavedRunRequest,
  SavedRunResponse,
  SavedTestRequest,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';

const ACTIONS = '/api/system/actions';
const at = (id: string) => `${ACTIONS}/${encodeURIComponent(id)}`;

export const savedActionsQuery = queryOptions({
  // Under `system`, which the live changes refresh (lib/live.ts).
  queryKey: ['system', 'actions'],
  queryFn: ({ signal }) => api<SavedActionsResponse>(ACTIONS, { signal }),
  retry: false,
});

function useRefresh() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ['system'] });
}

export function useSaveAction() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, draft }: { id: string | null; draft: SavedDraft }) =>
      api<SavedActionResponse>(id === null ? ACTIONS : at(id), {
        method: id === null ? 'POST' : 'PUT',
        body: jsonBody(draft),
      }),
    onSettled: refresh,
  });
}

export function useRemoveAction() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => api<void>(at(id), { method: 'DELETE' }),
    onSettled: refresh,
  });
}

/** What to run: a saved action with its values, or a text as it stands in the editor. */
export type RunWhat = ({ id: string } & SavedRunRequest) | ({ id: null } & SavedTestRequest);

async function runToEnd({ id, ...said }: RunWhat): Promise<SavedRun> {
  let { run } = await api<SavedRunResponse>(id === null ? `${ACTIONS}/test` : `${at(id)}/run`, {
    method: 'POST',
    body: jsonBody(said),
  });
  // The server gives a run that nobody took or that went silent an end of its own.
  while (!run.outcome) {
    ({ run } = await api<SavedRunResponse>(`/api/system/runs/${run.id}?wait=8`));
  }
  return run;
}

export function useRunAction() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: runToEnd, onSettled: refresh });
}
