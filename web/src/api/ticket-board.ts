// A project's tickets by status (docs/tickets-board.md): what was last read, which asks no tracker,
// and a reading now. Both answer the whole board.
import type { TicketBoardResponse } from '@shared/types';
import { queryOptions } from '@tanstack/react-query';
import { api, jsonBody } from './client';

const boardPath = (project: string) => `/api/projects/${encodeURIComponent(project)}/tickets`;

export const ticketBoardQuery = (project: string) =>
  queryOptions({
    queryKey: ['ticket-board', project],
    queryFn: ({ signal }) => api<TicketBoardResponse>(boardPath(project), { signal }),
  });

/** Asks the project's trackers; `now` for the owner's Refresh, which waits for no interval. */
export const readTicketBoard = (project: string, now: boolean) =>
  api<TicketBoardResponse>(`${boardPath(project)}/read`, {
    method: 'POST',
    body: jsonBody(now ? { now } : {}),
  });
