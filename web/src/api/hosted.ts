// The sessions Vitrine runs in its own terminals (hosted sessions): their REST endpoints, which
// all carry the per-install terminal token (src/shared/types.ts, hosted sessions).
import type {
  HerdrImportRequest,
  HerdrImportResponse,
  HerdrStatusResponse,
  HostedBaseResponse,
  HostedBranchRequest,
  HostedBranchResponse,
  HostedFoldersResponse,
  HostedFreshResponse,
  HostedPlaceResponse,
  HostedRecentFoldersResponse,
  HostedRepliesResponse,
  HostedResumableResponse,
  HostedResumableSearchResponse,
  HostedRewindResponse,
  HostedSession,
  HostedSessionCreate,
  HostedSessionResponse,
  HostedSessionsResponse,
  HostedStartResponse,
  HostedTicketSearchResponse,
  HostedTicketsResponse,
  HostedTokenResponse,
  HostedWorktreeCreate,
  HostedWorktreeResponse,
  SdkFilesPreview,
  SdkFilesRestored,
  SdkFilesRestoreInput,
  SessionAskResponse,
  SessionAsksResponse,
  SessionContextParts,
  StartOptionsResponse,
  TicketSourceName,
} from '@shared/types';
import {
  keepPreviousData,
  type QueryClient,
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { laterView } from '@/lib/later-view';
import { ApiError, api, type Fetch, jsonBody } from './client';

let token: Promise<string> | null = null;

/** The terminal token: asked once per page; `fresh` asks again (after the server refused it). */
export function terminalToken(fresh = false): Promise<string> {
  if (fresh || !token) {
    const asked = api<HostedTokenResponse>('/api/hosted-sessions/token').then((r) => r.token);
    token = asked;
    asked.catch(() => {
      if (token === asked) token = null;
    });
  }
  return token;
}

const wrongToken = (error: unknown) =>
  error instanceof ApiError && error.status === 403 && /terminal token/.test(error.message);

/** A call to /api/hosted-sessions<path> with the token; a token the server no longer takes is asked for again once. */
export function hostedApi<T>(path: string, init: RequestInit = {}, send?: Fetch): Promise<T> {
  return bridgeApi<T>(`/api/hosted-sessions${path}`, init, send);
}

/**
 * A call to an endpoint behind the terminal bridge's checks (hosted sessions, the helper, Jira
 * connections) with the token; a token the server no longer takes is asked for again once.
 */
export async function bridgeApi<T>(url: string, init: RequestInit = {}, send?: Fetch): Promise<T> {
  const call = async (fresh: boolean) => {
    const headers = new Headers(init.headers);
    headers.set('X-Vitrine-Token', await terminalToken(fresh));
    return api<T>(url, { ...init, headers }, send);
  };
  try {
    return await call(false);
  } catch (error) {
    if (wrongToken(error)) return call(true);
    throw error;
  }
}

export const HOSTED_KEY = ['hosted-sessions'] as const;

export const hostedSessionsQuery = queryOptions({
  queryKey: HOSTED_KEY,
  // No signal: on a slow first load the pending page's column asks for it, and that column is
  // swapped for the app's own while the answer is on its way. With a signal the request would be
  // cancelled with the last component that shows it, and asked again by the next.
  queryFn: () => hostedApi<HostedSessionsResponse>(''),
  // The server's change events say when a record or Claude's status changed. Without the
  // daemon nothing changes them, so ask now and then until it is back.
  refetchInterval: (query) => (query.state.data?.daemon === false ? 5000 : false),
});

/** The import plan of herdr's panes: asked each time the dialog opens, never kept. */
/**
 * A session's latest replies (what Claude wrote, as Markdown), newest first. Read again on every
 * change event while a page shows the session (lib/live.ts), and when Claude's status changes.
 */
export const repliesQuery = (id: string) =>
  queryOptions({
    queryKey: ['hosted-replies', id],
    queryFn: ({ signal }) =>
      hostedApi<HostedRepliesResponse>(`/${encodeURIComponent(id)}/replies`, { signal }),
  });

/**
 * Whether the running session daemon applies start options, and the defaults a new session gets
 * (src/shared/start-options.ts). An older server's 404 reads as none to offer (null).
 */
export const startOptionsQuery = queryOptions({
  queryKey: ['start-options'],
  queryFn: ({ signal }) =>
    hostedApi<StartOptionsResponse>('/start-options', { signal }).catch(
      (error: unknown): StartOptionsResponse | null => {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      },
    ),
  staleTime: 30_000,
});

/** The same for one folder: `sdk.folderWhy` says why the Agent SDK cannot start in it. */
export const folderStartQuery = (cwd: string) =>
  queryOptions({
    queryKey: [...startOptionsQuery.queryKey, cwd],
    queryFn: ({ signal }) =>
      hostedApi<StartOptionsResponse>(`/start-options?cwd=${encodeURIComponent(cwd)}`, { signal }),
    staleTime: 0,
    retry: false,
  });

/**
 * Whether herdr is on this machine, so its import is offered at all (Settings, the palette, an
 * empty Sessions list). Nothing is run to find out; an older server's 404 reads as no herdr.
 */
export const herdrStatusQuery = queryOptions({
  queryKey: ['herdr-status'],
  queryFn: ({ signal }) =>
    hostedApi<HerdrStatusResponse>('/herdr/installed', { signal }).catch(
      (error: unknown): HerdrStatusResponse => {
        if (error instanceof ApiError && error.status === 404) return { installed: false };
        throw error;
      },
    ),
  staleTime: 60_000,
});

export const herdrPlanQuery = queryOptions({
  queryKey: ['herdr-plan'],
  queryFn: ({ signal }) => hostedApi<HerdrImportResponse>('/herdr', { signal }),
  staleTime: 0,
  gcTime: 0,
});

/**
 * Puts a changed record into the cached list (or takes one out). What the board knows of it
 * (project, tickets, activity) comes with the REST answers only: a record the terminal heard of
 * keeps the list's.
 */
export function patchList(client: QueryClient, session: HostedSession | null, removed?: string) {
  client.setQueryData<HostedSessionsResponse>(HOSTED_KEY, (old) => {
    if (!old) return old;
    if (removed) return { ...old, sessions: old.sessions.filter((s) => s.id !== removed) };
    if (!session) return old;
    const known = old.sessions.some((s) => s.id === session.id);
    return {
      ...old,
      sessions: known
        ? old.sessions.map((s) => (s.id === session.id ? { ...s, ...laterView(s, session) } : s))
        : [...old.sessions, session],
    };
  });
}

/** What the New session dialog offers for a project: its folders, worktrees and recent prompts. */
export const startQuery = (project: string) =>
  queryOptions({
    queryKey: ['hosted-start', project],
    queryFn: ({ signal }) =>
      hostedApi<HostedStartResponse>(`/start/${encodeURIComponent(project)}`, { signal }),
    staleTime: 10_000,
  });

/** The folders a typed path may go on to (directories only). */
export const foldersQuery = (path: string) =>
  queryOptions({
    queryKey: ['hosted-folders', path],
    queryFn: ({ signal }) =>
      hostedApi<HostedFoldersResponse>(`/folders?path=${encodeURIComponent(path)}`, { signal }),
    staleTime: 30_000,
  });

/** The files and folders a path typed after @ in the chat's box may go on to (names only). */
export const entriesQuery = (path: string) =>
  queryOptions({
    queryKey: ['hosted-entries', path],
    queryFn: ({ signal }) =>
      hostedApi<HostedFoldersResponse>(`/folders?path=${encodeURIComponent(path)}&files=1`, {
        signal,
      }),
    staleTime: 10_000,
  });

/** The folders sessions last ran in and the projects' own, those still there: offered before a path is typed. */
export const recentFoldersQuery = queryOptions({
  queryKey: ['hosted-recent-folders'],
  queryFn: ({ signal }) => hostedApi<HostedRecentFoldersResponse>('/recent-folders', { signal }),
  staleTime: 30_000,
});

/** Every session of this machine's Claude Code, each offered to resume or held back with why. */
export const resumableQuery = queryOptions({
  queryKey: ['hosted-resumable'],
  queryFn: ({ signal }) => hostedApi<HostedResumableResponse>('/resumable', { signal }),
  staleTime: 30_000,
});

/** The Resume list's search over what the sessions said: the best first, `limit` of them. */
export const resumableSearchQuery = (query: string, limit: number) =>
  queryOptions({
    queryKey: ['hosted-resumable', 'search', query, limit],
    queryFn: ({ signal }) =>
      hostedApi<HostedResumableSearchResponse>(
        `/resumable/search?q=${encodeURIComponent(query)}&limit=${limit}`,
        { signal },
      ),
    staleTime: 30_000,
  });

/** A project's tickets as the dialog offers them, most recently active first, each issue once. */
export const projectTicketsQuery = (project: string) =>
  queryOptions({
    queryKey: ['hosted-start', project, 'tickets'],
    queryFn: ({ signal }) =>
      hostedApi<HostedTicketsResponse>(`/start/${encodeURIComponent(project)}/tickets`, {
        signal,
      }),
    staleTime: 30_000,
  });

/**
 * One ticket source of a project searched for what is typed (its recent open issues for nothing,
 * that one issue for a key). A failure the source had is in the answer's `problem`, so it is not
 * asked again by itself; a search typed further cancels this one.
 */
export const ticketSearchQuery = (project: string, source: TicketSourceName, text: string) =>
  queryOptions({
    queryKey: ['hosted-start', project, 'tickets', 'search', source, text],
    queryFn: ({ signal }) =>
      hostedApi<HostedTicketSearchResponse>(
        `/start/${encodeURIComponent(project)}/tickets/search?source=${source}&q=${encodeURIComponent(text)}`,
        { signal },
      ),
    staleTime: 60_000,
    retry: false,
  });

/** What the server finds of a folder typed: why no session starts there, else its repository. */
export const placeQuery = (path: string) =>
  queryOptions({
    queryKey: ['hosted-place', path],
    queryFn: ({ signal }) =>
      hostedApi<HostedPlaceResponse>(`/place?path=${encodeURIComponent(path)}`, { signal }),
    staleTime: 10_000,
  });

/** Whether a base typed names a commit in the repository holding a folder. */
export const baseQuery = (folder: string, base: string) =>
  queryOptions({
    queryKey: ['hosted-base', folder, base],
    queryFn: ({ signal }) =>
      hostedApi<HostedBaseResponse>(
        `/base?folder=${encodeURIComponent(folder)}&base=${encodeURIComponent(base)}`,
        { signal },
      ),
    staleTime: 10_000,
  });

const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  ...(body === undefined ? {} : { body: jsonBody(body) }),
});

