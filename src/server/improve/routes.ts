// The improvements' reviewer's routes (docs/improvements.md, "The reviewer" and "Deciding"), on
// the terminal bridge's app so they get the bridge's checks, as the routines' do: the reviewer's
// status and its batches for the page, one batch started by the owner by hand, and the owner's
// decisions on the changes it proposed. Starting and deciding are refused when the request is not
// a browser page's (Sec-Fetch-Site: same-origin, which every browser sends and a command does
// not): a run spends the owner's usage and a decision is the owner's alone, so a session's
// command (or the master's) can do neither. Starting is refused too while the setting
// improveReviewer (or improvements) is off; deciding is not, so a batch already drafted can be
// decided after the reviewer is turned off.
import type { Hono } from 'hono';
import { readDecision } from '../../core/suggestion-decide.ts';
import { REVIEWER_OFF, runView } from '../../core/suggestion-review.ts';
import { suggestionView } from '../../core/suggestions.ts';
import type {
  ImproveApprovedRest,
  ImproveBatchesResponse,
  ImproveDecided,
  ImproveRunStarted,
  ImproveStatus,
} from '../../shared/types.ts';
import type { Reviewer } from './service.ts';

export const IMPROVE_PREFIX = '/api/improve';

export const REVIEW_OWNER_ONLY =
  'A review batch is started by the owner on the Improvements page; a session cannot start one.';

export const DECIDE_OWNER_ONLY =
  'A proposed change is approved or rejected by the owner on the Improvements page; a session cannot decide one.';

const fromPage = (header: string | undefined): boolean => header === 'same-origin';

export function improveRoutes(app: Hono, reviewer: Reviewer): void {
  // What waits, the last runs, the week's use against the caps and why nothing started.
  app.get(`${IMPROVE_PREFIX}/status`, (c) => c.json(reviewer.status() satisfies ImproveStatus));
  app.post(`${IMPROVE_PREFIX}/review`, (c) => {
    if (!reviewer.enabled()) return c.json({ error: REVIEWER_OFF }, 403);
    if (!fromPage(c.req.header('sec-fetch-site'))) {
      return c.json({ error: REVIEW_OWNER_ONLY }, 403);
    }
    const started = reviewer.start('owner');
    if ('error' in started) return c.json({ error: started.error }, started.status);
    return c.json({ run: runView(started.run) } satisfies ImproveRunStarted, 202);
  });
  // The last runs' batches with their changes, those with changes waiting first.
  app.get(`${IMPROVE_PREFIX}/batches`, (c) =>
    c.json({ batches: reviewer.batches() } satisfies ImproveBatchesResponse),
  );
  // The owner's decision on one change: approve (as drafted or edited), reject, or later.
  app.post(`${IMPROVE_PREFIX}/changes/:id`, async (c) => {
    if (!fromPage(c.req.header('sec-fetch-site'))) {
      return c.json({ error: DECIDE_OWNER_ONLY }, 403);
    }
    const body: unknown = await c.req.json().catch(() => null);
    const decision = readDecision(body);
    if ('error' in decision) return c.json({ error: decision.error }, 400);
    const result = reviewer.decide(c.req.param('id'), decision);
    if ('error' in result) return c.json({ error: result.error }, result.status);
    return c.json({ suggestion: suggestionView(result.row) } satisfies ImproveDecided);
  });
  // Every change of the batch still proposed, approved as drafted.
  app.post(`${IMPROVE_PREFIX}/batches/:run/approve-rest`, (c) => {
    if (!fromPage(c.req.header('sec-fetch-site'))) {
      return c.json({ error: DECIDE_OWNER_ONLY }, 403);
    }
    const result = reviewer.approveRest(c.req.param('run'));
    if ('error' in result) return c.json({ error: result.error }, result.status);
    return c.json({ approved: result.approved } satisfies ImproveApprovedRest);
  });
}
