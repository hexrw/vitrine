// The system notifications' endpoints for pages (docs/notifications.md): the page that claims one
// shows it, and Settings' Send a test notification; and for the page in the iPhone app, which reads
// what it was told of and a test. The desktop app's are in desktop-routes.ts.
//
// Who may: `/api/notices/*` the owner's page on this computer. Not a session (owner-table.ts), which
// could keep one from the owner by claiming it; not a paired device or a linked computer, as they
// are this computer's (mac-only.ts, computer-may.ts). `/api/phone-notices/*` a paired device alone:
// it takes them from nobody and changes nothing.
import type { Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { sessionNames } from '../core/desktop.ts';
import { listHosted } from '../core/hosted.ts';
import type { NoticeFacts } from '../core/notices.ts';
import type { NoticeClaimResponse, NoticeTestResponse } from '../shared/types.ts';
import { callerOf } from './gate.ts';
import type { SystemNotices } from './notices.ts';

/** The session the test looks like: the one that moved last. */
function newestSession(db: Db) {
  const [newest] = listHosted(db)
    .filter((h) => h.claudeSessionId !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return newest?.claudeSessionId
    ? sessionNames(db, [newest.claudeSessionId])(newest.claudeSessionId)
    : null;
}

export function noticeRoutes(
  app: Hono,
  db: Db,
  notices: Pick<SystemNotices, 'claim' | 'tell' | 'forPhone' | 'describe'>,
): void {
  const test = (): Omit<NoticeFacts, 'id' | 'at'> => {
    const session = newestSession(db);
    return {
      kind: 'test',
      session,
      // The group and not the page alone: no notification is shown about the page in front.
      ...(session ? {} : { title: 'Vitrine', to: '/settings?group=notifications' }),
      text: 'This is how a session tells you that it needs you, or that it is done.',
    };
  };

  app.use('/api/notices/*', async (c, next) => {
    if (callerOf(c).kind !== 'local') {
      return c.json({ error: 'Only a page on this computer asks this.' }, 403);
    }
    await next();
  });

  app.post('/api/notices/:id/claim', (c) => {
    const notice = notices.claim(c.req.param('id'));
    return notice
      ? c.json({ notice } satisfies NoticeClaimResponse)
      : c.json({ error: 'It was shown another way.' }, 404);
  });

  app.post('/api/notices/test', async (c) => {
    const way = await notices.tell(test());
    return c.json({ way: way === 'none' ? 'off' : way } satisfies NoticeTestResponse);
  });

  app.use('/api/phone-notices/*', async (c, next) => {
    if (callerOf(c).kind !== 'device') {
      return c.json({ error: 'Only the page in the app on a paired phone asks this.' }, 403);
    }
    await next();
  });

  // Before the one by its id: no notification is called that.
  app.get('/api/phone-notices/test', (c) =>
    c.json({ notice: notices.describe(test()) } satisfies NoticeClaimResponse),
  );

  app.get('/api/phone-notices/:id', (c) => {
    const notice = notices.forPhone(c.req.param('id'));
    return notice
      ? c.json({ notice } satisfies NoticeClaimResponse)
      : c.json({ error: 'It is over.' }, 404);
  });
}
