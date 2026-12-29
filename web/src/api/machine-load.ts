// This machine's load (GET /api/machine/load): the level for the rail's mark and the New session
// dialog, asked again when the server says it changed and, while it is not fine, every 15 seconds
// with the server's readings; and with the last hour and the busiest processes, while they show.
import type { MachineLoadResponse } from '@shared/types';
import { queryOptions } from '@tanstack/react-query';
import { api } from './client';

const EVERY_MS = 15_000;

export const machineLoadQuery = queryOptions({
  queryKey: ['machine-load'],
  queryFn: ({ signal }) => api<MachineLoadResponse>('/api/machine/load', { signal }),
  refetchInterval: ({ state }) => {
    const level = state.data?.load.level;
    return level === 'strained' || level === 'critical' ? EVERY_MS : false;
  },
});

export const machineLoadDetailQuery = queryOptions({
  queryKey: ['machine-load', 'detail'],
  queryFn: ({ signal }) => api<MachineLoadResponse>('/api/machine/load?detail=1', { signal }),
  refetchInterval: EVERY_MS,
});
