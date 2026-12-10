// What the Skills page reads: every skill, one skill, one file of its folder, a search of their
// text and the skills trash; and the changes it makes, each carrying the per-install terminal token
// as the hosted sessions' endpoints do (src/shared/types.ts, skills). Loaded with the page. Skill folders change outside Vitrine with no event to say so,
// so these answers go stale after a short while and are read again when the window gets focus.
import type {
  PluginActionResponse,
  PluginInstallChoice,
  PluginInstallRequest,
  PluginResponse,
  PluginsResponse,
  SkillDeleteResponse,
  SkillFileResponse,
  SkillMoveRequest,
  SkillMoveResponse,
  SkillPlanResponse,
  SkillResponse,
  SkillRestoreResponse,
  SkillSearchResponse,
  SkillSwitchRequest,
  SkillSwitchResponse,
  SkillsResponse,
  SkillTrashResponse,
} from '@shared/types';
import { type QueryClient, queryOptions } from '@tanstack/react-query';
import { ApiError, api, jsonBody } from './client';
import { terminalToken } from './hosted';

const FRESH_MS = 15_000;
const skillPath = (id: string) => `/api/skills/${encodeURIComponent(id)}`;

export const skillsQuery = queryOptions({
  queryKey: ['skills'],
  queryFn: ({ signal }) => api<SkillsResponse>('/api/skills', { signal }),
  staleTime: FRESH_MS,
  refetchOnWindowFocus: true,
});

export const skillQuery = (id: string) =>
  queryOptions({
    queryKey: ['skill', id],
    queryFn: ({ signal }) => api<SkillResponse>(skillPath(id), { signal }),
    staleTime: FRESH_MS,
    refetchOnWindowFocus: true,
  });

/** The skills whose text holds every word: asked once the query has settled. */
export const skillSearchQuery = (query: string) =>
  queryOptions({
    queryKey: ['skill-search', query],
    queryFn: ({ signal }) =>
      api<SkillSearchResponse>(`/api/skills/search?q=${encodeURIComponent(query)}`, { signal }),
    staleTime: FRESH_MS,
  });

export const skillFileQuery = (id: string, path: string) =>
  queryOptions({
    queryKey: ['skill-file', id, path],
    queryFn: ({ signal }) =>
      api<SkillFileResponse>(`${skillPath(id)}/file?path=${encodeURIComponent(path)}`, { signal }),
    staleTime: FRESH_MS,
  });

/** What a copy or a move would do: asked each time the dialog's choice changes, never kept. */
export const skillPlanQuery = (id: string, action: 'copy' | 'move', to: string, checkout: number) =>
  queryOptions({
    queryKey: ['skill-plan', id, action, to, checkout],
    queryFn: ({ signal }) =>
      api<SkillPlanResponse>(
        `${skillPath(id)}/plan?action=${action}&to=${encodeURIComponent(to)}&checkout=${checkout}`,
        { signal },
      ),
    staleTime: 0,
    gcTime: 0,
  });

export const skillTrashQuery = queryOptions({
  queryKey: ['skill-trash'],
  queryFn: ({ signal }) => api<SkillTrashResponse>('/api/skills/trash', { signal }),
  staleTime: FRESH_MS,
  refetchOnWindowFocus: true,
});

const wrongToken = (error: unknown) =>
  error instanceof ApiError && error.status === 403 && /terminal token/.test(error.message);

/** A change, with the terminal token; a token the server no longer takes is asked for again once. */
async function change<T>(path: string, method: 'POST' | 'DELETE', body?: unknown): Promise<T> {
  const call = async (fresh: boolean) =>
    api<T>(path, {
      method,
      headers: { 'X-Vitrine-Token': await terminalToken(fresh) },
      body: body === undefined ? undefined : jsonBody(body),
    });
  try {
    return await call(false);
  } catch (error) {
    if (wrongToken(error)) return call(true);
    throw error;
  }
}

export const switchSkill = (id: string, request: SkillSwitchRequest) =>
  change<SkillSwitchResponse>(`${skillPath(id)}/switch`, 'POST', request);

export const moveSkill = (id: string, action: 'copy' | 'move', request: SkillMoveRequest) =>
  change<SkillMoveResponse>(`${skillPath(id)}/${action}`, 'POST', request);

export const deleteSkill = (id: string) => change<SkillDeleteResponse>(skillPath(id), 'DELETE');

export const restoreSkill = (entry: string) =>
  change<SkillRestoreResponse>(`/api/skills/trash/${encodeURIComponent(entry)}/restore`, 'POST');

export const emptySkillEntry = (entry: string) =>
  change<{ ok: true }>(`/api/skills/trash/${encodeURIComponent(entry)}`, 'DELETE');

/**
 * After a change: the list first, then `then` (open where the skill went), then every skill's
 * page, the searches and the trash are read again, except the pages of skills that are `gone`
 * (moved or deleted): asked again before the page leaves them, they would answer 404.
 */
export async function refreshSkills(
  client: QueryClient,
  then?: () => void,
  gone: readonly string[] = [],
): Promise<void> {
  await client.refetchQueries({ queryKey: ['skills'], exact: true });
  then?.();
  const keys = new Set(['skill', 'skill-search', 'skill-trash', 'skill-file']);
  await client.invalidateQueries({
    predicate: ({ queryKey: [key, id] }) =>
      typeof key === 'string' && keys.has(key) && !(typeof id === 'string' && gone.includes(id)),
  });
}

// ------------------------------------------------------------------ plugins

const pluginPath = (id: string) => `/api/skills/plugins/${encodeURIComponent(id)}`;

export const pluginsQuery = queryOptions({
  queryKey: ['plugins'],
  queryFn: ({ signal }) => api<PluginsResponse>('/api/skills/plugins', { signal }),
  staleTime: FRESH_MS,
  refetchOnWindowFocus: true,
});

export const pluginQuery = (id: string) =>
  queryOptions({
    queryKey: ['plugin', id],
    queryFn: ({ signal }) => api<PluginResponse>(pluginPath(id), { signal }),
    staleTime: FRESH_MS,
    refetchOnWindowFocus: true,
  });

export const installPlugin = (id: string, request: PluginInstallRequest) =>
  change<PluginActionResponse>(`${pluginPath(id)}/install`, 'POST', request);

export const updatePlugin = (id: string, choice: PluginInstallChoice) =>
  change<PluginActionResponse>(`${pluginPath(id)}/update`, 'POST', choice);

export const uninstallPlugin = (id: string, choice: PluginInstallChoice) =>
  change<PluginActionResponse>(`${pluginPath(id)}/uninstall`, 'POST', choice);

export const refreshMarketplace = (name: string) =>
  change<PluginActionResponse>(
    `/api/skills/marketplaces/${encodeURIComponent(name)}/refresh`,
    'POST',
  );

/** After a plugin change: the plugins, then every plugin's page and the skills, read again. */
export async function refreshPlugins(client: QueryClient): Promise<void> {
  await client.refetchQueries({ queryKey: ['plugins'], exact: true });
  await client.invalidateQueries({
    predicate: ({ queryKey: [key] }) =>
      key === 'plugin' || key === 'skills' || key === 'skill' || key === 'skill-search',
  });
}
