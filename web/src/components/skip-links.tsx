// The first stops of every page, shown only while they have the focus (docs/web.md, "Where an
// action lives"): Skip to content (the page past the sidebar) and, on a page with a list (the
// Sessions list, the board's cards, the Inbox, To do, Skills), Skip to the list, which lands on its
// current row. A page says it has a list with useSkipTarget on the box marked data-page-list.
import { type ReactNode, useEffect, useSyncExternalStore } from 'react';
import { SKIP } from '@/lib/glossary';

let lists = 0;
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

/** The page shows a list (a box with data-page-list) while this component shows. */
export function useSkipTarget(): void {
  useEffect(() => {
    lists += 1;
    changed();
    return () => {
      lists -= 1;
      changed();
    };
  }, []);
}

/** Says the page shows a list while it is drawn (beside the list, inside its branch). */
export function SkipTarget(): null {
  useSkipTarget();
  return null;
}

/** The list's current row (the open session's, the one marked current), else its first. */
function focusList(): void {
  const box = document.querySelector<HTMLElement>('[data-page-list]');
  if (!box) return;
  const current = box.dataset.pageList
    ? box.querySelector<HTMLElement>(box.dataset.pageList)
    : null;
  const first = box.querySelector<HTMLElement>(
    '[data-row-focus], [data-session-link], a[href], button:not([disabled])',
  );
  (current ?? first)?.focus();
}

const LINK =
  'sr-only z-50 rounded-md border bg-background px-3 py-1.5 text-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2';

export function SkipLinks(): ReactNode {
  const list = useSyncExternalStore(subscribe, () => lists > 0);
  return (
    <>
      <a href="#main" data-skip="content" className={LINK}>
        {SKIP.content}
      </a>
      {list && (
        // A jump inside the page to its list's current row, not an address: a button.
        <button type="button" data-skip="list" className={LINK} onClick={focusList}>
          {SKIP.list}
        </button>
      )}
    </>
  );
}
