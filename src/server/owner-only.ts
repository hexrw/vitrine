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
// that left its session passes, and so does a page's request whose caller cannot be told, so that
// the owner is never locked out. One without a page's headers is told to try again then, since a
// session can make the trace fail; it can write such a header too, so what gives another computer
// something here asks for more than the header (GIVES_TRUST, callerTold), and what has the desktop
// app do something, or takes a command to run, is told that with them as well (hasThingsDone). A
// caller that hung up before it was looked at is refused: what it asked would be done though nobody
// waits for the answer. A paired device and a linked computer are no process here and meet their own
// rules (mac-only.ts, computer-may.ts). Claude Code's hooks come by routes of their own, with the
// hook secret (chat-routes.ts); the helper and the master act inside this server, by no route.
import type { Context, Hono } from 'hono';
import { matchedRoutes } from 'hono/route';
import {
  type FindSession,
  type PeerAddress,
  type ProcessSession,
  sessionByProcess,
  traceUntold,
} from '../core/vault/caller.ts';
import { peerAddress, type TakenBy, verdictOf } from './gate.ts';
import { isRead, sessionRefusal, TERMINAL_PATH, toPage } from './owner-table.ts';
import {
  CALLER_GONE,
  CALLER_GONE_STATUS,
  NOT_TOLD,
  NOT_TOLD_STATUS,
  rememberPeers,
} from './peers.ts';
import { tracedFrom } from './remote/own-page.ts';

/**
 * Routes whose caller is looked at each time, whatever is known of its connection: they loosen a
 * check or clear what tells the owner of it, and no page asks for them each second. A terminal too:
 * a page opens its WebSocket over a connection of its own, so what is known of the port is of
 * whoever had it before. A plain read of one of these paths is no such request.
 */
const EACH_TIME: ReadonlySet<string> = new Set([
  '/api/settings',
  '/api/settings/reset',
  '/api/remote/on',
  '/api/remote/pair-code',
  '/api/computers',
  '/api/computers/code',
  '/api/computers/:id/level',
  '/api/sessions/:id/move',
  '/api/sessions/:id/long/mode',
  '/api/sessions/:id/long/bounds',
  '/api/hosted-sessions/declined/:id/allow',
  '/api/session-daemon/restart',
  '/api/worktrees/remove',
  '/api/inbox/read',
  '/api/inbox/dismiss',
  '/api/inbox/restore',
  TERMINAL_PATH,
]);

/**
 * What lets another computer in, or do more here. A session that keeps the trace from answering
 * would pass for the page by its header and reach beyond this computer, so the header is not
 * enough: a caller that cannot be told is looked at twice, and the route then says no by
 * `callerTold`. The route, not the guard, since to let a computer do less is never held up.
 */
const GIVES_TRUST: ReadonlySet<string> = new Set([
  'POST /api/computers',
  'POST /api/computers/code',
  'POST /api/computers/:id/level',
]);

/** Requests whose caller was looked at, and found to be below no session. */
const told = new WeakSet<Request>();
/** Whether it was told who made this request: no session. False where the guard did not ask. */
export const callerTold = (req: Request): boolean => told.has(req);

/** Each takes a command line from the page: one runs it at once, one offers it with each new worktree. */
const TAKES_COMMANDS: ReadonlySet<string> = new Set([
  '/api/routines/try-check',
  '/api/worktrees/setup',
]);

/**
 * The writes by which the desktop app runs or opens something, a session is let have it done, or
 * the page gives a command to run: code of the owner's choosing runs behind them, and this guard
 * alone stands before it. So their caller is looked at each time too, and one that cannot be told
 * does not pass, with a page's headers either: the owner presses again.
 */
const hasThingsDone = (method: string, path: string): boolean =>
  method !== 'GET' &&
  (path.startsWith('/api/system/') || path.startsWith('/api/desktop/') || TAKES_COMMANDS.has(path));

/**
 * Whether a request carries what a browser puts on a page's: `Origin` on each write and WebSocket,
 * `Sec-Fetch-Site` on every request to a trusted address, `Referer` on a page's read elsewhere (a
 * plain http name). A command sends none by itself. No proof: whoever knows them can write them.
 */
const fromPage = (req: Request): boolean =>
  ['origin', 'sec-fetch-site', 'referer'].some((name) => req.headers.has(name));

/**
 * What the owner's own scripts call unattended (README.md, docs/inbox.md): nobody would read that
 * it was not done, so it passes as before when the caller cannot be told.
 */
const SCRIPTS_CALL: ReadonlySet<string> = new Set(['POST /api/inbox']);

