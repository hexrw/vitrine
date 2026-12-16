// Ticket sources and Jira connections: where a project's Ticket field searches (the project page),
// and the Jira sites Vitrine reads (Settings). The connections sit behind the terminal bridge's
// checks, since they take an API token; the token is sent once and never read back.
import type {
  JiraConnectionsResponse,
  JiraConnectRequest,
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

const JIRA = '/api/connections/jira';

export const jiraConnectionsQuery = queryOptions({
  queryKey: ['connections', 'jira'],
  queryFn: ({ signal }) => bridgeApi<JiraConnectionsResponse>(JIRA, { signal }),
});

/** Asks the site who the login is; an empty token tests the one kept for the site. */
export const testJira = (login: JiraConnectRequest) =>
  bridgeApi<JiraTestResponse>(`${JIRA}/test`, { method: 'POST', body: jsonBody(login) });

export const saveJira = (login: JiraConnectRequest) =>
  bridgeApi<JiraConnectResponse>(JIRA, { method: 'PUT', body: jsonBody(login) });

export const removeJira = (host: string) =>
  bridgeApi<{ ok: true }>(`${JIRA}/${encodeURIComponent(host)}`, { method: 'DELETE' });
