// What only the owner does with a session, whoever holds the terminal token (docs/sessions.md,
// "What a session is refused"): Ask and what was asked, Branch, Rewind to here, Restore files, a
// running session's permission mode and model, the owner's unsent text, and the answers to what
// sessions ask: a permission prompt, a question, a plan, and accepting prompts by themselves. And
// all that is written to the master and the helper, who take it for the owner's word, and their
// conversations to read; what is written to routines and the improvements' reviewer; a session's
// records, which these routes sign as the owner; and deleting a suggestion.
// The command refuses these inside a session by its environment, or does them recorded as that
// session's (a prompt, a stop, an archive, a new session); a command there can fetch the token and
// call the routes instead, so the routes trace the caller to its process, as remote access's do
// (remote/own-page.ts).
//
// It closes Vitrine's own door to an agent led astray by what it read. It is no wall: a process
// that left its session passes, and so does whatever cannot be told, so that the owner is never
// locked out. A caller that hung up before it was looked at is refused: what it asked would be done
// though nobody waits for the answer. A paired device is no process here and meets its own rules
// (mac-only.ts). Claude Code's hooks come by routes of their own, with the hook secret
// (chat-routes.ts); the helper and the master act inside this server, by no route.
import type { Context, Hono } from 'hono';
import { type FindSession, type PeerAddress, sessionByProcess } from '../core/vault/caller.ts';
import { ANSWERS_PATH, DIALOGS_PATH } from './answer-routes.ts';
import { KEPT_DRAFT_PATH } from './follow-routes.ts';
import { callerOf } from './gate.ts';
import { HELPER_PREFIX } from './helper/routes.ts';
import { IMPROVE_PREFIX } from './improve/routes.ts';
import { MASTER_PREFIX } from './master/routes.ts';
import { CALLER_GONE, CALLER_GONE_STATUS } from './peers.ts';
import { type Traced, tracedTo } from './remote/own-page.ts';
import { ROUTINES_PREFIX } from './routine-routes.ts';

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
export const NO_SESSION_SWITCHES = refusal(
  'moves a session between a terminal and the Agent SDK',
  'ask them to, on the session’s page',
);
/** These a session does with the command, which records who did it and tells the owner. */
export const NO_SESSION_SENDS = refusal(
  'does this here, as themselves',
  'use vitrine session new, prompt, stop or archive, which say which session did it',
);
export const NO_SESSION_ROUTINES = refusal(
  'adds, accepts, runs or changes a routine',
  'propose one with vitrine routine propose; they accept it on the Routines page',
);
export const NO_SESSION_IMPROVES = refusal(
  'decides on improvements, applies them or starts their reviewer',
  'suggest one with vitrine suggest; they decide on the Improvements page',
);
export const NO_SESSION_RECORDS = refusal(
  'writes a session’s records here, signed as themselves',
  'record it with vitrine card’s commands, which say a session wrote it',
);

export const NO_SESSION_READS = refusal(
  'reads their conversations with the master and the helper',
  'ask them, in your own chat, for what you need to know from there',
);
export const NO_SESSION_DELETES = refusal(
  'deletes a suggestion',
  'they do it on the Improvements page; take your own back with vitrine suggest withdraw',
);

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
  ['POST', `${HOSTED}/backing`, NO_SESSION_SWITCHES],
  ['POST', '/api/hosted-sessions', NO_SESSION_SENDS],
  ['POST', '/api/hosted-sessions/archive', NO_SESSION_SENDS],
  ['POST', `${HOSTED}/stop`, NO_SESSION_SENDS],
  ['POST', `${HOSTED}/chat/prompt`, NO_SESSION_SENDS],
  ['POST', `${HOSTED}/sdk/send`, NO_SESSION_SENDS],
];

