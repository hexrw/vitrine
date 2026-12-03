import { useEffect, useSyncExternalStore } from 'react';
import { documentTitle } from '@/lib/app';

// The page's own title; the shell adds how many sessions wait on the owner.
let page: string | null = null;
const listeners = new Set<() => void>();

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
    for (const listener of listeners) listener();
  }, [title]);
}

/** Keeps the window's title current: "(2) PRJ-1424 Pricing – Vitrine". */
export function useWindowTitle(waiting: number): void {
  const current = useSyncExternalStore(subscribe, () => page);
  useEffect(() => {
    document.title = documentTitle(current, waiting);
  }, [current, waiting]);
}
