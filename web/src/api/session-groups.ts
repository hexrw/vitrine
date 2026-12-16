// The groups the owner makes inside a project on the Sessions list: their writes, on the hosted
// sessions' endpoints (src/shared/types.ts, SessionGroup). Each puts its change into the cached
// list at once, so a dropped row or a renamed group shows before the answer comes, and puts the
// list back as it was when the server refuses.
import type {
  HostedSessionsResponse,
  SessionGroup,
  SessionGroupCreate,
  SessionGroupRemoved,
  SessionGroupResponse,
  SessionGroupsResponse,
} from '@shared/types';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { jsonBody } from './client';
import { HOSTED_KEY, hostedApi } from './hosted';

type List = HostedSessionsResponse;

/**
 * Changes the cached list now; returns how to put it back. A read of the list under way is
 * cancelled first, so it cannot bring back what was there before the change.
 */
function patch(client: QueryClient, change: (list: List) => List): () => void {
  void client.cancelQueries({ queryKey: HOSTED_KEY });
  const before = client.getQueryData<List>(HOSTED_KEY);
  if (before) client.setQueryData<List>(HOSTED_KEY, change(before));
  return () => {
    if (before) client.setQueryData(HOSTED_KEY, before);
  };
}

const withMembers = (list: List, sessions: readonly string[], group: string | null): List => {
  const moved = new Set(sessions);
  return {
    ...list,
    sessions: list.sessions.map((s) => (moved.has(s.id) ? { ...s, groupId: group } : s)),
  };
};

const withGroups = (list: List, groups: SessionGroup[]): List => ({ ...list, groups });

/** The group writes, each with its change shown at once. */
export function useGroupWrites() {
  const client = useQueryClient();
  const settle = () => client.invalidateQueries({ queryKey: HOSTED_KEY });
  const undoOnError = { onError: (_e: unknown, _v: unknown, undo?: () => void) => undo?.() };

  const create = useMutation({
    mutationFn: (body: SessionGroupCreate) =>
      hostedApi<SessionGroupResponse>('/groups', { method: 'POST', body: jsonBody(body) }),
    onSuccess: ({ group }, body) => {
      patch(client, (list) =>
        withMembers(
          withGroups(list, [...(list.groups ?? []).filter((g) => g.id !== group.id), group]),
          body.sessions ?? [],
          group.id,
        ),
      );
      void settle();
    },
  });

  const rename = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      hostedApi<SessionGroupResponse>(`/groups/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: jsonBody({ name }),
      }),
    onMutate: ({ id, name }) =>
      patch(client, (list) =>
        withGroups(
          list,
          (list.groups ?? []).map((g) => (g.id === id ? { ...g, name } : g)),
        ),
      ),
    ...undoOnError,
    onSettled: settle,
  });

  const reorder = useMutation({
    mutationFn: ({ projectKey, ids }: { projectKey: string; ids: string[] }) =>
      hostedApi<SessionGroupsResponse>('/groups/order', {
        method: 'PUT',
        body: jsonBody({ projectKey, ids }),
      }),
    onMutate: ({ ids }) =>
      patch(client, (list) =>
        withGroups(
          list,
          (list.groups ?? []).map((g) =>
            ids.includes(g.id) ? { ...g, position: ids.indexOf(g.id) } : g,
          ),
        ),
      ),
    ...undoOnError,
    onSettled: settle,
  });

  const move = useMutation({
    mutationFn: ({ sessions, group }: { sessions: string[]; group: string | null }) =>
      hostedApi<SessionGroupsResponse>('/groups/members', {
        method: 'PUT',
        body: jsonBody({ sessions, group }),
      }),
    onMutate: ({ sessions, group }) => patch(client, (list) => withMembers(list, sessions, group)),
    ...undoOnError,
    onSettled: settle,
  });

  const remove = useMutation({
    mutationFn: (id: string) =>
      hostedApi<SessionGroupRemoved>(`/groups/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onMutate: (id) =>
      patch(client, (list) => ({
        ...withGroups(
          list,
          (list.groups ?? []).filter((g) => g.id !== id),
        ),
        sessions: list.sessions.map((s) => (s.groupId === id ? { ...s, groupId: null } : s)),
      })),
    ...undoOnError,
    onSettled: settle,
  });

  return { create, rename, reorder, move, remove };
}
