// The owner's Carry on for a held carry-on after the Mac slept (docs/scheduling.md, "After the Mac
// slept"), on the terminals bridge's app so it gets its checks, as the wake-ups' Wake now does
// (src/server/schedule-routes.ts): the prompt is typed once now, whatever the cache. The session
// page reads carry-ons from SessionResponse.carryOns.
import type { Hono } from 'hono';
import type { CarryOnResponse, HostedSession } from '../shared/types.ts';
import type { AfterSleep } from './after-sleep.ts';

export function afterSleepRoutes(
  app: Hono,
  afterSleep: Pick<AfterSleep, 'carryOn'>,
  facts: (session: HostedSession) => HostedSession,
): void {
  app.post('/api/hosted-sessions/after-sleep/:id/carry-on', async (c) => {
    const done = await afterSleep.carryOn(c.req.param('id'));
    if ('refused' in done) {
      return c.json({ error: done.refused }, done.refused === 'no such carry-on held' ? 404 : 409);
    }
    return c.json({
      carryOn: done.carryOn,
      session: done.session ? facts(done.session) : null,
    } satisfies CarryOnResponse);
  });
}
