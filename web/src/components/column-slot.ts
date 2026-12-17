// Where the Sessions list draws in the app's one column, and who draws it. The column
// (components/app-sidebar.tsx) gives its box; the Sessions page draws its list there, and on every
// other page the shell's host (features/terminal/sessions-host.tsx) draws the same list. Light:
// the board's first load carries it.
import { useSyncExternalStore } from 'react';

let slot: HTMLElement | null = null;
let pages = 0;
const listeners = new Set<() => void>();

const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The column's box for the list (null: none drawn, such as a phone's drawer while closed). */
export function setColumnSlot(element: HTMLElement | null): void {
  if (slot === element) return;
  slot = element;
  changed();
}

export function useColumnSlot(): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => slot);
}

/** The Sessions page draws the list while it shows; the host steps aside meanwhile. */
export function claimList(): () => void {
  pages += 1;
  changed();
  return () => {
    pages -= 1;
    changed();
  };
}

export function useListClaimed(): boolean {
  return useSyncExternalStore(subscribe, () => pages > 0);
}
