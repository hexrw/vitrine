// What only the owner does with a session, whoever holds the terminal token (docs/sessions.md,
// "What a session is refused"): Ask, Branch, Rewind to here, Restore files, a running session's
// permission mode and model, and the owner's unsent text. The command refuses these inside a
// session by its environment; a command there can fetch the token and call the routes instead, so
// the routes trace the caller to its process, as remote access's do (remote/own-page.ts).
//
// It closes Vitrine's own door to an agent led astray by what it read. It is no wall: a process
// that left its session passes, and so does whatever cannot be told, so that the owner is never
// locked out. A paired device is no process here and meets its own rules (mac-only.ts).
import type { Hono } from 'hono';
import { type FindSession, type PeerAddress, sessionByProcess } from '../core/vault/caller.ts';
import { KEPT_DRAFT_PATH } from './follow-routes.ts';
import { callerOf } from './gate.ts';
import { madeBySession } from './remote/own-page.ts';

const HOSTED = '/api/hosted-sessions/:id';

const refusal = (what: string, instead: string) =>
  `A Claude Code session asked for this. Only the owner ${what}: ${instead}.`;

export const NO_SESSION_ASKS = refusal(
  'asks a session this way or stops it',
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

/** The routes, and what a session is told. */
export const OWNER_DOES: readonly (readonly ['GET' | 'POST' | 'PUT', string, string])[] = [
  ['POST', `${HOSTED}/ask`, NO_SESSION_ASKS],
  ['POST', `${HOSTED}/ask/stop`, NO_SESSION_ASKS],
  ['POST', `${HOSTED}/branch`, NO_SESSION_BRANCHES],
  ['POST', `${HOSTED}/rewind`, NO_SESSION_REWINDS],
  ['POST', `${HOSTED}/restore-files`, NO_SESSION_REWINDS],
  ['POST', `${HOSTED}/sdk/control`, NO_SESSION_CONTROLS],
  ['GET', KEPT_DRAFT_PATH, NO_SESSION_DRAFTS],
  ['PUT', KEPT_DRAFT_PATH, NO_SESSION_DRAFTS],
];

/**
 * How long a connection that was no session's is not traced again: the page saves a draft each
 * second as the owner types, over one connection, and each trace starts lsof and ps.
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

/** Put before the routes themselves: a session's request ends here, in words. */
export function ownerOnlyRoutes(app: Hono, findSession: FindSession = sessionByProcess): void {
  const find = rememberOwners(findSession);
  for (const [method, path, why] of OWNER_DOES) {
    app.on(method, path, async (c, next) => {
      if (callerOf(c).kind !== 'device' && (await madeBySession(c, find))) {
        return c.json({ error: why }, 403);
      }
      await next();
    });
  }
}