/** The same in the app behind the bridge (app.ts): a session's card, and deleting a suggestion. */
export const OWNER_RECORDS: typeof OWNER_DOES = [
  ['POST', '/api/sessions/:id/records', NO_SESSION_RECORDS],
  ['PATCH', '/api/records/:id', NO_SESSION_RECORDS],
  ['POST', '/api/records/:id/close', NO_SESSION_RECORDS],
  ['POST', '/api/todo/close', NO_SESSION_RECORDS],
  ['POST', '/api/todo/close-older', NO_SESSION_RECORDS],
  ['DELETE', '/api/suggestions/:id', NO_SESSION_DELETES],
];

/** Areas of which every write is refused, one added later too; and every read, where words say so. */
const OWNER_AREAS: readonly (readonly [prefix: string, why: string, reads?: string])[] = [
  [MASTER_PREFIX, NO_SESSION_CHATS, NO_SESSION_READS],
  [HELPER_PREFIX, NO_SESSION_CHATS, NO_SESSION_READS],
  [ROUTINES_PREFIX, NO_SESSION_ROUTINES],
  [IMPROVE_PREFIX, NO_SESSION_IMPROVES],
];

/**
 * How long a connection that was no session's is not traced again: the page saves a draft, or
 * reads a running ask, each second over one connection, and each trace starts lsof and ps.
 */
export const KNOWN_MS = 60_000;
const KNOWN_MAX = 200;

/** `find`, whose answer about a connection is kept for a while where `keeps` says so. */
export function rememberPeers<T>(
  find: (peer: PeerAddress) => Promise<T>,
  keeps: (answer: T) => boolean,
  now: () => number = Date.now,
): (peer: PeerAddress) => Promise<T> {
  const known = new Map<string, { at: number; answer: T }>();
  return async (peer) => {
    const key = `${peer.address} ${peer.port}`;
    const kept = known.get(key);
    if (kept && now() - kept.at < KNOWN_MS) return kept.answer;
    const answer = await find(peer);
    known.delete(key);
    if (keeps(answer)) {
      known.set(key, { at: now(), answer });
      // The oldest is first: a Map keeps the order its keys were set in.
      const oldest = known.keys().next();
      if (known.size > KNOWN_MAX && !oldest.done) known.delete(oldest.value);
    }
    return answer;
  };
}

/** `find`, not asked again for a while about a connection it found no session behind. */
export const rememberOwners = (find: FindSession, now: () => number = Date.now): FindSession =>
  rememberPeers(find, (found) => found === null, now);

const READS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

type Trace = (c: Context) => Promise<Traced>;
const tracer = (findSession: FindSession): Trace => {
  const find = rememberOwners(findSession);
  return async (c) => (callerOf(c).kind === 'device' ? null : tracedTo(c, find));
};

/** The answer a request ends with here, or null: the route runs only after the trace is over. */
async function stopped(c: Context, trace: Trace, why: string): Promise<Response | null> {
  const by = await trace(c);
  if (by === 'gone') return c.json({ error: CALLER_GONE }, CALLER_GONE_STATUS);
  return by === 'session' ? c.json({ error: why }, 403) : null;
}

function refuse(app: Hono, routes: typeof OWNER_DOES, trace: Trace): void {
  for (const [method, path, why] of routes) {
    app.on(method, path, async (c, next) => {
      const no = await stopped(c, trace, why);
      if (no) return no;
      await next();
    });
  }
}

/** Put before the routes themselves: a session's request ends here, in words. */
export function ownerOnlyRoutes(app: Hono, findSession: FindSession = sessionByProcess): void {
  const trace = tracer(findSession);
  refuse(app, OWNER_DOES, trace);
  for (const [prefix, writes, reads] of OWNER_AREAS) {
    app.use(`${prefix}/*`, async (c, next) => {
      const why = READS.has(c.req.method) ? reads : writes;
      const no = why ? await stopped(c, trace, why) : null;
      if (no) return no;
      await next();
    });
  }
}

/** The same for OWNER_RECORDS, before their routes. */
export function ownerRecordRoutes(app: Hono, findSession: FindSession = sessionByProcess): void {
  refuse(app, OWNER_RECORDS, tracer(findSession));
}
