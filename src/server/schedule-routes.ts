// The owner's actions on a session's wake-ups (docs/scheduling.md), on the terminals bridge's app
// so they get its checks: Wake now types the note into the session at once, whatever the caps and
// the switch; Cancel takes the wake-up back. Pages read wake-ups from the hosted list
// (HostedSession.wakeUps) and the session page (SessionResponse.wakeUps); sessions set them with
// `vitrine wake`.
import type { Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { wakeView } from '../core/schedule-store.ts';
import type { HostedSession, WakeUpResponse } from '../shared/types.ts';
import type { Scheduler } from './scheduler.ts';

const PREFIX = '/api/hosted-sessions/wake-ups';

export function scheduleRoutes(
  app: Hono,
  _db: Db,
  scheduler: Scheduler,
  facts: (session: HostedSession) => HostedSession,
): void {
  app.post(`${PREFIX}/:id/cancel`, (c) => {
    const entry = scheduler.cancel(c.req.param('id'));
    if (!entry) return c.json({ error: 'no such wake-up pending' }, 404);
    return c.json({ wakeUp: null } satisfies WakeUpResponse);
  });

  app.post(`${PREFIX}/:id/now`, async (c) => {
    const done = await scheduler.wakeNow(c.req.param('id'));
    if ('refused' in done) {
      return c.json(
        { error: done.refused },
        done.refused === 'no such wake-up pending' ? 404 : 409,
      );
    }
    return c.json({
      wakeUp: done.entry && done.entry.state !== 'done' ? wakeView(done.entry) : null,
      session: done.session ? facts(done.session) : null,
    } satisfies WakeUpResponse);
  });
}