/** Starts Claude in a new terminal (or resumes a Claude session in one). */
export function useCreateHosted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: HostedSessionCreate) =>
      hostedApi<HostedSessionResponse>('', post(input)).then((r) => r.session),
    onSuccess: (session) => patchList(client, session),
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}

/** Copies a session's conversation, whole or up to a message, and starts the copy (Branch). */
export function useBranchHosted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ ref, ...input }: HostedBranchRequest & { ref: string }) =>
      hostedApi<HostedBranchResponse>(`/${encodeURIComponent(ref)}/branch`, post(input)),
    onSuccess: (made) => patchList(client, made.session),
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}

/** Starts a new session that reads this one's newest handoff (docs/compaction.md, "Start fresh"). */
export function useStartFresh() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ref: string) =>
      hostedApi<HostedFreshResponse>(`/${encodeURIComponent(ref)}/fresh`, post({})),
    onSuccess: (made) => patchList(client, made.session),
    onSettled: (made) => {
      void client.invalidateQueries({ queryKey: HOSTED_KEY });
      // The page of the one before names it now.
      if (made) void client.invalidateQueries({ queryKey: ['session', made.from] });
    },
  });
}

/**
 * What fills a session's context, as Claude Code counts it; for a session that cannot be asked, why.
 * Asked again as its turn starts or ends (`status`): asking costs nothing.
 */
