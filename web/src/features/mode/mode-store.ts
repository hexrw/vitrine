import { useSyncExternalStore } from 'react';
import { readStored, writeStored } from '@/hooks/use-stored';
import { type Device, isPhone } from '@/lib/device';
import { type ModeContext, OWN_MODE_KEY, type OwnMode, parseOwnMode } from '@/lib/modes';
import { isPairedDevice } from '../remote/caller';

// This browser's own mode (lib/modes.ts), kept in it and shared by every switch; and the mode the
// root last worked out, for the key listener, which is no component (features/shortcuts/registry.ts).
let own: OwnMode = parseOwnMode(readStored(OWN_MODE_KEY));
const listeners = new Set<() => void>();

const tell = () => {
  for (const listener of listeners) listener();
};

export function setOwnMode(next: OwnMode): void {
  if (next === own) return;
  own = next;
  if (next) writeStored(OWN_MODE_KEY, next);
  else {
    try {
      localStorage.removeItem(OWN_MODE_KEY);
    } catch {
      // The choice still holds for this page.
    }
  }
  tell();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab of this browser changed it.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== OWN_MODE_KEY) return;
    own = parseOwnMode(event.newValue);
    listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useOwnMode(): OwnMode {
  return useSyncExternalStore(subscribe, () => own);
}

// Whether this device is a phone (lib/device.ts), read from the browser and again when its pointer
// changes (a tablet's keyboard and trackpad attached or taken off).
const PHONE_QUERY = '(pointer: coarse) and (hover: none)';

function readDevice(): Device {
  const media = (query: string) => window.matchMedia?.(query).matches ?? false;
  const hints = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  return {
    coarse: media('(pointer: coarse)'),
    hover: media('(hover: hover)'),
    mobile: hints?.mobile ?? null,
    userAgent: navigator.userAgent,
  };
}

let phone = isPhone(readDevice());

function subscribePhone(listener: () => void) {
  const query = window.matchMedia?.(PHONE_QUERY);
  if (!query) return () => {};
  const onChange = () => {
    phone = isPhone(readDevice());
    listener();
  };
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/**
 * Whether this device always has the simple mode, for code outside components (the start page's
 * redirect): a phone, or a device paired through remote access. The mode only: the layout is the
 * screen's (lib/phone.ts), so a paired laptop has the desk's. Advanced mode's pages hold acts that
 * only the Mac may do (src/server/mac-only.ts) and do not leave them out on a device.
 */
export const onPhone = (): boolean => phone || isPairedDevice();

export function useOnPhone(): boolean {
  return useSyncExternalStore(subscribePhone, onPhone);
}

// Advanced until the root has worked it out: no key is refused before the first paint.
let current: ModeContext = { mode: 'advanced', vault: false };

/** The mode on screen, for code outside components. */
export const currentMode = (): ModeContext => current;

/** Called by the root on every render with the mode it worked out. */
export function publishMode(ctx: ModeContext): void {
  current = ctx;
}
