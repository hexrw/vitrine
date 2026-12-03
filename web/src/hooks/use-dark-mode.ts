import { useSyncExternalStore } from 'react';

function subscribe(listener: () => void) {
  // The theme is a class on <html> (see use-theme.ts); follow it as it changes.
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

/** Whether the page shows its dark theme, kept current. */
export function useDarkMode(): boolean {
  return useSyncExternalStore(subscribe, () => document.documentElement.classList.contains('dark'));
}