export const contextPartsQuery = (session: Pick<HostedSession, 'id' | 'state' | 'status'>) =>
  queryOptions({
    queryKey: ['hosted-context', session.id, session.state, session.status],
    queryFn: ({ signal }) =>
      hostedApi<SessionContextParts>(`/${encodeURIComponent(session.id)}/context`, { signal }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

const asksKey = (ref: string) => ['session-asks', ref];

/** What a session was asked (Ask), the newest first; read each second while one is answered. */
export const asksQuery = (ref: string) =>
  queryOptions({
    queryKey: asksKey(ref),
    queryFn: ({ signal }) =>
      hostedApi<SessionAsksResponse>(`/${encodeURIComponent(ref)}/asks`, { signal }),
    refetchInterval: (query) =>
      query.state.data?.asks.some((ask) => ask.state === 'running') ? 1000 : false,
  });

/** Puts a question to a session without waking it; its answer comes in the list (asksQuery). */
export function useAskSession(ref: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (question: string) =>
      hostedApi<SessionAskResponse>(`/${encodeURIComponent(ref)}/ask`, post({ question })),
    onSettled: () => client.invalidateQueries({ queryKey: asksKey(ref) }),
  });
}

/** Ends the question being answered, its process with it. */
export function useStopAsk(ref: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => hostedApi<SessionAskResponse>(`/${encodeURIComponent(ref)}/ask/stop`, post()),
    onSettled: () => client.invalidateQueries({ queryKey: asksKey(ref) }),
  });
}

