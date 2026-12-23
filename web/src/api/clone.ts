// The New session dialog's GitHub part on the server (src/shared/types.ts, clone a repository
// first): whether this machine can clone, the account's repositories page by page, a repository
// typed, a folder to clone into, and the clone itself, read as a stream of events. Loaded with the
// dialog only.
import type {
  HostedCloneDestination,
  HostedCloneEvent,
  HostedCloneRequest,
  HostedGitHubResponse,
  HostedRepositoriesResponse,
  HostedRepositoryResponse,
} from '@shared/types';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { ApiError, ownWrites } from './client';
import { hostedApi, terminalToken } from './hosted';

const enc = encodeURIComponent;

/** Whether repositories can be cloned here: gh, the hosts it is logged in to, as whom. */
export const githubQuery = queryOptions({
  queryKey: ['hosted-github'],
  queryFn: ({ signal }) => hostedApi<HostedGitHubResponse>('/github', { signal }),
  staleTime: 30_000,
});

/** Asks gh again now: after a login, whatever the server asked lately. */
export const freshGitHub = ({ signal }: { signal?: AbortSignal } = {}) =>
  hostedApi<HostedGitHubResponse>('/github?fresh=1', { signal });

/** The account's repositories on a host, 100 a page, the most recently pushed first. */
export const repositoriesQuery = (host: string) =>
  infiniteQueryOptions({
    queryKey: ['hosted-github-repositories', host],
    queryFn: ({ pageParam, signal }) =>
      hostedApi<HostedRepositoriesResponse>(
        `/github/repositories?host=${enc(host)}${pageParam ? `&after=${enc(pageParam)}` : ''}`,
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    staleTime: 60_000,
  });

/** A repository typed or chosen: what it reads as, whether it is the account's, where it is already. */
export const repositoryQuery = (repository: string) =>
  queryOptions({
    queryKey: ['hosted-github-repository', repository],
    queryFn: ({ signal }) =>
      hostedApi<HostedRepositoryResponse>(`/github/repository?repository=${enc(repository)}`, {
        signal,
      }),
    staleTime: 30_000,
  });

/** A folder typed to clone into: where the repository would land, or why it may not. */
export const destinationQuery = (path: string) =>
  queryOptions({
    queryKey: ['hosted-clone-destination', path],
    queryFn: ({ signal }) =>
      hostedApi<HostedCloneDestination>(`/clones/destination?path=${enc(path)}`, { signal }),
    staleTime: 5_000,
  });

const CLONE_REQUEST = { method: 'POST', path: '/api/hosted-sessions/clones' } as const;

/**
 * Clones a repository, telling each of its events as it comes. Settles once the stream ends;
 * throws an ApiError when the server refused before starting. Aborting `signal` closes the
 * stream, which cancels the clone.
 */
export async function cloneRepository(
  input: HostedCloneRequest,
  onEvent: (event: HostedCloneEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const send = async (fresh: boolean) =>
    fetch('/api/hosted-sessions/clones', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson',
        'X-Vitrine-Token': await terminalToken(fresh),
      },
      body: JSON.stringify(input),
    });
  let res: Response;
  try {
    res = await send(false);
    if (res.status === 403) res = await send(true);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'The Vitrine server did not answer.', CLONE_REQUEST);
  }
  if (!res.ok || !res.body) {
    const body: unknown = await res.json().catch(() => null);
    const said =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : null;
    throw new ApiError(res.status, said ?? `HTTP ${res.status}`, { ...CLONE_REQUEST, said });
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    rest += decoder.decode(value, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim()) onEvent(JSON.parse(line) as HostedCloneEvent);
    }
  }
  // The clone is done: what it changed is shown at once, as any write's of this page.
  ownWrites.begin()();
  if (rest.trim()) onEvent(JSON.parse(rest) as HostedCloneEvent);
}

/** Stops a clone by its id. */
export const cancelClone = (id: string) =>
  hostedApi<{ ok: true }>(`/clones/${enc(id)}`, { method: 'DELETE' });
