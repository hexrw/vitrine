// Where a page's one h1 stands. It is the page's name in the bar (page-frame.tsx): a page's
// `PageTitle` draws into it, wherever the page renders it. A page that is only a message ("This
// session no longer exists") has the message for its heading, and the bar's name is then plain text.
import { createContext, useContext, useLayoutEffect } from 'react';

export interface TitlePlace {
  /** The bar's heading, once drawn. */
  bar: HTMLElement | null;
  /** Takes the h1: its words go in the bar, or the page's own heading is it. Returns its release. */
  take: (where: 'bar' | 'page') => () => void;
}

/** Null where no bar names the page: outside a page frame, and on a session's page. */
export const TitleSlot = createContext<TitlePlace | null>(null);

/** Called by a heading that is the page's own h1. */
export function useOwnHeading(own = true): void {
  const take = useContext(TitleSlot)?.take;
  useLayoutEffect(() => (own ? take?.('page') : undefined), [own, take]);
}
