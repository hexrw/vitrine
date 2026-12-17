// The improvements' reviewer's routes (docs/improvements.md, "The reviewer"), on the terminal
// bridge's app so they get the bridge's checks, as the routines' do: the reviewer's status for the
// page, and one batch started by the owner by hand. Refused while the setting improveReviewer (or improvements) is off, and when the request
// is not a browser page's (Sec-Fetch-Site: same-origin, which every browser sends and a command
// does not): a run spends the owner's usage, so a session's command cannot start one.
import type { Hono } from 'hono';
import { REVIEWER_OFF, runView } from '../../core/suggestion-review.ts';
import type { ImproveRunStarted, ImproveStatus } from '../../shared/types.ts';
import type { Reviewer } from './service.ts';

export const IMPROVE_PREFIX = '/api/improve';

export const REVIEW_OWNER_ONLY =
  'A review batch is started by the owner on the Improvements page; a session cannot start one.';

export function improveRoutes(app: Hono, reviewer: Reviewer): void {
  // What waits, the last runs, the week's use against the caps and why nothing started.
  app.get(`${IMPROVE_PREFIX}/status`, (c) => c.json(reviewer.status() satisfies ImproveStatus));
  app.post(`${IMPROVE_PREFIX}/review`, (c) => {
    if (!reviewer.enabled()) return c.json({ error: REVIEWER_OFF }, 403);
    if (c.req.header('sec-fetch-site') !== 'same-origin') {
      return c.json({ error: REVIEW_OWNER_ONLY }, 403);
    }
    const started = reviewer.start('owner');
    if ('error' in started) return c.json({ error: started.error }, started.status);
    return c.json({ run: runView(started.run) } satisfies ImproveRunStarted, 202);
  });
}
