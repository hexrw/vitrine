// The usage history's endpoints (src/shared/types.ts, "usage history"; docs/usage.md): a range of
// days for the Usage page, and one session's spending for its page, its notice and the Activity
// panel. A session's figures include what its transcripts hold beyond what the indexer has read.
import type { Hono } from 'hono';
import { daysBetween } from '../core/calendar.ts';
import type { Db } from '../core/db.ts';
import { Baselines, DEFAULT_FLOOR_USD, heavyOf, spendReasons } from '../core/heavy.ts';
import { sessionCutoff } from '../core/history.ts';
import type { Indexer } from '../core/indexer.ts';
import { sessionRemovedAt } from '../core/removed.ts';
import { getSettings } from '../core/settings.ts';
import { PRICES, readSessionSpend, usageHistory } from '../core/spend.ts';
import * as store from '../core/store.ts';
import { freshSpend } from '../core/usage-tail.ts';
import type {
  PlanLimitsResponse,
  SessionSpendResponse,
  UsageHistoryResponse,
} from '../shared/types.ts';
import { callerOf, refusalFor } from './gate.ts';
import type { PlanLimitsService } from './limits.ts';

/** The longest range a page may ask for. */
export const MAX_HISTORY_DAYS = 400;
const SESSION_ID = /^[\w.-]{1,128}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function usageRoutes(
  app: Hono,
  db: Db,
  options: {
    indexer: Pick<Indexer, 'request'>;
    /** The plan's limits (src/server/limits.ts); absent: GET /api/usage/limits says not read. */
    limits?: Pick<PlanLimitsService, 'response' | 'refresh' | 'poll' | 'forget'>;
  },
) {
  // The comparisons a session's page shows, kept as the server's check keeps its own.
  let baselines: Baselines | null = null;
  const baselinesFor = (floor: number): Baselines => {
    const known = baselines;
    const next = known && known.floor === floor ? known : new Baselines(db, floor);
    baselines = next;
    return next;
  };

  app.get('/api/usage/history', (c) => {
    const from = c.req.query('from') ?? '';
    const to = c.req.query('to') || from;
    const days = DAY.test(from) && DAY.test(to) ? daysBetween(from, to, MAX_HISTORY_DAYS) : null;
    if (!days || days.length > MAX_HISTORY_DAYS) {
      return c.json(
        { error: `from and to: YYYY-MM-DD, from first, at most ${MAX_HISTORY_DAYS} days` },
        400,
      );
    }
    return c.json(usageHistory(db, from, to) satisfies UsageHistoryResponse);
  });

  // The plan's limits as last read. refresh=1 is the owner's Read now: a read of its own, which the
  // service runs at most once per 5 minutes; without it nothing is read.
  app.get('/api/usage/limits', async (c) => {
    const limits = options.limits;
    if (!limits) {
      const warnAt = getSettings(db).planLimitsWarnAt ?? 90;
      return c.json({
        limits: null,
        reason: 'not-read',
        checkedAt: null,
        nextReadAt: null,
        warnAt,
        now: Date.now(),
      } satisfies PlanLimitsResponse);
    }
    // A read for every caller: it asks for the same numbers sooner, once in 5 minutes at most.
    if (c.req.query('refresh') === '1') await limits.refresh();
    // The account switcher's file, when the setting names one: looked at once a minute at most.
    await limits.poll();
    return c.json(limits.response() satisfies PlanLimitsResponse);
  });

  // The owner's Forget on an account that is not the active one: its reading goes. From this
  // machine only.
  app.post('/api/usage/limits/forget', async (c) => {
    const caller = callerOf(c);
    if (caller.kind !== 'local')
      return c.json({ error: refusalFor(caller, 'only from this machine') }, 403);
    const limits = options.limits;
    if (!limits) return c.json({ error: 'no such account' }, 404);
    const body: unknown = await c.req.json().catch(() => null);
    const account =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as { account?: unknown }).account
        : undefined;
    if (typeof account !== 'string' || account === '' || account.length > 400) {
      return c.json({ error: 'account: the key of a known account' }, 400);
    }
    const done = limits.forget(account);
    if (done === 'active') {
      return c.json({ error: 'the account Claude Code is logged in as cannot be forgotten' }, 409);
    }
    if (done === 'unknown') return c.json({ error: 'no such account' }, 404);
    return c.json(limits.response() satisfies PlanLimitsResponse);
  });

  app.get('/api/sessions/:id/spend', (c) => {
    const id = c.req.param('id') ?? '';
    const session = SESSION_ID.test(id) ? store.getSession(db, id) : null;
    if (!session && SESSION_ID.test(id) && sessionRemovedAt(db, id) !== null) {
      // Removed for good: its kept history, said plainly. Nothing to read for it, no comparison.
      const now = Date.now();
      const spend = readSessionSpend(db, id);
      return c.json({
        sessionId: id,
        session: { name: null, cwd: null, ticket: null, project: null, startedAt: null },
        ...spend,
        reasons: spendReasons(spend),
        heavy: heavyOf(db, id),
        usual: null,
        fresh: false,
        sessionsFrom: sessionCutoff(db, now),
        prices: PRICES,
        now,
        removed: true,
      } satisfies SessionSpendResponse);
    }
    if (!session) return c.json({ error: 'no such session' }, 404);
    // A page asking reads on what the indexer has not read yet, as the other session endpoints do.
    options.indexer.request(id, session.cwd);
    const now = Date.now();
    const tail = freshSpend(db, [id], now);
    const spend = readSessionSpend(db, id, tail);
    const settings = getSettings(db);
    const floor = settings.usageFlagFloorUsd ?? DEFAULT_FLOOR_USD;
    const usual = baselinesFor(floor).session(
      { id, projectId: session.projectId ?? null, startedAt: session.startedAt ?? now },
      now,
    );
    return c.json({
      sessionId: id,
      session: {
        name: session.name,
        givenTitle: session.givenTitle ?? null,
        cwd: session.cwd,
        ticket: session.ticket,
        project: session.project ?? null,
        startedAt: session.startedAt ?? null,
      },
      ...spend,
      reasons: spendReasons(spend),
      heavy: heavyOf(db, id),
      usual: usual
        ? { cost: usual.cost, perHour: usual.perHour, sessions: usual.sessions, of: usual.of }
        : null,
      fresh: tail.length > 0,
      sessionsFrom: sessionCutoff(db, now),
      prices: PRICES,
      now,
    } satisfies SessionSpendResponse);
  });
}
