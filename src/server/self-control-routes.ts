// The owner's Cancel of what a session asked for itself (docs/sessions.md, "A session ends
// itself"), on the terminals bridge's app so it gets its checks. A paired device may press it, as a
// wake-up's Cancel. No route asks for a sleep or an archive in a session's name: only the
// session's own command does, on this machine, writing its entry itself.
import type { Hono } from 'hono';
import type { SelfControlResponse } from '../shared/types.ts';
import type { SelfControl } from './self-control.ts';

const PREFIX = '/api/hosted-sessions/self-control';

export function selfControlRoutes(app: Hono, self: Pick<SelfControl, 'cancel'>): void {
  app.post(`${PREFIX}/:id/cancel`, (c) => {
    if (!self.cancel(c.req.param('id'))) {
      return c.json({ error: 'nothing of it is scheduled any more' }, 404);
    }
    return c.json({ selfControl: null } satisfies SelfControlResponse);
  });
}