/** The session goes on from just before a prompt, in a copy (Rewind to before this). */
export function useRewindHosted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, at }: { id: string; at: string }) =>
      hostedApi<HostedRewindResponse>(`/${encodeURIComponent(id)}/rewind`, post({ at })),
    onSuccess: (done) => patchList(client, done.session),
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}

/** Opens Claude Code's own menu that restores files, in the session's terminal. */
export function useRestoreFiles() {
  return useMutation({
    mutationFn: (id: string) =>
      hostedApi<HostedSessionResponse>(`/${encodeURIComponent(id)}/restore-files`, post({})),
  });
}

/** What Restore files would change in a session without a terminal: asked anew each time. */
export const restorePreviewQuery = (id: string, at: string) =>
  queryOptions({
    queryKey: ['hosted-restore', id, at],
    queryFn: ({ signal }) =>
      hostedApi<SdkFilesPreview>(
        `/${encodeURIComponent(id)}/sdk/files?at=${encodeURIComponent(at)}`,
        { signal },
      ),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });

/** Puts back the files that were shown; refused when they are not those any more. */
export function useRestoreShown(id: string) {
  return useMutation({
    mutationFn: (input: SdkFilesRestoreInput) =>
      hostedApi<SdkFilesRestored>(`/${encodeURIComponent(id)}/sdk/files`, post(input)),
  });
}

/** Makes a worktree as `claude --worktree` does; the project's start info is asked again. */
export function useCreateWorktree() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: HostedWorktreeCreate) =>
      hostedApi<HostedWorktreeResponse>('/worktrees', post(input)),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['hosted-start'] }),
        client.invalidateQueries({ queryKey: ['hosted-place'] }),
      ]),
  });
}

export type HostedAction = 'stop' | 'wake';

/** Stop or wake a session. */
export function useHostedAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: HostedAction }) =>
      hostedApi<HostedSessionResponse>(`/${encodeURIComponent(id)}/${action}`, post()).then(
        (r) => r.session,
      ),
    onSuccess: (session) => patchList(client, session),
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}

export function useRenameHosted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string | null }) =>
      hostedApi<HostedSessionResponse>(`/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: jsonBody({ title }),
      }).then((r) => r.session),
    onSuccess: (session) => patchList(client, session),
  });
}

export function useRemoveHosted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      hostedApi<{ ok: true }>(`/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(() => id),
    onSuccess: (id) => patchList(client, null, id),
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}

/** The new order: shown at once, then what the server answers. */
export function useReorderHosted() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) =>
      hostedApi<HostedSessionsResponse>('/order', { method: 'PUT', body: jsonBody({ ids }) }),
    // The list goes by `position` in the owner's order: the new places show at once, and a read
    // of the list already under way cannot put the old order back while the answer is pending.
    onMutate: async (ids) => {
      await client.cancelQueries({ queryKey: HOSTED_KEY });
      const before = client.getQueryData<HostedSessionsResponse>(HOSTED_KEY);
      if (before) {
        const at = new Map(ids.map((id, i) => [id, i]));
        const sessions = [...before.sessions]
          .sort((a, b) => (at.get(a.id) ?? ids.length) - (at.get(b.id) ?? ids.length))
          .map((s, position) => ({ ...s, position }));
        client.setQueryData<HostedSessionsResponse>(HOSTED_KEY, { ...before, sessions });
      }
      return { before };
    },
    onError: (_error, _ids, context) => {
      if (context?.before) client.setQueryData(HOSTED_KEY, context.before);
    },
    onSuccess: (data) => client.setQueryData(HOSTED_KEY, data),
  });
}

/** Imports the chosen herdr panes as sleeping sessions. */
export function useImportHerdr() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: HerdrImportRequest) =>
      hostedApi<HerdrImportResponse>('/herdr', post(input)),
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
}
