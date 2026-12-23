// Reminders and events: the agenda's query and the owner's writes (src/server/reminder-routes.ts).
import type {
  ReminderCreate,
  ReminderEdit,
  ReminderSaved,
  ReminderSnooze,
  RemindersResponse,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export const remindersQuery = queryOptions({
  queryKey: ['reminders'],
  queryFn: ({ signal }) => api<RemindersResponse>('/api/reminders', { signal }),
});

/** What a change touches: the agenda and To do. */
function useRefresh() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      ['reminders', 'todo'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    );
}

const path = (id: string, action = '') =>
  `/api/reminders/${encodeURIComponent(id)}${action ? `/${action}` : ''}`;

export function useCreateReminder() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: ReminderCreate) =>
      api<ReminderSaved>('/api/reminders', {
        method: 'POST',
        // The page's own zone: a paired device's reader may be in another than the Mac.
        body: jsonBody({ tz: zone(), ...body } satisfies ReminderCreate),
      }),
    onSuccess: refresh,
  });
}

export function useEditReminder() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, edit }: { id: string; edit: ReminderEdit }) =>
      api<ReminderSaved>(path(id), { method: 'PATCH', body: jsonBody(edit) }),
    onSuccess: refresh,
  });
}

/** Done, Snooze and Cancel on one occurrence (or a reminder's current one). */
export function useReminderAction() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({
      id,
      action,
      snooze,
    }: {
      id: string;
      action: 'done' | 'snooze' | 'cancel';
      snooze?: ReminderSnooze;
    }) =>
      api<ReminderSaved>(path(id, action), {
        method: 'POST',
        body: jsonBody(snooze ?? {}),
      }),
    onSuccess: refresh,
  });
}
