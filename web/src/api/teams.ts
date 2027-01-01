// Teams (docs/teams.md): one with who is and was in it, for its page, and the owner's writes. Each
// write that moves a row puts its change into the cached sessions list at once, as the groups' do
// (api/session-groups.ts), and puts the list back when the server refuses; every answer is the
// team, which its page then shows. What the owner writes to it is sent from here too.
import type {
  HostedSessionsResponse,
  TeamCreate,
  TeamLimits,
  TeamMembersPut,
  TeamPatch,
  TeamPausePost,
  TeamResponse,
  TeamSend,
  TeamSent,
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

  const pause = useMutation({
    mutationFn: ({ id, ...body }: TeamPausePost & { id: string }) =>
      bridgeApi<TeamResponse>(`${path(id)}/pause`, { method: 'POST', body: jsonBody(body) }),
    ...answered,
  });

  const goOn = useMutation({
    mutationFn: (id: string) =>
      bridgeApi<TeamResponse>(`${path(id)}/go-on`, { method: 'POST', body: jsonBody({}) }),
    ...answered,
  });

  /** On the Mac alone: a paired device and a linked computer are refused. */
  const limits = useMutation({
    mutationFn: ({ id, ...body }: TeamLimits & { id: string }) =>
      bridgeApi<TeamResponse>(`${path(id)}/limits`, { method: 'PATCH', body: jsonBody(body) }),
    ...answered,
  });

  return { create, edit, members, end, pause, goOn, limits };
}

/** Writes to a team; its page has what was written at once, and asks again what becomes of it. */
export function useTeamSend(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: TeamSend) =>
      bridgeApi<TeamSent>(`${path(id)}/messages`, { method: 'POST', body: jsonBody(body) }),
    onSuccess: ({ messages }) => {
      client.setQueryData<TeamResponse>(teamKey(id), (was) => {
        if (!was?.messages) return was;
        const sent = new Set(messages.map((m) => m.id));
        return { ...was, messages: [...messages, ...was.messages.filter((m) => !sent.has(m.id))] };
      });
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: teamKey(id) }),
        client.invalidateQueries({ queryKey: HOSTED_KEY }),
      ]),
  });
}
