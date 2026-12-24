// What only the owner does with a session, whoever holds the terminal token (docs/sessions.md,
// "What a session is refused"): Ask and what was asked, Branch, Rewind to here, Restore files, a
// running session's permission mode and model, the owner's unsent text, and the answers to what
// sessions ask: a permission prompt, a question, a plan, and accepting prompts by themselves. And
// all that is written to the master and the helper, who take it for the owner's word. The command refuses these inside a
// session by its environment; a command there can fetch the token and call the routes instead, so
// the routes trace the caller to its process, as remote access's do (remote/own-page.ts).
//
// It closes Vitrine's own door to an agent led astray by what it read. It is no wall: a process
// that left its session passes, and so does whatever cannot be told, so that the owner is never
// locked out. A paired device is no process here and meets its own rules (mac-only.ts). Claude
// Code's hooks come by routes of their own, with the hook secret (chat-routes.ts); the helper and
// the master act inside this server, by no route.
import type { Context, Hono } from 'hono';
import { type FindSession, type PeerAddress, sessionByProcess } from '../core/vault/caller.ts';
import { ANSWERS_PATH, DIALOGS_PATH } from './answer-routes.ts';
import { KEPT_DRAFT_PATH } from './follow-routes.ts';
import { callerOf } from './gate.ts';
import { HELPER_PREFIX } from './helper/routes.ts';
import { MASTER_PREFIX } from './master/routes.ts';
import { madeBySession } from './remote/own-page.ts';

const HOSTED = '/api/hosted-sessions/:id';
const REQUESTS = '/api/hosted-sessions/chat/requests/:request';

const refusal = (what: string, instead: string) =>
  `A Claude Code session asked for this. Only the owner ${what}: ${instead}.`;

export const NO_SESSION_ASKS = refusal(
  'asks a session this way, stops it or reads what was asked',
  'ask them to, with Ask in its menu, or with vitrine session ask in their own terminal',
);
export const NO_SESSION_BRANCHES = refusal(
  'branches a session',
  'ask them to, with Branch in its menu, or with vitrine session branch in their own terminal',
);
export const NO_SESSION_REWINDS = refusal(
  'takes a session back or opens its Restore files',
  'ask them to, on the session’s page',
);
export const NO_SESSION_CONTROLS = refusal(
  'changes a running session’s permission mode or model',
  'ask them to, on the session’s page',
);
export const NO_SESSION_DRAFTS = refusal(
  'reads or changes what they write in a chat before it is sent',
  'to send that session something, use vitrine session prompt',
);

export const NO_SESSION_ANSWERS = refusal(
  'answers a permission prompt, a question or a plan here',
  'it waits for them in the chat and in To do; what they told you in the chat is recorded with vitrine human "<their words>" --asked --re q1',
);
export const NO_SESSION_ACCEPTS = refusal(
  'switches accepting a session’s prompts by itself',
  'ask them to, in the session’s menu',
);

export const NO_SESSION_CHATS = refusal(
  'writes to the master and the helper, or changes their chats and memory',
  'what you publish and record is read there as yours; tell them in your own chat, or with vitrine notify',
);
/**
 * The master's stop switch, Off: a session may press it, as `vitrine master off` lets it. It only
 * holds the master back, and On is refused.
 */
export const MASTER_OFF = `${MASTER_PREFIX}/off`;

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** The routes, and what a session is told. */
export const OWNER_DOES: readonly (readonly [Method, string, string])[] = [
  ['POST', `${HOSTED}/ask`, NO_SESSION_ASKS],
  ['POST', `${HOSTED}/ask/stop`, NO_SESSION_ASKS],
  ['GET', `${HOSTED}/asks`, NO_SESSION_ASKS],
  ['POST', `${HOSTED}/branch`, NO_SESSION_BRANCHES],
  ['POST', `${HOSTED}/rewind`, NO_SESSION_REWINDS],
  ['POST', `${HOSTED}/restore-files`, NO_SESSION_REWINDS],
  ['POST', `${HOSTED}/sdk/control`, NO_SESSION_CONTROLS],
  ['GET', KEPT_DRAFT_PATH, NO_SESSION_DRAFTS],
  ['PUT', KEPT_DRAFT_PATH, NO_SESSION_DRAFTS],
  // A held request's card, a question on record, Claude Code's own dialog, the master's card.
  ['POST', REQUESTS, NO_SESSION_ANSWERS],
  ['POST', ANSWERS_PATH, NO_SESSION_ANSWERS],
  ['PATCH', `${ANSWERS_PATH}/:question`, NO_SESSION_ANSWERS],
  ['POST', `${ANSWERS_PATH}/:question/send`, NO_SESSION_ANSWERS],
  ['DELETE', `${ANSWERS_PATH}/:question`, NO_SESSION_ANSWERS],
  ['POST', `${DIALOGS_PATH}/:session`, NO_SESSION_ANSWERS],
  ['POST', `${MASTER_PREFIX}/cards/:id`, NO_SESSION_ANSWERS],
  ['PUT', `${HOSTED}/auto-accept`, NO_SESSION_ACCEPTS],
];

/**
 * How long a connection that was no session's is not traced again: the page saves a draft, or
 * reads a running ask, each second over one connection, and each trace starts lsof and ps.
 */
export const KNOWN_MS = 60_000;
const KNOWN_MAX = 200;

/** `find`, not asked again for a while about a connection it found no session behind. */
export function rememberOwners(find: FindSession, now: () => number = Date.now): FindSession {
  const known = new Map<string, number>();
  return async (peer: PeerAddress) => {
    const key = `${peer.address} ${peer.port}`;
    const at = known.get(key);
    if (at !== undefined && now() - at < KNOWN_MS) return null;
    const found = await find(peer);
    known.delete(key);
    if (!found) {
      known.set(key, now());
      // The oldest is first: a Map keeps the order its keys were set in.
      const oldest = known.keys().next();
      if (known.size > KNOWN_MAX && !oldest.done) known.delete(oldest.value);
    }
    return found;
  };
}

const READS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Put before the routes themselves: a session's request ends here, in words. */
export function ownerOnlyRoutes(app: Hono, findSession: FindSession = sessionByProcess): void {
  const find = rememberOwners(findSession);
  const bySession = async (c: Context): Promise<boolean> =>
    callerOf(c).kind !== 'device' && (await madeBySession(c, find));
  for (const [method, path, why] of OWNER_DOES) {
    app.on(method, path, async (c, next) => {
      if (await bySession(c)) return c.json({ error: why }, 403);
      await next();
    });
  }
  // Every write there is, one added later too.
  for (const prefix of [MASTER_PREFIX, HELPER_PREFIX]) {
    app.use(`${prefix}/*`, async (c, next) => {
      const open = READS.has(c.req.method) || c.req.path === MASTER_OFF;
      if (!open && (await bySession(c))) return c.json({ error: NO_SESSION_CHATS }, 403);
      await next();
    });
  }
}
