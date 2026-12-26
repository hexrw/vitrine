// Whether a tab was opened on a session's address from outside Vitrine: by a link in another app or
// by a command (`open http://localhost:4747/sessions/<id>`), which a session can run too. Such a
// session is shown asleep and not woken (docs/sessions.md, "A: waking on open"). Plain data; what
// the browser says comes from features/terminal/arrival.ts.

export interface Arrival {
  /** The path the document was loaded on. */
  path: string;
  /** This page's own origin, and the address of the page whose link led here; empty for none. */
  origin: string;
  referrer: string;
  /**
   * How the browser came to the document (PerformanceNavigationTiming.type): `navigate` for a new
   * address, `reload` or `back_forward` (a tab put back too) for one the tab had already.
   */
  navigation: string;
  /**
   * This tab has shown Vitrine before: an address typed over it. The way in for an app's own shell
   * too: one that loads the board's root first opens a session from inside.
   */
  shownBefore: boolean;
}

/** A session's address, the old one (`/terminals/<id>`) too; the router takes any case. */
const SESSION_PATH = /^\/(?:sessions|terminals)\/([^/]+)\/?$/i;

/**
 * The session a tab was opened on from outside, by its id in the address; null for any other load.
 * Only a new address with no link of Vitrine's behind it, in a tab new to Vitrine, is outside.
 */
export function openedFromOutside({
  path,
  origin,
  referrer,
  navigation,
  shownBefore,
}: Arrival): string | null {
  const id = SESSION_PATH.exec(path)?.[1];
  if (!id || navigation !== 'navigate' || shownBefore) return null;
  // A link of Vitrine's own opened in a new tab names the page it was on.
  if (referrer === origin || referrer.startsWith(`${origin}/`)) return null;
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}
