// The sessions' life cycle from the pages (docs/sessions.md, "Life cycle"): opening a hosted
// session (brought back from the archive, its wake queued), Keep awake, Continue after a restart,
// archiving and bringing back, and what archiving leaves open. Loaded with the Sessions page and
// the Done dialog only, never with the board's first load.
import type {
  CarryOnResponse,
  DeclinedAllowResponse,
  HostedArchiveResponse,
  HostedCompactRequest,
  HostedSession,
  HostedSessionResponse,
  SelfControlResponse,
  SessionLeftoversResponse,
  SessionRemovalResponse,
  WakeUpResponse,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { jsonBody } from './client';
import { HOSTED_KEY, hostedApi, patchList } from './hosted';
import { boardQuery, storageQuery } from './queries';

const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  ...(body === undefined ? {} : { body: jsonBody(body) }),
});

const path = (id: string, what: string) => `/${encodeURIComponent(id)}/${what}`;

/**
 * A deliberate open: an archived session comes back, one that does not run gets its wake queued
 * (the answer says how many go first). The list hears of it at once.
 */
export function useOpenHosted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, cols, rows }: { id: string; cols?: number; rows?: number }) =>
      hostedApi<HostedSessionResponse>(path(id, 'open'), post({ cols, rows })).then(
        (r) => r.session,
      ),
    onSuccess: (session) => patchList(client, session),
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}

/** The Keep awake switch: never put to sleep for being idle. */
export function useKeepAwake() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) =>
      hostedApi<HostedSessionResponse>(path(id, 'keep-awake'), post({ on })).then((r) => r.session),
    onMutate: ({ id, on }) => {
      const before = client
        .getQueryData<{ sessions: HostedSession[] }>(HOSTED_KEY)
        ?.sessions.find((s) => s.id === id);
      if (before) patchList(client, { ...before, keepAwake: on });
    },
    onSuccess: (session) => patchList(client, session),
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}

/** Carry on after a limit: the session's own switch, over the setting limitCarryOn. */
export function useLimitCarryOn() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) =>
      hostedApi<HostedSessionResponse>(path(id, 'carry-on-after-limit'), post({ on })).then(
        (r) => r.session,
      ),
    onSuccess: (session) => patchList(client, session),
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}

/** Continue: the short prompt to a session a forced restart cut off in the middle of a turn. */
export function useContinueHosted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      hostedApi<HostedSessionResponse>(path(id, 'continue'), post()).then((r) => r.session),
    onSuccess: (session) => patchList(client, session),
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}

/** Compact: `/compact <focus>` typed into an idle session now (POST .../:id/compact). */
export function useCompactHosted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, focus }: { id: string; focus: string }) =>
      hostedApi<HostedSessionResponse>(
        path(id, 'compact'),
        post({ focus } satisfies HostedCompactRequest),
      ).then((r) => r.session),
    onSuccess: (session) => patchList(client, session),
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}

/**
 * Archives hosted sessions (those running go to sleep first) or brings them back; their board
 * sessions go with them, so the board is asked again too.
 */
export function useArchiveHosted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, archived }: { ids: readonly string[]; archived: boolean }) =>
      hostedApi<HostedArchiveResponse>('/archive', post({ ids, archived })).then((r) => r.sessions),
    onSuccess: (sessions) => {
      for (const s of sessions) patchList(client, s);
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: HOSTED_KEY }),
        client.invalidateQueries({ queryKey: boardQuery.queryKey }),
      ]),
  });
}

/**
 * What removing these sessions for good would take, and which may not go and why (hosted ids or
 * Claude session ids; `keepBefore`: the conversations before a rewind stay). Changes nothing;
 * asked afresh each time the dialog opens. The answer for the same sessions stays shown while the
 * other choice is worked out.
 */
export const removalPreviewQuery = (ids: readonly string[], keepBefore = false) =>
  queryOptions({
    queryKey: ['hosted-removal', { ids, keepBefore }] as const,
    queryFn: ({ signal }) =>
      hostedApi<SessionRemovalResponse>('/remove-preview', {
        ...post({ ids, keepBefore }),
        signal,
      }),
    placeholderData: (shown, query) =>
      query && query.queryKey[1].ids.join() === ids.join() ? shown : undefined,
    staleTime: 0,
    gcTime: 0,
  });

/** Removes ended, archived sessions for good; the list, the board and Storage are asked again. */
export function useRemoveForGood() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (what: { ids: readonly string[]; keepBefore: boolean }) =>
      hostedApi<SessionRemovalResponse>('/remove', post(what)),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: HOSTED_KEY }),
        client.invalidateQueries({ queryKey: boardQuery.queryKey }),
        client.invalidateQueries({ queryKey: storageQuery.queryKey }),
      ]),
  });
}

/** What archiving these sessions leaves open (hosted ids or Claude session ids); asked afresh each time. */
export const leftoversQuery = (ids: readonly string[]) =>
  queryOptions({
    queryKey: ['hosted-leftovers', ...ids],
    queryFn: ({ signal }) =>
      hostedApi<SessionLeftoversResponse>(
        `/leftovers?ids=${ids.map(encodeURIComponent).join(',')}`,
        { signal },
      ),
    staleTime: 0,
    gcTime: 0,
  });

/**
 * A session's wake-up: Cancel takes it back, Wake now types its note at once (POST
 * .../wake-ups/:id/cancel and .../now; docs/scheduling.md). The list hears of it at once.
 */
/** The owner's Carry on for a carry-on held after the Mac slept (docs/scheduling.md). */
export function useCarryOn() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      hostedApi<CarryOnResponse>(`/after-sleep/${encodeURIComponent(id)}/carry-on`, post()),
    onSuccess: (r) => {
      if (r.session) patchList(client, r.session);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: HOSTED_KEY });
      void client.invalidateQueries({ queryKey: ['session'] });
    },
  });
}

/** The owner allows what was declined while they were away: the session is told and may do it. */
export function useAllowDeclined() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      hostedApi<DeclinedAllowResponse>(`/declined/${encodeURIComponent(id)}/allow`, post()),
    onSettled: () => void client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}

/**
 * Takes back the sleep or the archive a session asked for itself, before its turn has ended
 * (docs/sessions.md, "A session ends itself").
 */
export function useCancelSelfControl() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      hostedApi<SelfControlResponse>(`/self-control/${encodeURIComponent(id)}/cancel`, post()),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: HOSTED_KEY });
      void client.invalidateQueries({ queryKey: ['session'] });
    },
  });
}

export function useWakeUpAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'cancel' | 'now' }) =>
      hostedApi<WakeUpResponse>(`/wake-ups/${encodeURIComponent(id)}/${action}`, post()),
    onSuccess: (r) => {
      if (r.session) patchList(client, r.session);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: HOSTED_KEY });
      void client.invalidateQueries({ queryKey: ['session'] });
    },
  });
}
