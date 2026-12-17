// Ticket sources and Jira connections: where a project's Ticket field searches (the project page),
// and the Jira sites Vitrine reads (Settings). The connections sit behind the terminal bridge's
// checks, since they take an API token; the token is sent once and never read back.
import type {
  ConnectionMoveResponse,
  ConnectionProvider,
  ConnectionRemoveResponse,
  ConnectionsResponse,
  ConnectRequest,
  ConnectResponse,
  JiraConnectResponse,
  JiraTestResponse,
  ProjectTicketSourcesResponse,
  TicketSourceSettings,
} from '@shared/types';
import { queryOptions } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { bridgeApi } from './hosted';

const sourcesPath = (project: string) =>
  `/api/projects/${encodeURIComponent(project)}/ticket-sources`;

export const ticketSourcesQuery = (project: string) =>
  queryOptions({
    queryKey: ['ticket-sources', project],
    queryFn: ({ signal }) => api<ProjectTicketSourcesResponse>(sourcesPath(project), { signal }),
  });

export const saveTicketSources = (project: string, settings: TicketSourceSettings) =>
  api<ProjectTicketSourcesResponse>(sourcesPath(project), {
    method: 'PUT',
    body: jsonBody(settings),
  });

const ALL = '/api/connections';

/** Every GitHub, GitLab and Jira login Vitrine reads, wherever it comes from. */
export const connectionsQuery = queryOptions({
  queryKey: ['connections', 'all'],
  queryFn: ({ signal }) => bridgeApi<ConnectionsResponse>(ALL, { signal }),
});

/** Asks the provider who the login is; an empty token tests the one read for that host. */
export const testConnection = (provider: ConnectionProvider, login: ConnectRequest) =>
  bridgeApi<JiraTestResponse>(`${ALL}/${provider}/test`, {
    method: 'POST',
    body: jsonBody(login),
  });

/** Tested first; nothing kept when it fails. An empty token keeps the one added here (Edit). */
export const saveConnection = (provider: ConnectionProvider, login: ConnectRequest) =>
  bridgeApi<JiraConnectResponse | ConnectResponse>(`${ALL}/${provider}`, {
    method: 'PUT',
    body: jsonBody(login),
  });

export const removeConnection = (provider: ConnectionProvider, host: string) =>
  bridgeApi<ConnectionRemoveResponse>(`${ALL}/${provider}/${encodeURIComponent(host)}`, {
    method: 'DELETE',
  });

/** Move into Vitrine: copied once it passes a test; the answer names what to delete. */
export const moveConnection = (provider: ConnectionProvider, host: string) =>
  bridgeApi<ConnectionMoveResponse>(`${ALL}/${provider}/${encodeURIComponent(host)}/move`, {
    method: 'POST',
  });
