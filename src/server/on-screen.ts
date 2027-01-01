// Whether a page shows a session now, by the pages' own signs (docs/scheduling.md, "Sleeping for a
// wake-up"; docs/inbox.md, "Told again"): one has its chat open, or the person looked at it in the
// last two minutes, on its page or in the Sessions list, on any device. A session in a terminal also
// has its viewers, which the session daemon counts; one through the Agent SDK has these signs alone.
import type { Db } from '../core/db.ts';
import { lookedAt } from '../core/inbox.ts';

/** A session whose page was read this recently is on the screen. */
export const ON_SCREEN_MS = 2 * 60_000;

/** `watched`: whether a page has the session's chat open (ChatLive.watched). */
export const onScreen = (
  db: Db,
  watched: (sessionId: string) => boolean,
  sessionId: string,
  now: number,
): boolean => watched(sessionId) || now - lookedAt(db, sessionId) < ON_SCREEN_MS;
