// Whether this browser shows notifications for the sessions in Vitrine's terminals: a choice of
// this browser (the permission is too), off until the owner turns it on in the settings.
import { useSyncExternalStore } from 'react';
import { readStored, writeStored } from '@/hooks/use-stored';

const KEY = 'vitrine.browserNotifications';
let on = readStored(KEY) === 'on';
const listeners = new Set<() => void>();

export function setBrowserNotifications(next: boolean): void {
  on = next;
  writeStored(KEY, next ? 'on' : 'off');
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useBrowserNotifications(): boolean {
  return useSyncExternalStore(subscribe, () => on);
}

/** Whether this browser would show one now: turned on here, and allowed by the browser. */
export const notificationsShown = (): boolean =>
  on && typeof Notification !== 'undefined' && Notification.permission === 'granted';
