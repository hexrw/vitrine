// A system notification as a browser shows it (docs/notifications.md): what the server described,
// in the browser's own terms, and which open page shows it. A browser has no second line, no group
// and, without a service worker, no buttons. Plain data; features/terminal/notifier.tsx shows it.
import type { SystemNotice } from '@shared/types';

/** Vitrine's own picture, for one that is about no session; and the small one some systems add. */
const OWN = '/icon-192.png';

export interface BrowserNotice {
  title: string;
  options: {
    body: string;
    icon: string;
    badge: string;
    /** A newer one with the same tag takes the older one's place. */
    tag: string;
    /** And calls for attention again as it does. */
    renotify: boolean;
    silent: boolean;
    data: { to: string };
  };
}

export const browserNotice = (n: SystemNotice): BrowserNotice => ({
  title: n.title,
  options: {
    body: [n.subtitle, n.body].filter(Boolean).join('\n'),
    icon: n.picture ?? OWN,
    badge: OWN,
    tag: `vitrine-${n.replaces}`,
    renotify: n.urgent,
    silent: !n.sound,
    data: { to: n.to },
  },
});

/** Whether the page at this path is the one it leads to: who looks at it needs no notification. */
export const isInFront = (n: Pick<SystemNotice, 'to' | 'group'>, path: string): boolean =>
  path === n.to || (n.group.startsWith('session:') && path === `/s/${n.group.slice(8)}`);

/** How long a page that is not in front leaves it to the one that is. */
export const CLAIM_AFTER_MS = 250;
export const claimAfter = (inFront: boolean): number => (inFront ? 0 : CLAIM_AFTER_MS);

/** The one the stream's `notice` event offers; null for anything else. */
export function offeredId(data: string): string | null {
  try {
    const { id } = (JSON.parse(data) ?? {}) as { id?: unknown };
    return typeof id === 'string' && id !== '' ? id : null;
  } catch {
    return null;
  }
}
