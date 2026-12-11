import { useSyncExternalStore } from 'react';

/** Whether this tab is on screen, as it changes (a background tab is not). */
export function useTabVisible(): boolean {
  return useSyncExternalStore(
    (change) => {
      document.addEventListener('visibilitychange', change);
      return () => document.removeEventListener('visibilitychange', change);
    },
    () => document.visibilityState === 'visible',
  );
}
