// What the Inbox is told of a restart of the session daemon that waits for a quiet moment
// (docs/inbox.md, the kind daemon-restart): one notice for each request a session made, whose words
// follow what it waits for, and which says in the end how it went (src/server/daemon-restart.ts).
import { pendingLine } from '../shared/daemon-restart.ts';
import type { DaemonRestartRequest } from '../shared/types.ts';
import type { Db } from './db.ts';
import { raiseQuietly, rewordNotification } from './inbox.ts';
import { timePrefs } from './reminders.ts';
import { getSettings } from './settings.ts';
import { getSession } from './store.ts';

/** What the notices lead to: the row with the button, not the setting under it that forces one. */
export const RESTART_ABOUT = { type: 'page', id: 'daemon-restart' } as const;
/** The Inbox's one notice for a request: that it waits, then how it ended. */
export const noticeKey = (id: string): string => `daemon-restart:${id}`;

/**
 * Tells the owner that a session asked, with Cancel on the notice while it waits (actsOf in
 * inbox.ts); the server keeps its words up to date. Nothing for what the owner asked themselves.
 */
export function tellAsked(db: Db, request: DaemonRestartRequest, now = Date.now()): void {
  if (request.by !== 'session') return;
  const prefs = timePrefs(getSettings(db));
  raiseQuietly(
    db,
    {
      kind: 'daemon-restart',
      title: `“${request.title ?? 'A session'}” asked to restart the session daemon when nothing works`,
      body: `${pendingLine({ request, state: 'waits', waits: [] }, now, prefs)}.`,
      about: RESTART_ABOUT,
      key: noticeKey(request.id),
    },
    {
      now,
      ...(request.sessionId && getSession(db, request.sessionId)
        ? { from: { by: 'session' as const, sessionId: request.sessionId } }
        : {}),
    },
  );
}

/** The notice of a request that was called off says so, without a new sound. */
export function tellCalledOff(db: Db, request: DaemonRestartRequest): void {
  rewordNotification(db, noticeKey(request.id), {
    title: 'The restart of the session daemon was called off',
    body: 'The session daemon goes on as it is.',
  });
}
