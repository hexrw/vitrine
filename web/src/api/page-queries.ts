// What the pages behind the first load read from the server, as TanStack Query options: kept
// apart from queries.ts so the first load carries only what the router and the shell ask for.
import type {
  ActivityResponse,
  DataRowResponse,
  DataRowsResponse,
  DecisionsResponse,
  DiffResponse,
  FileDiffResponse,
  PlanResponse,
  ProvidersResponse,
  ReportResponse,
  SearchKind,
  SearchResponse,
  SessionSpendResponse,
  SessionUsageResponse,
  WorkItemsResponse,
} from '@shared/types';
import { queryOptions } from '@tanstack/react-query';
import { fileUrl } from '@/lib/files';
import { ApiError, api } from './client';

const sessionPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}`;

const dataTablePath = (table: string) => `/api/data/tables/${encodeURIComponent(table)}`;

/** What the session's transcript shows; read on first request, then kept current by change events. */
export const activityQuery = (id: string) =>
  queryOptions({
    queryKey: ['activity', id],
    queryFn: ({ signal }) =>
      api<ActivityResponse>(`/api/sessions/${encodeURIComponent(id)}/activity`, { signal }),
  });

/** The session's last report and the ones before it. */
export const reportQuery = (id: string) =>
  queryOptions({
    queryKey: ['report', id],
    queryFn: ({ signal }) => api<ReportResponse>(`${sessionPath(id)}/report`, { signal }),
  });

/** Claude Code's own task list. */
export const planQuery = (id: string) =>
  queryOptions({
    queryKey: ['plan', id],
    queryFn: ({ signal }) => api<PlanResponse>(`${sessionPath(id)}/plan`, { signal }),
  });

/** What the session waits on, and what the owner decided. */
export const decisionsQuery = (id: string) =>
  queryOptions({
    queryKey: ['decisions', id],
    queryFn: ({ signal }) => api<DecisionsResponse>(`${sessionPath(id)}/decisions`, { signal }),
  });

/** Working time, turns and tokens. */
export const sessionUsageQuery = (id: string) =>
  queryOptions({
    queryKey: ['usage', id],
    queryFn: ({ signal }) => api<SessionUsageResponse>(`${sessionPath(id)}/usage`, { signal }),
  });

/** What the session and its subagents spent, why, and its heavy-use flag (docs/usage.md). */
export const sessionSpendQuery = (id: string) =>
  queryOptions({
    queryKey: ['spend', id],
    queryFn: ({ signal }) => api<SessionSpendResponse>(`${sessionPath(id)}/spend`, { signal }),
  });

/** The session's code changes; `commits` (how many the transcript shows) keys it, so a new commit asks git again. */
export const diffQuery = (id: string, commits: number) =>
  queryOptions({
    queryKey: ['diff', id, commits],
    staleTime: 60_000,
    queryFn: ({ signal }) => api<DiffResponse>(`${sessionPath(id)}/diff`, { signal }),
  });

/**
 * One file's diff, at the diff's head: the same head always gives the same text. `repository`
 * names which of the session's repositories it is in (null: the one the diff shows first). `since`:
 * only what changed in it since that review, `tree` being what the repository held when its files
 * were listed (api/review.ts).
 */
export const fileDiffQuery = (
  id: string,
  path: string,
  uncommitted: boolean,
  head: string | null,
  repository: string | null = null,
  since: { review: string; tree: string | null } | null = null,
) =>
  queryOptions({
    queryKey: [
      'file-diff',
      id,
      repository,
      head,
      path,
      uncommitted,
      ...(since ? [since.review, since.tree] : []),
    ],
    staleTime: uncommitted || (since && !since.tree) ? 30_000 : Number.POSITIVE_INFINITY,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ path });
      if (uncommitted) params.set('uncommitted', '1');
      if (since) params.set('since', since.review);
      if (repository) params.set('repository', repository);
      return api<FileDiffResponse>(`${sessionPath(id)}/diff/file?${params}`, { signal });
    },
  });

/** Full-text search; a new query cancels the one before it. */
export const searchQuery = (q: string, kind: SearchKind | null, limit: number) =>
  queryOptions({
    queryKey: ['search', q, kind, limit],
    staleTime: 30_000,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ q, limit: String(limit) });
      if (kind) params.set('kind', kind);
      return api<SearchResponse>(`/api/search?${params}`, { signal });
    },
  });

export const workItemsQuery = queryOptions({
  queryKey: ['work-items'],
  queryFn: ({ signal }) => api<WorkItemsResponse>('/api/work-items', { signal }),
});

/** Each provider host, its login, its counts and the last sync run. */
export const providersQuery = queryOptions({
  queryKey: ['providers'],
  queryFn: ({ signal }) => api<ProvidersResponse>('/api/providers', { signal }),
});

/** One page of a table's rows; `search` is the endpoint's query string (lib/data.ts rowsSearch). */
export const dataRowsQuery = (table: string, search: string) =>
  queryOptions({
    queryKey: ['data-rows', table, search],
    staleTime: 30_000,
    queryFn: ({ signal }) =>
      api<DataRowsResponse>(`${dataTablePath(table)}/rows?${search}`, { signal }),
  });

/** One row with the rows it points at and those pointing at it. */
export const dataRowQuery = (table: string, key: Readonly<Record<string, string>>) =>
  queryOptions({
    queryKey: ['data-row', table, key],
    staleTime: 30_000,
    queryFn: ({ signal }) =>
      api<DataRowResponse>(`${dataTablePath(table)}/row?${new URLSearchParams(key)}`, { signal }),
  });

export const PREVIEW_BYTES = 65_536;

/** The first 64 KB of a stored text file. Stored files never change, so this is cached for good. */
export const textHeadQuery = (key: string) =>
  queryOptions({
    queryKey: ['file-head', key],
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async ({ signal }) => {
      let res: Response;
      try {
        res = await fetch(fileUrl(key), {
          headers: { Range: `bytes=0-${PREVIEW_BYTES - 1}` },
          signal,
        });
      } catch {
        throw new ApiError(0, 'The Vitrine server did not answer.', { path: fileUrl(key) });
      }
      if (res.status === 416) return ''; // an empty file has no first byte
      if (!res.ok) {
        throw new ApiError(res.status, 'This file could not be loaded.', { path: fileUrl(key) });
      }
      return res.text();
    },
  });
