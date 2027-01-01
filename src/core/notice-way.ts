// By which way a system notification is shown (docs/notifications.md): one event, one notification,
// on one way. The one place that says so; src/server/notices.ts gathers the facts and sends it.

/**
 * `itself`: a desktop app from before the server made the notifications says this one on its own.
 * `elsewhere`: a linked computer tells it, where the person is.
 */
export type NoticeWay = 'app' | 'itself' | 'page' | 'fallback' | 'elsewhere' | 'none';

export interface WayFacts {
  /** System notifications are on, and this kind is. */
  on: boolean;
  /** A linked computer says that it tells the person what waits here. */
  elsewhere: boolean;
  /** The desktop app that notifies now: `rich` shows what the server makes. Null for none. */
  app: 'rich' | 'older' | null;
  /** An older app works this one out by itself. */
  itself: boolean;
  /** Open pages that may show it. None once those asked have let it pass. */
  pages: number;
  /** Somebody typed in the session's terminal a moment ago, and so looks at it. */
  typing: boolean;
}

/** The desktop app while it notifies, else a page whose browser may, else the server's own. */
export function wayOf({ on, elsewhere, app, itself, pages, typing }: WayFacts): NoticeWay {
  if (!on) return 'none';
  if (elsewhere) return 'elsewhere';
  if (app === 'rich') return 'app';
  if (app === 'older' && itself) return 'itself';
  // The app knows by its own window what the person looks at; the others have this alone.
  if (typing) return 'none';
  return pages > 0 ? 'page' : 'fallback';
}
