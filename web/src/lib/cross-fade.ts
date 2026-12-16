// When a move from one address to another cross-fades (a view transition, router.tsx). Plain data.

/** A page is an address's first part: `/sessions/abc` is `sessions`, `/` is ``. */
const pageOf = (path: string): string => path.split('/')[1] ?? '';

/**
 * Only from one page to another. Within one page (another session on the Sessions page, another
 * skill, a search changed) the page stays and draws the change itself: a view transition would
 * show a still picture of the screen being left while the new one is drawn beneath it, such as the
 * prompt box of the session left behind with its draft, under the new session's address.
 */
export function crossFades(from: string | null, to: string): boolean {
  return from === null || pageOf(from) !== pageOf(to);
}
