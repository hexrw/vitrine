// The Activity panel's endpoints (src/shared/types.ts, "tool calls"): a session's tool calls as
// they happen with what Claude Code keeps for it (its state), an image a call's result holds,
// and what every live session does now with the marks its row shows. They read
// Claude Code's transcripts on request (src/core/calls.ts) and change nothing. Tool inputs and
// results are the owner's private text, so every request must name this server in its Host
// header, come from this server's own pages when it says where it comes from (Origin), and not be
// cross-site, as the Skills page's reads must (`refused` in skill-routes.ts).
import type { Hono } from 'hono';
import { autoAcceptsOf, switchesOf } from '../core/auto-accept.ts';
import {
  CallImageError,
  callImage,
  sessionCalls,
  sessionCompactions,
  sessionNow,
} from '../core/calls.ts';
import { sessionWindow } from '../core/compact.ts';
import { selfCompactOf } from '../core/compact-store.ts';
import { actsFromComputers } from '../core/computers.ts';
import type { Db } from '../core/db.ts';
import { hostedIdsOf } from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import { refusalsOf } from '../core/refusals.ts';
import { sendsOf } from '../core/session-sends.ts';
import { readLive } from '../core/sessions.ts';
import * as store from '../core/store.ts';
import { inParts, part } from '../core/timed.ts';
import type { SessionCallsResponse, SessionNow, SessionsNowResponse } from '../shared/types.ts';
import { actionsOf } from './master/store.ts';
import { refused } from './skill-routes.ts';

const SESSION_ID = /^[\w.-]{1,100}$/;
const CALL_ID = /^[\w-]{1,100}$/;

export function callRoutes(app: Hono, db: Db): void {
  for (const path of ['/api/sessions/:id/calls', '/api/sessions/:id/calls/*', '/api/calls/*']) {
    app.use(path, async (c, next) => {
      const why = refused(c.req.raw);
      if (why) return c.json({ error: why }, 403);
      await next();
    });
  }

  /** The session's transcript: its folder from Claude's live file, else the board's, else any. */
  const locator = (id: string, cwd: string | null) => () =>
    locateTranscript(id, cwd ?? store.getSession(db, id)?.cwd ?? null);

  app.get('/api/sessions/:id/calls', (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID.test(id)) return c.json({ error: 'no such session' }, 404);
    const after = Number(c.req.query('after') ?? 0);
    return inParts('session calls', () => {
      const live = part('live files', readLive).get(id);
      const locate = locator(id, live?.cwd ?? null);
      const answer = part('calls', () =>
        sessionCalls(id, Number.isFinite(after) ? after : 0, {
          locate,
          live: live !== undefined,
          waitingFor: live?.status === 'waiting' ? live.waitingFor : null,
          cwd: live?.cwd ?? null,
        }),
      );
      return c.json(
        part('from the store', () => withSelfCompact(answer, live?.cwd ?? null, locate)),
      );
    });
  });

  /**
   * Self-compaction's part (docs/compaction.md): where Claude Code compacts the session by itself,
   * with the state when it is sent, and the reminders and requests from the store, always.
   */
  const withSelfCompact = (
    answer: SessionCallsResponse,
    cwd: string | null,
    locate: () => string | null,
  ): SessionCallsResponse => {
    // A session's switch and the prompts it accepted are kept by Vitrine, not read from the
    // transcript: they show before its first prompt has written one.
    // So are the master agent's acts on it, by its Claude session or its terminal's record.
    const hostedIds = hostedIdsOf(db, answer.sessionId);
    const accepted = {
      autoAccepts: autoAcceptsOf(db, answer.sessionId),
      autoAcceptSwitches: switchesOf(db, answer.sessionId),
      refusals: refusalsOf(db, answer.sessionId),
      masterActions: actionsOf(db, answer.sessionId, hostedIds),
      sends: sendsOf(db, answer.sessionId),
      fromComputers: actsFromComputers(db, [answer.sessionId, ...hostedIds]),
    };
    if (answer.missing) return { ...answer, ...accepted };
    let state = answer.state;
    if (state) {
      const where = state.environment.cwd ?? cwd ?? store.getSession(db, answer.sessionId)?.cwd;
      const point = sessionWindow(answer.sessionId, state.modes.model, where ?? null);
      state = {
        ...state,
        context: { ...state.context, autoWindow: point.window, autoAt: point.autoAt },
      };
    }
    return {
      ...answer,
      ...(state ? { state } : {}),
      ...accepted,
      selfCompact: selfCompactOf(
        db,
        answer.sessionId,
        sessionCompactions(answer.sessionId, locate),
      ),
    };
  };

  app.get('/api/sessions/:id/calls/:call/images/:n', (c) => {
    const id = c.req.param('id');
    const call = c.req.param('call');
    const n = Number(c.req.param('n'));
    if (!SESSION_ID.test(id) || !CALL_ID.test(call) || !Number.isInteger(n) || n < 0 || n > 99) {
      return c.json({ error: 'no such image' }, 404);
    }
    try {
      const image = callImage(id, call, n, locator(id, readLive().get(id)?.cwd ?? null));
      return new Response(new Uint8Array(image.bytes), {
        headers: {
          'Content-Type': image.type,
          'Content-Length': String(image.bytes.length),
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      });
    } catch (error) {
      if (error instanceof CallImageError) return c.json({ error: error.message }, 404);
      throw error;
    }
  });

  app.get('/api/calls/now', (c) => {
    const now = Date.now();
    const sessions: Record<string, SessionNow> = {};
    inParts('calls/now', () => {
      for (const [id, live] of part('live files', readLive)) {
        if (!SESSION_ID.test(id)) continue;
        const found = sessionNow(id, locator(id, live.cwd), {
          waitingFor: live.status === 'waiting' ? live.waitingFor : null,
          cwd: live.cwd,
        });
        if (found) sessions[id] = found;
      }
    });
    return c.json({ now, sessions } satisfies SessionsNowResponse);
  });
}
