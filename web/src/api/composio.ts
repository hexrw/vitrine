// Composio's apps (docs/composio.md, "Apps"; src/shared/types.ts, Composio apps): the list, the
// catalogue's search, Connect, the poll, Reconnect, Remove, Scope and Mode. On the terminal
// bridge with the Connections routes, behind the same checks.
import type {
  ComposioAppRemoveResponse,
  ComposioAppResponse,
  ComposioAppsResponse,
  ComposioConnectRequest,
  ComposioConnectResponse,
  ComposioModeRequest,
  ComposioScopeRequest,
  ComposioToolkitsResponse,
} from '@shared/types';
import { queryOptions } from '@tanstack/react-query';
import { jsonBody } from './client';
import { bridgeApi } from './hosted';

const BASE = '/api/connections/composio';
const appPath = (id: string) => `${BASE}/apps/${encodeURIComponent(id)}`;

export const composioAppsQuery = queryOptions({
  queryKey: ['connections', 'composio', 'apps'],
  queryFn: ({ signal }) => bridgeApi<ComposioAppsResponse>(`${BASE}/apps`, { signal }),
});

export const composioToolkitsQuery = (words: string) =>
  queryOptions({
    queryKey: ['connections', 'composio', 'toolkits', words],
    queryFn: ({ signal }) =>
      bridgeApi<ComposioToolkitsResponse>(`${BASE}/toolkits?q=${encodeURIComponent(words)}`, {
        signal,
      }),
    staleTime: 60_000,
  });

/** One app, asked of Composio: the page polls it while a sign-in is pending. */
export const composioAppQuery = (id: string) =>
  queryOptions({
    queryKey: ['connections', 'composio', 'app', id],
    queryFn: ({ signal }) => bridgeApi<ComposioAppResponse>(appPath(id), { signal }),
  });

export const connectComposioApp = (request: ComposioConnectRequest) =>
  bridgeApi<ComposioConnectResponse>(`${BASE}/apps`, {
    method: 'POST',
    body: jsonBody(request),
  });

export const reconnectComposioApp = (id: string) =>
  bridgeApi<ComposioConnectResponse>(`${appPath(id)}/reconnect`, { method: 'POST' });

export const removeComposioApp = (id: string) =>
  bridgeApi<ComposioAppRemoveResponse>(appPath(id), { method: 'DELETE' });

export const setComposioScope = (id: string, request: ComposioScopeRequest) =>
  bridgeApi<ComposioAppResponse>(`${appPath(id)}/scope`, {
    method: 'PUT',
    body: jsonBody(request),
  });

export const setComposioMode = (id: string, request: ComposioModeRequest) =>
  bridgeApi<ComposioAppResponse>(`${appPath(id)}/mode`, {
    method: 'PUT',
    body: jsonBody(request),
  });
