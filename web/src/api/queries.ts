// What the UI reads from the server, as TanStack Query options.
import type {
  ActivityResponse,
  BoardResponse,
  DataRowResponse,
  DataRowsResponse,
  DataTablesResponse,
  DaysResponse,
  DecisionsResponse,
  DiffResponse,
  FileDiffResponse,
  PlanResponse,
  ProjectResponse,
  ProjectsResponse,
  ProvidersResponse,
  ReportResponse,
  SearchKind,
  SearchResponse,
  SessionResponse,
  SessionUsageResponse,
  SettingsResponse,
  StorageResponse,
  TrashResponse,
  UsageGroupBy,
  UsageRollupResponse,
  WorkItemResponse,
  WorkItemsResponse,
} from '@shared/types';
import { QueryClient, queryOptions } from '@tanstack/react-query';
import { fileUrl } from '@/lib/files';
import { ApiError, api } from './client';

const sessionPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}`;

export const boardQuery = queryOptions({
  queryKey: ['board'],
  queryFn: ({ signal }) => api<BoardResponse>('/api/sessions', { signal }),
});

export const sessionQuery = (id: string) =>
  queryOptions({
    queryKey: ['session', id],
    queryFn: ({ signal }) =>
      api<SessionResponse>(`/api/sessions/${encodeURIComponent(id)}`, { signal }),
  });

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

/** The session's code changes; `commits` (how many the transcript shows) keys it, so a new commit asks git again. */
export const diffQuery = (id: string, commits: number) =>
  queryOptions({
    queryKey: ['diff', id, commits],
    staleTime: 60_000,
    queryFn: ({ signal }) => api<DiffResponse>(`${sessionPath(id)}/diff`, { signal }),
  });

/**
 * One file's diff, at the diff's head: the same head always gives the same text. `repository`
 * names which of the session's repositories it is in (null: the one the diff shows first).
 */
export const fileDiffQuery = (
  id: string,
  path: string,
  uncommitted: boolean,
  head: string | null,
  repository: string | null = null,
) =>
  queryOptions({
    queryKey: ['file-diff', id, repository, head, path, uncommitted],
    staleTime: uncommitted ? 30_000 : Number.POSITIVE_INFINITY,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ path });
      if (uncommitted) params.set('uncommitted', '1');
      if (repository) params.set('repository', repository);
      return api<FileDiffResponse>(`${sessionPath(id)}/diff/file?${params}`, { signal });
    },
  });

/** What every session did on each day of a range (days are YYYY-MM-DD). */
export const daysQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: ['days', from, to],
    queryFn: ({ signal }) => api<DaysResponse>(`/api/days?from=${from}&to=${to}`, { signal }),
  });

/** Usage rolled up by day, project or work item. */
export const usageRollupQuery = (by: UsageGroupBy, from: string, to: string) =>
  queryOptions({
    queryKey: ['usage-rollup', by, from, to],
    queryFn: ({ signal }) =>
      api<UsageRollupResponse>(`/api/usage?by=${by}&from=${from}&to=${to}`, { signal }),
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

export const projectQuery = (id: string) =>
  queryOptions({
    queryKey: ['project', id],
    queryFn: ({ signal }) =>
      api<ProjectResponse>(`/api/projects/${encodeURIComponent(id)}`, { signal }),
  });

export const workItemQuery = (id: string) =>
  queryOptions({
    queryKey: ['work-item', id],
    queryFn: ({ signal }) =>
      api<WorkItemResponse>(`/api/work-items/${encodeURIComponent(id)}`, { signal }),
  });

export const workItemsQuery = queryOptions({
  queryKey: ['work-items'],
  queryFn: ({ signal }) => api<WorkItemsResponse>('/api/work-items', { signal }),
});

export const settingsQuery = queryOptions({
  queryKey: ['settings'],
  queryFn: ({ signal }) => api<SettingsResponse>('/api/settings', { signal }),
});

export const projectsQuery = queryOptions({
  queryKey: ['projects'],
  queryFn: ({ signal }) => api<ProjectsResponse>('/api/projects', { signal }),
});

export const trashQuery = queryOptions({
  queryKey: ['trash'],
  queryFn: ({ signal }) => api<TrashResponse>('/api/trash', { signal }),
});

/** Disk use by project, session and kind, the trash and what a cleanup frees. */
export const storageQuery = queryOptions({
  queryKey: ['storage'],
  queryFn: ({ signal }) => api<StorageResponse>('/api/storage', { signal }),
});

/** Each provider host, its login, its counts and the last sync run. */
export const providersQuery = queryOptions({
  queryKey: ['providers'],
  queryFn: ({ signal }) => api<ProvidersResponse>('/api/providers', { signal }),
});

// The Data page reads the database only when asked: these keys are not live.

const dataTablePath = (table: string) => `/api/data/tables/${encodeURIComponent(table)}`;

export const dataTablesQuery = queryOptions({
  queryKey: ['data-tables'],
  staleTime: 30_000,
  queryFn: ({ signal }) => api<DataTablesResponse>('/api/data/tables', { signal }),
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
        throw new ApiError(0, 'The Vitrine server did not answer.');
      }
      if (res.status === 416) return ''; // an empty file has no first byte
      if (!res.ok) throw new ApiError(res.status, 'This file could not be loaded.');
      return res.text();
    },
  });

function shouldRetry(count: number, error: Error): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  return count < 2;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // The server says when anything changed (see live.ts); until then the cache is right.
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: 30 * 60_000,
        refetchOnWindowFocus: false,
        retry: shouldRetry,
      },
    },
  });
}
