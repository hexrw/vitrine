// What the UI reads from the server, as TanStack Query options.
// What a session's rows, the search, the settings and the Data page read are in page-queries.ts.
import type {
  BoardResponse,
  DataTablesResponse,
  DaysResponse,
  InboxResponse,
  PlanLimitsResponse,
  ProjectResponse,
  ProjectsResponse,
  SessionResponse,
  SettingsResponse,
  StorageResponse,
  TodoResponse,
  TodoView,
  TrashResponse,
  UsageGroupBy,
  UsageHistoryResponse,
  UsageRollupResponse,
  WorkItemResponse,
} from '@shared/types';
import { QueryClient, queryOptions } from '@tanstack/react-query';
import { Overtaken } from '@/lib/overtaken';
import { SettingWrites } from '@/lib/settings-writes';
import { ApiError, api } from './client';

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

/** What every session did on each day of a range (days are YYYY-MM-DD). */
export const daysQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: ['days', from, to],
    queryFn: ({ signal }) => api<DaysResponse>(`/api/days?from=${from}&to=${to}`, { signal }),
  });

/** The usage history of a range of days, priced at list price (docs/usage.md). */
export const usageHistoryQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: ['usage-history', from, to],
    queryFn: ({ signal }) =>
      api<UsageHistoryResponse>(`/api/usage/history?from=${from}&to=${to}`, { signal }),
  });

/**
 * The plan's limits as last read (docs/usage.md, "Plan limits"). Not among the change events'
 * keys: the sidebar's mark keeps it mounted, and once a minute is soon enough for figures the
 * server reads at most every 5 minutes.
 */
export const planLimitsQuery = queryOptions({
  queryKey: ['plan-limits'],
  queryFn: ({ signal }) => api<PlanLimitsResponse>('/api/usage/limits', { signal }),
  refetchInterval: 60_000,
  staleTime: 30_000,
});

/** The owner's Read now: the server reads again when 5 minutes have passed since the last read. */
export const refreshPlanLimits = () => api<PlanLimitsResponse>('/api/usage/limits?refresh=1');

/** The owner's Forget on an account that is not the active one: its reading goes. */
export const forgetPlanLimitsAccount = (account: string) =>
  api<PlanLimitsResponse>('/api/usage/limits/forget', {
    method: 'POST',
    body: JSON.stringify({ account }),
  });

/** Usage rolled up by day, project or work item. */
export const usageRollupQuery = (by: UsageGroupBy, from: string, to: string) =>
  queryOptions({
    queryKey: ['usage-rollup', by, from, to],
    queryFn: ({ signal }) =>
      api<UsageRollupResponse>(`/api/usage?by=${by}&from=${from}&to=${to}`, { signal }),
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

/** The page's writes of the settings, which no read from before them may undo. */
export const settingsWrites = new Overtaken();

/** Which write last changed each setting: its answer may touch those alone. */
export const settingKeys = new SettingWrites();

export const settingsQuery = queryOptions({
  queryKey: ['settings'],
  queryFn: ({ signal, client, queryKey }) =>
    settingsWrites.read(
      () => api<SettingsResponse>('/api/settings', { signal }),
      () => client.getQueryData<SettingsResponse>(queryKey),
    ),
});

export const projectsQuery = queryOptions({
  queryKey: ['projects'],
  queryFn: ({ signal }) => api<ProjectsResponse>('/api/projects', { signal }),
});

export const trashQuery = queryOptions({
  queryKey: ['trash'],
  queryFn: ({ signal }) => api<TrashResponse>('/api/trash', { signal }),
});

/** Open action items and questions across sessions, or those closed recently. */
export const todoQuery = (view: TodoView) =>
  queryOptions({
    queryKey: ['todo', view],
    queryFn: ({ signal }) => api<TodoResponse>(`/api/todo?view=${view}`, { signal }),
  });

/** The Inbox: every notification not dismissed, or (`session`) those about one session. */
export const inboxQuery = (session?: string | null) =>
  queryOptions({
    queryKey: ['inbox', session ?? null],
    queryFn: ({ signal }) =>
      api<InboxResponse>(
        session ? `/api/inbox?session=${encodeURIComponent(session)}` : '/api/inbox',
        { signal },
      ),
  });

/** Disk use by project, session and kind, the trash and what a cleanup frees. */
export const storageQuery = queryOptions({
  queryKey: ['storage'],
  queryFn: ({ signal }) => api<StorageResponse>('/api/storage', { signal }),
});

// The Data page reads the database only when asked: these keys are not live.

export const dataTablesQuery = queryOptions({
  queryKey: ['data-tables'],
  staleTime: 30_000,
  queryFn: ({ signal }) => api<DataTablesResponse>('/api/data/tables', { signal }),
});

/** A 4xx answer (no such session, a bad request) is the answer: asking again changes nothing. */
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
        // A failed query is not asked again just because another part of the page shows it:
        // the route's loader, Try again, and the server's change events ask again.
        retryOnMount: false,
      },
    },
  });
}