/** `find`, not asked again for a while about a connection it found no session behind. */
export const rememberOwners = (
  find: FindSession,
  now: () => number = Date.now,
  untold: (peer: PeerAddress) => boolean = traceUntold,
): FindSession => rememberPeers(find, (found) => found === null, now, untold);

/** The path of the route that will answer, as registered; where none will, the one asked for. */
const routeAsked = (c: Context, method: string): string =>
  matchedRoutes(c).find((route) => route.method === method)?.path ?? c.req.path;

/** Why a request goes no further, and the status that says so. */
export interface OwnerRefusal {
  error: string;
  status: 403 | typeof CALLER_GONE_STATUS | typeof NOT_TOLD_STATUS;
}

/** Asks of a request, by the route it is for (its method and its path as registered). */
export type OwnerGuard = (
  req: Request,
  server: TakenBy | undefined,
  route: { method: string; path: string },
) => Promise<OwnerRefusal | null>;

/** Told of a session's own request that was refused, as `POST /api/settings`, and why. */
export type OnRefused = (from: ProcessSession, asked: string, why: string) => void;

/**
 * The guard itself. The table is asked first, so what a session may do, a read and a paired device
 * cost no trace. `untold`: whether the trace of a caller failed (traceUntold).
 */
export function ownerGuard(
  findSession: FindSession = sessionByProcess,
  untold: (peer: PeerAddress) => boolean = traceUntold,
  refused?: OnRefused,
): OwnerGuard {
  const remembered = rememberOwners(findSession, Date.now, untold);
  return async (req, server, { method, path }) => {
    const why = sessionRefusal(method, path);
    if (why === null) return null;
    const peer = peerAddress(req, server);
    const { kind } = verdictOf(req, () => peer?.address ?? null);
    if (kind === 'device' || kind === 'computer') return null;
    const strict = hasThingsDone(method, path);
    if (strict && peer === null) return { error: NOT_TOLD, status: NOT_TOLD_STATUS };
    const eachTime = strict || (EACH_TIME.has(path) && (path === TERMINAL_PATH || !isRead(method)));
    const find = eachTime ? findSession : remembered;
    /** The session the last look found behind the request. */
    const behind: { session: ProcessSession | null } = { session: null };
    /** Who asks; `untold` when that failed: no answer, or one that says a caller still here is gone. */
    const look = async (at: PeerAddress | null) => {
      const seen: { said?: Awaited<ReturnType<FindSession>> } = {};
      const by = await tracedFrom(req, at, async (far) => {
        seen.said = await find(far);
        if (seen.said && seen.said !== 'gone') behind.session = seen.said;
        return seen.said;
      });
      if (by !== null || at === null) return by;
      return seen.said === undefined || seen.said === 'gone' || untold(at) ? 'untold' : null;
    };
    let by = await look(peer);
    if (by === 'untold') {
      const asked = `${method} ${path}`;
      const passes = !strict && (peer === null || fromPage(req) || SCRIPTS_CALL.has(asked));
      if (passes && !GIVES_TRUST.has(asked)) return null;
      // Once more, as another request: a busy moment is over by then, a loop that stops lsof is not.
      if (peer !== null) by = await look({ ...peer });
      if (by === 'untold' && passes) return null;
    }
    if (by === 'untold') return { error: NOT_TOLD, status: NOT_TOLD_STATUS };
    if (by === 'gone') return { error: CALLER_GONE, status: CALLER_GONE_STATUS };
    if (by !== 'session') {
      told.add(req);
      return null;
    }
    if (fromPage(req)) return { error: toPage(why), status: 403 };
    // A page's may have been the owner's own click; a command's was the session's.
    const { session } = behind;
    if (session !== null && !isRead(method)) refused?.(session, `${method} ${path}`, why);
    return { error: why, status: 403 };
  };
}

/** Put before every route of an app: a session's request ends here, before its route starts. */
export function guardRoutes(app: Hono, guard: OwnerGuard): void {
  app.use('*', async (c, next) => {
    // Hono answers a HEAD with the GET route.
    const method = c.req.method === 'HEAD' ? 'GET' : c.req.method;
    const refused = await guard(c.req.raw, c.env as TakenBy | undefined, {
      method,
      path: routeAsked(c, method),
    });
    if (refused) return c.json({ error: refused.error }, refused.status);
    await next();
  });
}

export const ownerOnlyRoutes = (app: Hono, findSession?: FindSession, refused?: OnRefused): void =>
  guardRoutes(app, ownerGuard(findSession, undefined, refused));
