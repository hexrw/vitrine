import type { ReminderEntry } from '@shared/types';
import { useSyncExternalStore } from 'react';

// Whether the Remind me dialog is open, and for what: a new reminder (from To do, the agenda or the
// palette), one linked to a session (its row's or its page's menu), or an Edit. The dialog loads the first time.
export interface RemindTarget {
  hostedId?: string | null;
  /** The session a page shows, when no hosted session is named (its page's menu). */
  sessionId?: string | null;
  sessionTitle?: string | null;
  kind?: 'reminder' | 'event';
  edit?: ReminderEntry | null;
  /** A new one's date and time, filled in (a click on the calendar's day or slot). */
  at?: number | null;
  allDay?: boolean;
}

let state: { open: boolean; target: RemindTarget } = { open: false, target: {} };
let loaded = false;
const listeners = new Set<() => void>();

export const loadRemindDialog = () => import('./remind-dialog');

function emit() {
  for (const listener of listeners) listener();
}

export function openRemind(target: RemindTarget = {}): void {
  state = { open: true, target };
  loaded = true;
  emit();
}

export function closeRemind(): void {
  if (!state.open) return;
  state = { ...state, open: false };
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRemind(): { open: boolean; target: RemindTarget; loaded: boolean } {
  const current = useSyncExternalStore(subscribe, () => state);
  const isLoaded = useSyncExternalStore(subscribe, () => loaded);
  return { ...current, loaded: isLoaded };
}
