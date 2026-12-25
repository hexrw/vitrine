// What only the owner does, whoever holds the terminal token (docs/sessions.md, "What a session is
// refused"): a request made below a Claude Code session is answered 403, in words, on every route
// that owner-table.ts does not leave to a session. That is every route that changes something,
// one no row names included, and the few reads a row refuses.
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
import { matchedRoutes } from 'hono/route';
import { type FindSession, sessionByProcess } from '../core/vault/caller.ts';
import { callerOf } from './gate.ts';
import { sessionRefusal } from './owner-table.ts';
import { CALLER_GONE, CALLER_GONE_STATUS, rememberPeers } from './peers.ts';
import { tracedTo } from './remote/own-page.ts';

/**
 * Routes whose caller is looked at each time, whatever is known of its connection: they loosen a
 * check or clear what tells the owner of it, and no page asks for them each second.
 */
const EACH_TIME: ReadonlySet<string> = new Set([
  '/api/settings',
  '/api/settings/reset',
  '/api/remote/on',
  '/api/remote/pair-code',
  '/api/inbox/read',
  '/api/inbox/dismiss',
  '/api/inbox/restore',
]);

/** `find`, not asked again for a while about a connection it found no session behind. */
export const rememberOwners = (find: FindSession, now: () => number = Date.now): FindSession =>
  rememberPeers(find, (found) => found === null, now);

/** The path of the route that will answer, as registered; where none will, the one asked for. */
const routeAsked = (c: Context, method: string): string =>
  matchedRoutes(c).find((route) => route.method === method)?.path ?? c.req.path;

/**
 * Put before every route of an app: a session's request ends here, before its route starts. The
 * table is asked first, so what a session may do, a read and a paired device cost no trace.
 */
export function ownerOnlyRoutes(app: Hono, findSession: FindSession = sessionByProcess): void {
  const remembered = rememberOwners(findSession);
  app.use('*', async (c, next) => {
    // Hono answers a HEAD with the GET route.
    const method = c.req.method === 'HEAD' ? 'GET' : c.req.method;
    const path = routeAsked(c, method);
    const why = sessionRefusal(method, path);
    if (why !== null && callerOf(c).kind !== 'device') {
      const by = await tracedTo(c, EACH_TIME.has(path) ? findSession : remembered);
      if (by === 'gone') return c.json({ error: CALLER_GONE }, CALLER_GONE_STATUS);
      if (by === 'session') return c.json({ error: why }, 403);
    }
    await next();
  });
}
