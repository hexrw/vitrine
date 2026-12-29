// The routes of `vitrine master tell`, `ask` and `answer` (docs/master.md, "Sessions write to it"),
// on the terminals bridge with its checks, and on top of them a command below a Claude Code session
// on this machine only. The session is found by the process at the other end of the connection
// (as for `vitrine system`): no id it sends is believed, so it writes as itself and takes no
// answer but its own.
import type { Context, Hono } from 'hono';
import { type FindSession, sessionByProcess } from '../../core/vault/caller.ts';
import { peerAddressOf } from '../gate.ts';
import { CALLER_GONE, CALLER_GONE_STATUS, NOT_TOLD, NOT_TOLD_STATUS } from '../peers.ts';
import { fromCommand } from '../vault-agent-routes.ts';
import { type MasterTalks, TalkRefusal } from './talk.ts';

export const TALK_PREFIX = '/api/master-talk';
export const TALK_COMMAND_ONLY = 'These routes answer vitrine master on this computer only.';
export const TALK_NO_SESSION =
  'No Claude Code session asked for this. vitrine master tell and ask are how a session writes to the master; you write to it on its page.';
const NOT_YOURS = 'No such message of this session.';
/** The longest a command is kept waiting for its answer: a silent connection is let go after 10 s. */
const HOLD_S = 8;
const LOOK_MS = 300;

export function masterTalkRoutes(
  app: Hono,
  talks: MasterTalks,
  body: (req: Request) => Promise<Record<string, unknown>>,
  { findSession = sessionByProcess }: { findSession?: FindSession | undefined } = {},
): void {
  /** The session that asks, or the answer that ends the request. */
  const asker = async (c: Context): Promise<string | Response> => {
    if (!fromCommand(c)) return c.json({ error: TALK_COMMAND_ONLY }, 403);
    const peer = peerAddressOf(c);
    let above: Awaited<ReturnType<FindSession>>;
    try {
      above = peer ? await findSession(peer) : 'gone';
    } catch {
      return c.json({ error: NOT_TOLD }, NOT_TOLD_STATUS);
    }
    if (above === 'gone') return c.json({ error: CALLER_GONE }, CALLER_GONE_STATUS);
    if (above === null) return c.json({ error: TALK_NO_SESSION }, 403);
    return above.sessionId;
  };
  const answer = async (c: Context, run: (session: string) => Promise<Response>) => {
    const session = await asker(c);
    if (typeof session !== 'string') return session;
    try {
      return await run(session);
    } catch (error) {
      if (error instanceof TalkRefusal) return c.json({ error: error.message }, error.status);
      throw error;
    }
  };
  const said = (c: Context) => body(c.req.raw).catch(() => ({}) as Record<string, unknown>);

  app.post(`${TALK_PREFIX}/messages`, (c) =>
    answer(c, async (session) => {
      const { kind, text } = await said(c);
      if ((kind !== 'tell' && kind !== 'ask') || typeof text !== 'string') {
        return c.json({ error: 'expected { kind: tell | ask, text }' }, 400);
      }
      return c.json(await talks.say(session, kind, text));
    }),
  );

  // Kept open until there is an answer, a few seconds at most. A POST, since an answer that was
  // taken here is not typed into the session any more.
  app.post(`${TALK_PREFIX}/messages/:id/take`, (c) =>
    answer(c, async (session) => {
      const id = c.req.param('id') ?? '';
      const { wait } = await said(c);
      const until = Date.now() + Math.min(Number(wait) || 0, HOLD_S) * 1000;
      let view = talks.look(session, id);
      while (view?.state === 'waiting' && Date.now() < until && !c.req.raw.signal.aborted) {
        await Bun.sleep(LOOK_MS);
        view = talks.look(session, id);
      }
      // A command that hung up did not get it: it stays to be typed or read later.
      if (!c.req.raw.signal.aborted) view = talks.take(session, id);
      return view ? c.json(view) : c.json({ error: NOT_YOURS }, 404);
    }),
  );
}
