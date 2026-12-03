import { useSyncExternalStore } from 'react';

// Whether the ? overlay is open: opened by the ? key, the header's button and the palette.
let open = false;
const listeners = new Set<() => void>();

export function setShortcutsOpen(next: boolean): void {
  if (next === open) return;
  open = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useShortcutsOpen(): boolean {
  return useSyncExternalStore(subscribe, () => open);
}
