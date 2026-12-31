// Teams (docs/teams.md): one with who is and was in it, for its page, and the owner's writes. Each
// write that moves a row puts its change into the cached sessions list at once, as the groups' do
// (api/session-groups.ts), and puts the list back when the server refuses; every answer is the
// team, which its page then shows.
import type {
  HostedSessionsResponse,
  TeamCreate,
  TeamMembersPut,
  TeamPatch,
  TeamResponse,
} from '@shared/types';
import { type QueryClient, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { withMembers, withoutTeam } from '@/lib/team';
import { jsonBody } from './client';
import { bridgeApi, HOSTED_KEY } from './hosted';

type List = HostedSessionsResponse;

const teamKey = (id: string) => ['team', id] as const;
const path = (id: string) => `/api/teams/${encodeURIComponent(id)}`;

export const teamQuery = (id: string) =>
  queryOptions({
    queryKey: teamKey(id),
    queryFn: ({ signal }) => bridgeApi<TeamResponse>(path(id), { signal }),
  });

/** Changes the cached list now, any read of it under way cancelled first; returns how to undo it. */
function patch(client: QueryClient, change: (list: List) => List): () => void {
  void client.cancelQueries({ queryKey: HOSTED_KEY });
  const before = client.getQueryData<List>(HOSTED_KEY);
  if (before) client.setQueryData<List>(HOSTED_KEY, change(before));
  return () => {
    if (before) client.setQueryData(HOSTED_KEY, before);
  };
}

/** The owner's writes to teams, those that move a row shown before the answer. */
export function useTeamWrites() {
  const client = useQueryClient();
  const settle = () => client.invalidateQueries({ queryKey: HOSTED_KEY });
  const answered = {
    // Another team may have lost a session to this one: its page is read again.
    onSuccess: (data: TeamResponse) => {
      void client.invalidateQueries({ queryKey: ['team'] });
      client.setQueryData(teamKey(data.team.id), data);
    },
    onSettled: settle,
  };
  const undoOnError = { onError: (_e: Error, _v: unknown, undo?: () => void) => undo?.() };

  const create = useMutation({
    mutationFn: (body: TeamCreate) =>
      bridgeApi<TeamResponse>('/api/teams', { method: 'POST', body: jsonBody(body) }),
    ...answered,
  });

  const edit = useMutation({
    mutationFn: ({ id, ...body }: TeamPatch & { id: string }) =>
      bridgeApi<TeamResponse>(path(id), { method: 'PATCH', body: jsonBody(body) }),
    onMutate: ({ id, name }) =>
      patch(client, (list) =>
        name === undefined
          ? list
          : { ...list, teams: list.teams?.map((t) => (t.id === id ? { ...t, name } : t)) },
      ),
    ...undoOnError,
    ...answered,
  });

  const members = useMutation({
    mutationFn: ({ id, ...body }: TeamMembersPut & { id: string }) =>
      bridgeApi<TeamResponse>(`${path(id)}/members`, { method: 'PUT', body: jsonBody(body) }),
    onMutate: ({ id, ...change }) => patch(client, (list) => withMembers(list, id, change)),
    ...undoOnError,
    ...answered,
  });

  const end = useMutation({
    mutationFn: (id: string) => bridgeApi<TeamResponse>(path(id), { method: 'DELETE' }),
    onMutate: (id) => patch(client, (list) => withoutTeam(list, id)),
    ...undoOnError,
    ...answered,
  });

  return { create, edit, members, end };
}
