import { useSyncExternalStore } from 'react';

// Whether the helper's panel is open: ⌘J (Ctrl+J off a Mac), the sidebar's Ask the helper and the
// palette open it. The panel loads the first time it is wanted.
let open = false;
let loaded = false;
/** What had the focus before the panel opened: it gets it back when the panel closes. */
let opener: Element | null = null;
const listeners = new Set<() => void>();

export const loadHelperPanel = () => import('./helper-panel');

export function setHelperOpen(next: boolean | ((open: boolean) => boolean)): void {
  const value = typeof next === 'function' ? next(open) : next;
  if (value === open && (loaded || !value)) return;
  if (value && !open) opener = document.activeElement;
  open = value;
  if (value) loaded = true;
  for (const listener of listeners) listener();
}

/** The element to give the focus back to when the panel closes. */
export const helperOpener = (): Element | null => opener;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useHelperOpen(): { open: boolean; loaded: boolean } {
  const isOpen = useSyncExternalStore(subscribe, () => open);
  const isLoaded = useSyncExternalStore(subscribe, () => loaded);
  return { open: isOpen, loaded: isLoaded };
}

/** Whether the helper's key is ⌘J (a Mac) or Ctrl+J. */
export const helperOnMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);
