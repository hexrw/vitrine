// The worktrees of a project, or of all of them (docs/worktrees.md): read when their list opens and
// not on every change of the board, since each read runs git in every one of them. Changes, and what
// has the forge asked, carry the per-install terminal token, as a project's sections do.
import type {
  WorktreeRemoveRequest,
  WorktreeRemoveResponse,
  WorktreeSetupResponse,
  WorktreeSize,
  WorktreesMergedRequest,
  WorktreesResponse,
  WorktreeUndoResponse,
} from '@shared/types';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { ApiError, api, jsonBody } from './client';
import { terminalToken } from './hosted';

const BASE = '/api/worktrees';
export const WORKTREES_KEY = ['worktrees'] as const;

/** `ask`: the forge is asked which branches were merged, with the owner's login, which takes longer. */
export const worktreesQuery = (project: string | null, ask = false) =>
  queryOptions({
    queryKey: [...WORKTREES_KEY, project, ask],
    queryFn: ({ signal }) =>
      ask
        ? change<WorktreesResponse>('/merged', 'POST', { project } satisfies WorktreesMergedRequest)
        : api<WorktreesResponse>(project ? `${BASE}?${new URLSearchParams({ project })}` : BASE, {
            signal,
          }),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

export const worktreeSizeQuery = (project: string, path: string) =>
  queryOptions({
    queryKey: ['worktree-size', path],
    queryFn: ({ signal }) =>
      api<WorktreeSize>(`${BASE}/size?${new URLSearchParams({ project, path })}`, { signal }),
    staleTime: 10 * 60_000,
  });

const wrongToken = (error: unknown) =>
  error instanceof ApiError && error.status === 403 && /terminal token/.test(error.message);

async function change<T>(path: string, method: 'POST' | 'PUT', body: unknown): Promise<T> {
  const call = async (fresh: boolean) =>
    api<T>(`${BASE}${path}`, {
      method,
      headers: { 'X-Vitrine-Token': await terminalToken(fresh) },
      body: jsonBody(body),
    });
  try {
    return await call(false);
  } catch (error) {
    if (wrongToken(error)) return call(true);
    throw error;
  }
}

export const removeWorktree = (request: WorktreeRemoveRequest) =>
  change<WorktreeRemoveResponse>('/remove', 'POST', request);
export const undoRemoval = (id: string) => change<WorktreeUndoResponse>('/undo', 'POST', { id });
export const saveSetup = (project: string, command: string) =>
  change<WorktreeSetupResponse>('/setup', 'PUT', { project, command });
