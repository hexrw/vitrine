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
  /** This tab has shown Vitrine before: a reload, an address typed over it, a tab put back. */
  shownBefore: boolean;
}

const SESSION_PATH = /^\/sessions\/([^/]+)\/?$/;

/** The session a tab was opened on from outside, by its id in the address; null for any other load. */
export function openedFromOutside({ path, origin, referrer, shownBefore }: Arrival): string | null {
  const id = SESSION_PATH.exec(path)?.[1];
  // A link of Vitrine's own opened in a new tab names the page it was on.
  if (!id || shownBefore || referrer === origin || referrer.startsWith(`${origin}/`)) return null;
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}
