import { useEffect, useSyncExternalStore } from 'react';
import { documentTitle } from '@/lib/app';

// The page's own title; the shell adds how many sessions wait on the owner: the board's count,
// or the page's own when it counts them its own way (the Terminals page).
let page: string | null = null;
let pageWaiting: number | null = null;
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Names the page in the window's title while it is shown. */
export function useDocumentTitle(title: string | null): void {
  useEffect(() => {
    page = title;
    changed();
  }, [title]);
}

/** While the page is shown, the window's title counts what waits on the owner as it says. */
export function usePageWaiting(waiting: number | null): void {
  useEffect(() => {
    pageWaiting = waiting;
    changed();
    return () => {
      pageWaiting = null;
      changed();
    };
  }, [waiting]);
}

/**
 * Keeps the window's title current: "(2) PRJ-1424 Pricing – Vitrine". Returns the count it
 * shows (the page's own, else `waiting`), for the icon's badge.
 */
export function useWindowTitle(waiting: number): number {
  const current = useSyncExternalStore(subscribe, () => page);
  const own = useSyncExternalStore(subscribe, () => pageWaiting);
  const shown = own ?? waiting;
  useEffect(() => {
    document.title = documentTitle(current, shown);
  }, [current, shown]);
  return shown;
}
