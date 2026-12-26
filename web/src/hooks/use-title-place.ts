// Whether the page's own title is in view, for the header's bar (lib/header.ts, nameInBar).
import { createContext, useEffect, useState } from 'react';
import { TITLE_WHOLE, type TitlePlace, titlePlace } from '@/lib/header';

/** Where a page's title says it is there (components/page-frame.tsx); null outside a page frame. */
export const TitleSlot = createContext<((title: HTMLElement | null) => void) | null>(null);

/** The bar's height with its gap above: a title under it counts as out of view. */
const BAR = 52;

/** The ref the page's title takes, and where that title is. */
export function useTitlePlace(): [TitlePlace, (title: HTMLElement | null) => void] {
  const [title, setTitle] = useState<HTMLElement | null>(null);
  const [place, setPlace] = useState<TitlePlace>('in-view');
  useEffect(() => {
    // A new page starts at its top, its title in view, until the observer says otherwise.
    setPlace('in-view');
    if (!title) return;
    const watch = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1);
        if (last) setPlace(titlePlace({ any: last.isIntersecting, ratio: last.intersectionRatio }));
      },
      { rootMargin: `-${BAR}px 0px 0px 0px`, threshold: [0, TITLE_WHOLE] },
    );
    watch.observe(title);
    return () => watch.disconnect();
  }, [title]);
  return [title ? place : 'none', setTitle];
}
