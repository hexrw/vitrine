// How this tab came to show Vitrine, read once as the app starts and forgotten at the first move
// inside it: the session a link or a command from outside opened it on stays asleep until the owner
// asks for it (lib/arrival.ts). Loads with the router, so it holds nothing else.
import { openedFromOutside } from '@/lib/arrival';

/** Marks a tab that has shown Vitrine; the browser keeps it for the tab, over reloads. */
const TAB_KEY = 'vitrine.tab';

let outside: string | null = null;

/** Called once, as the app starts. */
export function noteArrival(): void {
  let shownBefore = false;
  try {
    shownBefore = window.sessionStorage.getItem(TAB_KEY) !== null;
    window.sessionStorage.setItem(TAB_KEY, '1');
  } catch {
    // no storage here: a load is told by its link and how the browser came to it
  }
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  outside = openedFromOutside({
    path: window.location.pathname,
    origin: window.location.origin,
    referrer: document.referrer,
    navigation: entry?.type ?? 'navigate',
    shownBefore,
  });
}

/** The owner moved to another page or session in the app: what comes next is their own opening. */
export function movedInside(): void {
  outside = null;
}

/** Whether this session is the one the tab was opened on from outside. */
export const cameFromOutside = (id: string | null): boolean => id !== null && id === outside;
