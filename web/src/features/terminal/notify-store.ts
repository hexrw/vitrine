// Whether this page shows notifications for the sessions: a choice of this browser (the permission is
// too), or of the iPhone app around the page, which asks the phone (lib/phone-shell.ts). Off until
// the owner turns it on in the settings.
import { useSyncExternalStore } from 'react';
import { isPairedDevice } from '@/features/remote/caller';
import { readStored, writeStored } from '@/hooks/use-stored';
import { type ShellPermission, shellNotifies, type WayHere, wayHere } from '@/lib/phone-shell';

const KEY = 'vitrine.browserNotifications';
let on = readStored(KEY) === 'on';
/** How the phone stands to the app's: null until it says, undefined with no such app around. */
let shell: ShellPermission | null | undefined = shellNotifies(globalThis) ? null : undefined;
const listeners = new Set<() => void>();

function tellAll(): void {
  for (const listener of listeners) listener();
}

export function setBrowserNotifications(next: boolean): void {
  on = next;
  writeStored(KEY, next ? 'on' : 'off');
  tellAll();
}

export function setShellPermission(next: ShellPermission): void {
  shell = next;
  tellAll();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const here = (): WayHere =>
  wayHere({
    on,
    shell,
    device: isPairedDevice(),
    browser: typeof Notification === 'undefined' ? null : Notification.permission,
  });

export const useShellPermission = (): ShellPermission | null | undefined =>
  useSyncExternalStore(subscribe, () => shell);

/** By which way this page shows one now: turned on here, and allowed. */
export const useWayHere = (): WayHere => useSyncExternalStore(subscribe, here);

/** Whether this page would show one now. */
export const notificationsShown = (): boolean => here() !== null;
