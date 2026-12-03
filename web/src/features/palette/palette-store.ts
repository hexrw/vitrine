import { useSyncExternalStore } from 'react';

// Whether the command palette is open: ⌘K, the sidebar's search field and the shortcuts overlay open it.
let open = false;
let loaded = false;
const listeners = new Set<() => void>();

export const loadPalette = () => import('./command-palette');

export function setPaletteOpen(next: boolean | ((open: boolean) => boolean)): void {
  const value = typeof next === 'function' ? next(open) : next;
  if (value === open && (loaded || !value)) return;
  open = value;
  if (value) loaded = true;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePalette(): { open: boolean; loaded: boolean } {
  const isOpen = useSyncExternalStore(subscribe, () => open);
  const isLoaded = useSyncExternalStore(subscribe, () => loaded);
  return { open: isOpen, loaded: isLoaded };
}
