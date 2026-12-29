// "Change answer" chosen in a menu: the form belongs to the place that shows the answer (To do's
// detail, the list on a session's page), which may draw it only after the menu has gone. The
// question's id is kept here until that place opens the form and takes it. In memory only.
import { useSyncExternalStore } from 'react';

let wanted: string | null = null;
const listeners = new Set<() => void>();

function set(id: string | null): void {
  wanted = id;
  for (const listener of listeners) listener();
}

/** Asks for the form of this question's answer, wherever it shows next. */
export const wantChange = (id: string): void => set(id);

/** The form is open. */
export const changeTaken = (): void => set(null);

/** The question whose form is asked for; null when none is. */
export const useWantedChange = (): string | null =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => wanted,
  );
