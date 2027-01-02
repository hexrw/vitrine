// What was refused and what blocks a session, for the pages (docs/blocked.md). The reads are on the
// board's app; the owner's answer and Dismiss on the terminals bridge, since an answer is typed into
// the session. The session's own side is the command `vitrine blocked`, which writes the store.
import type { Context, Hono } from 'hono';
import { hostedFor } from '../core/answers.ts';
import {
  ANSWER_MAX,
  answerBlocker,
  BlockedError,
  blockedEventsOf,
  blockerToAnswer,
  dismissBlocker,
  listBlocked,
  openBlockers,
} from '../core/blocked.ts';
import { sessionTitles, settleBlockers } from '../core/blocked-notices.ts';
import type { Db } from '../core/db.ts';
import { HostedError } from '../core/hosted.ts';
import { sendAsOwner } from '../core/sent-from.ts';
import { BLOCKED_BY } from '../shared/blocked-words.ts';
import type {
  BlockedResponse,
  BlockerAnswerResponse,
  HostedSession,
  SentFrom,
  SessionBlockedResponse,
} from '../shared/types.ts';
import { SEND_ID_MAX, SendOnce } from './send-once.ts';

const SESSION_ID = /^[\w.-]{1,100}$/;

export function blockedRoutes(app: Hono, db: Db): void {
  app.get('/api/sessions/:id/blocked', (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID.test(id)) return c.json({ error: 'no such session' }, 404);
    return c.json({
      blockers: openBlockers(db, id),
      ...blockedEventsOf(db, id),
      now: Date.now(),
    } satisfies SessionBlockedResponse);
  });

  app.get('/api/blocked', (c) => {
    const by = c.req.query('by');
    const session = c.req.query('session');
    const known = BLOCKED_BY.find((one) => one === by);
    if (by && !known) return c.json({ error: `by: ${BLOCKED_BY.join(', ')}` }, 400);
    if (session && !SESSION_ID.test(session)) return c.json({ error: 'no such session' }, 404);
    return c.json(
      listBlocked(
        db,
        { by: known ?? null, sessionId: session || null, before: c.req.query('before') ?? null },
        (ids) => sessionTitles(db, ids),
      ) satisfies BlockedResponse,
    );
  });
}

export interface BlockerBridge {
  /** Types a prompt into a session Vitrine runs, as its chat box does; a sleeping one wakes. */
  prompt(hostedId: string, text: string): Promise<HostedSession>;
  /** Where the owner answers from (src/server/sent-from.ts). */
  from(c: Context): SentFrom | null;
  notify(sessions: string[]): void;
}

/** Why a session that runs elsewhere cannot be told from here. */
export const NOT_RUN_HERE =
  'Vitrine does not run this session: say it in the terminal it runs in. Dismiss takes the blocker away here.';

export function blockerBridgeRoutes(
  app: Hono,
  db: Db,
  { prompt, from, notify }: BlockerBridge,
  body: (req: Request) => Promise<Record<string, unknown>>,
): void {
  const once = new SendOnce<BlockerAnswerResponse>();
  const failed = (c: Context, error: unknown) => {
    if (error instanceof BlockedError) return c.json({ error: error.message }, error.status);
    throw error;
  };

  app.post('/api/hosted-sessions/blockers/:id/answer', async (c) => {
    const id = c.req.param('id');
    const input = await body(c.req.raw);
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (!text || text.length > ANSWER_MAX) {
      return c.json({ error: `expected { text } (at most ${ANSWER_MAX} characters)` }, 400);
    }
    const given = input.sendId;
    const sendId = typeof given === 'string' && given.length <= SEND_ID_MAX ? given : null;
    try {
      const done = await once.run(id, sendId, async () => {
        const blocker = blockerToAnswer(db, id);
        const hosted = hostedFor(db, blocker.sessionId);
        if (!hosted) throw new HostedError(NOT_RUN_HERE, 409);
        const place = from(c);
        await sendAsOwner(db, hosted, { via: 'answer', text, from: place }, () =>
          prompt(hosted.id, text),
        );
        const answered = answerBlocker(db, id, text, Date.now(), place);
        settleBlockers(db, [answered]);
        notify([answered.sessionId]);
        return { blocker: answered };
      });
      return c.json(done satisfies BlockerAnswerResponse);
    } catch (error) {
      return failed(c, error);
    }
  });

  app.post('/api/hosted-sessions/blockers/:id/dismiss', (c) => {
    try {
      const blocker = dismissBlocker(db, c.req.param('id'));
      settleBlockers(db, [blocker]);
      notify([blocker.sessionId]);
      return c.json({ blocker } satisfies BlockerAnswerResponse);
    } catch (error) {
      return failed(c, error);
    }
  });
}
