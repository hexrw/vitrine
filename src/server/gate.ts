// The web server's gate: the first thing every request meets (serve.ts), before the terminal
// bridge, the app's routes, the hooks' intake, static files and /files, the event streams and the
// WebSocket upgrade. It decides who is asking, once, and every route asks it (callerOf):
//
//   local     this machine: a loopback peer, no proxy header. While remote access is off and
//             nothing stands in front of the server, every request the gate lets in.
//   device    a paired device through the remote proxy, by its id (checks 3 to 8 passed).
//   computer  a linked computer (docs/computers.md), by its key, whatever way it came: two of them
//             on one machine call over loopback. Held to its own table (computer-may.ts); a route
//             it has run here (link/relay.ts) meets every check again, as a request of its own.
//   unpaired  a remote caller without a paired device: only the app's shell answers it (check 7).
//   outside   beyond this machine while remote access is off: through a proxy of the install's
//             own, or a listen address beyond loopback (README, "On a server"). Without the
//             board access token it only reads (outsideRefusal, asked in serve.ts before any
//             route), and not the bridge or the store; with it the routes keep their rules from
//             before the gate, and those that need this machine refuse.
//             Another account of this machine too (src/server/account.ts), let in as local and
//             then found by its process: asOtherAccount.
//
// or refused, by the first check that refuses, with a status and one plain line that says no more
// than the status. The checks, in order (docs/architecture.md, "How a request is checked"):
//
//   1. host      Host names this server (src/core/host-names.ts), or the remote name while remote
//                access is on. 400 when missing or not one name (RFC 9112, 3.2); 421 for another.
//   2. funnel    Nothing that Tailscale Funnel brought in from the internet. 403.
//      computer  A request with a link's key is a linked computer's and never more: one with a
//                browser's headers is refused (403), as is an unknown or revoked key (401) and a
//                route its level does not give (403). Read before anything that could take it for
//                this machine's own.
//   3. proxy     Local, or through the remote proxy under the remote name; nothing in between. 403.
//   4. remote    Through the proxy: HTTPS, and its headers agree. 403.
//   5. login     Through the proxy: the owner's Tailscale login; a linked computer may have none
//                (a tagged machine), never another's. 403.
//   6. origin    From this server's own pages: an Origin, when sent, is this server's; a
//                WebSocket carries one; through the proxy, a write too, and no cross-site request
//                but a navigation. 403.
//   7. device    Through the proxy: a paired, unrevoked device's cookie; only the app's shell
//                and pairing's two routes load without one. 401.
//   8. mac-only  A device never reaches the Mac-only list (src/server/mac-only.ts). 403.
//   9. token     The bridge's routes carry the per-install terminal token. 403, as the bridge
//                answered it before the gate.
//  10. off       Turning remote access off forgets the remote name (check 1 refuses the next
//                request at once) and ends every answer and WebSocket a device holds open
//                (RemoteSwitch, below).
//
// Remote access is off until the owner turns it on in Settings on this Mac: the switch
// (src/server/remote/switch.ts) has the way in serve this server, reads it back, and only then
// hands the remote name and login to RemoteSwitch.turnOn. No setting or environment variable does
// it; tests may also start a server with it on (serve()'s `remote` option). While it is off every
// request is local or outside, as before the gate.
//
// Each refusal goes to the server's log as one line (GateLog): the check, its status, the value of
// the header it read, the method and the path without its query; never a body, a cookie or a
// token. A few lines a minute per value at most, so a page or a tool calling in a loop cannot fill
// the log; every refusal is counted by name for `vitrine doctor` (GET /api/gate).
import type { Context } from 'hono';
import { isKeyHeader, readKeyHeader } from '../core/computers.ts';
import { type HostHeader, parseHost } from '../core/host-names.ts';
import { sayHere } from '../core/say.ts';
import {
  ofRead,
  type PeerAddress,
  TRACE_MS,
  TRACE_REST_MS,
  type TraceWay,
} from '../core/vault/caller.ts';
import { sameToken } from '../daemon/paths.ts';
import type {
  ComputerLevel,
  GateCheckName,
  GateRefusedName,
  GateResponse,
} from '../shared/types.ts';
import { computerMay, LINK_PAIR, relayMay } from './computer-may.ts';
import { FOR_HEADER, relayTarget } from './link/paths.ts';
import { macOnlyRoute, pathForms } from './mac-only.ts';
import { ownersRead } from './owner-table.ts';

/** Headers a proxy adds; Tailscale's own all begin with `tailscale-` (isProxied). */
export const PROXY_HEADERS = [
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
];

/** Whether a proxy's header is present: a request carrying one did not come here directly. */
export function isProxied(headers: Headers): boolean {
  for (const name of headers.keys()) {
    if (PROXY_HEADERS.includes(name) || name.startsWith('tailscale-')) return true;
  }
  return false;
}

/** A loopback peer address, as Bun reports it. */
export const isLoopback = (address: string): boolean =>
  address === '::1' || address.startsWith('127.') || address.startsWith('::ffff:127.');

/** From this machine directly: a loopback peer and no proxy header. */
export const isDirect = (headers: Headers, peer: string | null): boolean =>
  peer !== null && isLoopback(peer) && !isProxied(headers);

/** Whether an Origin header names the host and port of the Host header; "null" never does. */
export function sameOrigin(origin: string, host: string): boolean {
  try {
    return new URL(origin).host === host.toLowerCase();
  } catch {
    return false;
  }
}

/** Who the gate let in (the header above says what each means). */
export type Caller =
  | { kind: 'local' }
  | { kind: 'device'; device: string }
  /**
   * `direct`: over loopback, not through the remote proxy. `device`: it says that a device paired
   * with it asks, which only ever takes away (a device sizes no terminal).
   */
  | {
      kind: 'computer';
      computer: string;
      level: ComputerLevel;
      direct: boolean;
      device?: true;
    }
  | { kind: 'unpaired' }
  /** `otherAccount`: from this machine, by a process of another account. */
  | { kind: 'outside'; otherAccount?: true };

export interface Refusal {
  status: 400 | 401 | 403 | 421;
  /** The check that refused: the reason code its log line and count name. */
  check: GateCheckName;
  /** The header whose value the log line shows; null for none (a cookie or a token never shows). */
  header: string | null;
  /** One line, the answer's text: why, and no more than the status says. */
  reason: string;
  /** Answered as JSON `{ error }`, for the page to show: checks 8 and 9. */
  json?: boolean;
}

export type Verdict = Caller | { kind: 'refused'; refusal: Refusal };

/** Remote access while it is on: the name the proxy forwards, and the login it lets through. */
export interface RemoteOn {
  name: string;
  login: string;
}

/** The paired devices, as the gate looks them up (src/core/devices.ts). */
export interface DeviceBook {
  /** The paired, unrevoked, unexpired device whose token this is, in constant time; or null. */
  find(token: string): { id: string; login: string } | null;
  /** The device was seen now (the store writes it at most once a minute). */
  seen(id: string): void;
}

/** The linked computers, as the gate looks them up (src/core/computers.ts). */
export interface ComputerBook {
  /** The linked, unrevoked computer that calls with this id and key, in constant time; or null. */
  find(id: string, key: string): { id: string; level: ComputerLevel | null } | null;
  /** It was let in now (the store writes it at most once a minute). */
  seen(id: string): void;
}

/** The checks by name, and 'off' (check 10): what a test may switch off to prove each red. */
export type GateStep = GateCheckName | 'off';

export interface GateContext {
  /** Every name a request may give in Host (allowedNames), read as the server starts. */
  names: ReadonlySet<string>;
  /** Where refusals are logged and counted; none in tests of the checks alone. */
  log?: GateLog;
  /** Remote access (checks 3 to 8, 10); off when absent. */
  remote?: RemoteSwitch;
  /** The paired devices (check 7); none: no device is found. */
  devices?: DeviceBook;
  /** The linked computers (check `computer`); none: no key is anybody's. */
  computers?: ComputerBook;
  /** The terminal bridge: which paths need the terminal token, and the token (check 9). */
  bridge?: { needsToken(path: string): boolean; token(): string };
  /** Test only: checks switched off, one at a time, to prove each test red (tests/gate.test.ts). */
  skip?: ReadonlySet<GateStep>;
}

/** What the checks read of one request, worked out once. */
export interface Asked {
  readonly req: Request;
  readonly method: string;
  /** The path as sent, without its query. */
  readonly path: string;
  readonly host: HostHeader | null;
  readonly peer: string | null;
  /** A loopback peer and no proxy header. */
  readonly direct: boolean;
  /** Remote access as it is at this request; null while it is off. */
  readonly remote: RemoteOn | null;
  /** The route a linked computer's request was relayed to, met as a request of its own (asRelayed). */
  readonly relayed: boolean;
  /** The linked computer whose key it carries. */
  computer: { id: string; level: ComputerLevel } | null;
  /** The paired device check 7 found. */
  device: string | null;
}

/** One check: why the request is refused, or null to go on to the next. */
export type GateCheck = (asked: Asked, context: GateContext) => Refusal | null;

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MISDIRECTED = 'Misdirected request: this server does not answer to that name.';
const BAD_HOST = 'Bad request: the Host header is missing or is not one host name.';
const OTHER_SITE = 'Forbidden: a page of another site sent this request.';
const NO_ORIGIN = "Forbidden: a WebSocket opens only from this server's own pages.";
/** The device's cookie: HttpOnly, Secure, SameSite=Strict, set by pairing (P4). */
export const DEVICE_COOKIE = '__Host-vitrine-device';

/** What a paired device's page shows for something only the Mac may do. */
export const ONLY_ON_MAC = 'Only on the Mac.';

const refuse = (check: GateCheckName, status: 401 | 403, header: string | null): Refusal => ({
  check,
  status,
  header,
  reason: status === 401 ? 'Unauthorized.' : 'Forbidden.',
});

/** Held to checks 4 to 8: remote access is on and the request did not come here directly. */
const viaRemote = (a: Asked): a is Asked & { remote: RemoteOn } => a.remote !== null && !a.direct;

const isWebSocket = (req: Request) => req.headers.get('upgrade')?.toLowerCase() === 'websocket';

// 1. A page of another site whose name was re-pointed at 127.0.0.1 (DNS rebinding) still sends
// that name, while its browser lets it read whatever the name answers. 421 Misdirected Request
// (RFC 9110, 15.5.20) says exactly that; 403 would say the request was understood and refused.
const hostNamesThisServer: GateCheck = (a, { names }) => {
  if (!a.host) return { status: 400, check: 'host', header: 'host', reason: BAD_HOST };
  if (names.has(a.host.name) || a.host.name === a.remote?.name) return null;
  return { status: 421, check: 'host', header: 'host', reason: MISDIRECTED };
};

// 2. `tailscale funnel` silently takes a port over and opens it to the internet; Tailscale marks
// what it brings in. Nothing here is for the internet, whatever else is on.
const notThroughFunnel: GateCheck = (a) =>
  a.req.headers.has('tailscale-funnel-request')
    ? refuse('funnel', 403, 'tailscale-funnel-request')
    : null;

// A link's key makes a request a linked computer's, and never more. It is read before the checks
// that tell who else might ask: two Vitrines on one machine call over loopback, where the caller
// would count as this machine's own. No browser may use it, so a page can neither ride on it nor
// send it. Through anything but the remote proxy it is refused: while remote access is off, this
// computer is not reached.
const aLinkedComputer: GateCheck = (a, { computers }) => {
  const header = a.req.headers.get('authorization');
  if (!isKeyHeader(header)) return null;
  // Of the WebSockets, a terminal's alone, and only relayed: its table says at which level.
  const target = a.relayed ? a.path : relayTarget(a.path);
  if (fromBrowser(a.req) || (isWebSocket(a.req) && !isTerminal(target))) {
    return refuse('computer', 403, null);
  }
  const given = readKeyHeader(header);
  const found = given === null ? null : (computers?.find(given.id, given.key) ?? null);
  if (found === null) return refuse('computer', 401, null);
  const { id, level } = found;
  const may =
    level !== null &&
    (a.relayed ? relayMay(level, a.method, a.path) : computerMay(level, a.method, a.path));
  if (level === null || !may) return refuse('computer', 403, null);
  if (!a.direct && a.remote === null) return refuse('computer', 403, null);
  a.computer = { id, level };
  return null;
};

const isTerminal = (path: string | null): boolean =>
  path !== null && /^\/api\/hosted-sessions\/[^/]+\/terminal$/.test(path);

/** Whether a request carries what only a browser sends: no program that links computers does. */
export function fromBrowser(req: Request): boolean {
  for (const name of req.headers.keys()) {
    if (name === 'origin' || name === 'cookie' || name.startsWith('sec-fetch-')) return true;
  }
  return false;
}

// 3. The remote proxy runs on this machine and routes by the name it serves, so a request through
// it may claim `Host: localhost`; only a request with no proxy header is local. A local one never
// names the remote name, which only the proxy forwards. While remote access is off, a request
// that is not local is no one's remote request: it is "outside" and meets the routes' own rules.
const localOrThroughTheProxy: GateCheck = (a) => {
  if (a.direct) {
    return a.remote !== null && a.host?.name === a.remote.name
      ? refuse('proxy', 403, 'host')
      : null;
  }
  if (a.remote === null) return null;
  const proxied = a.peer !== null && isLoopback(a.peer) && a.req.headers.has('x-forwarded-for');
  return proxied && a.host?.name === a.remote.name ? null : refuse('proxy', 403, 'host');
};

// 4. Hand-made headers rarely agree: the proxy serves HTTPS only, and forwards the Host it was
// given as X-Forwarded-Host.
const theProxysShape: GateCheck = (a) => {
  if (!viaRemote(a)) return null;
  const h = a.req.headers;
  const forwarded = h.get('x-forwarded-host')?.toLowerCase();
  if (h.get('x-forwarded-proto') === 'https' && forwarded === h.get('host')?.toLowerCase()) {
    return null;
  }
  return refuse('remote', 403, 'x-forwarded-proto');
};

// 5. Other people on the tailnet, devices shared in and tagged machines reach the proxy too; the
// proxy names the login it saw, and only the owner's, recorded as remote access was turned on,
// passes. A tagged machine sends none: a linked computer, whose key says who it is, may be one, as a
// server often is.
const theOwnersLogin: GateCheck = (a) => {
  if (!viaRemote(a)) return null;
  const login = a.req.headers.get('tailscale-user-login');
  if (login === a.remote.login || (login === null && a.computer !== null)) return null;
  return refuse('login', 403, 'tailscale-user-login');
};

// 6. Another site open in the same browser: it sends its own Origin on writes and on reads it
// wants to see, and every browser sends one on a WebSocket. A browser sends no Origin on a
// same-origin GET, an event stream included, so a read without one goes on. Through the proxy a
// write must carry one (https), and Sec-Fetch-Site must not say another site but on a navigation
// to a page of the app: another host of the owner's network may count as the same site, so its
// links carry the device's cookie, and none may open a route of the API or a stored file. A linked
// computer is no page: it writes with its key and no Origin, and links with the code and neither.
const fromThisServersPages: GateCheck = (a) => {
  const h = a.req.headers;
  const origin = h.get('origin');
  if (origin === null) {
    if (isWebSocket(a.req) && a.computer === null)
      return { status: 403, check: 'origin', header: 'origin', reason: NO_ORIGIN };
    if (viaRemote(a) && !READS.has(a.method) && a.computer === null && !linking(a)) {
      return refuse('origin', 403, 'origin');
    }
  } else if (
    !sameOrigin(origin, h.get('host') ?? '') ||
    (viaRemote(a) && !origin.startsWith('https://'))
  ) {
    return { status: 403, check: 'origin', header: 'origin', reason: OTHER_SITE };
  }
  if (!viaRemote(a)) return null;
  const site = h.get('sec-fetch-site');
  const navigation = h.get('sec-fetch-mode') === 'navigate' && theShell(a);
  if (site === null || site === 'same-origin' || site === 'none' || navigation) return null;
  return refuse('origin', 403, 'sec-fetch-site');
};

// 7. The owner's other machines on the tailnet are signed in as the owner, so the proxy names them
// as the owner: a device is paired on purpose, and only its cookie lets it past the app's shell.
// The shell is the built UI's files, which hold no data; everything under /api and /files needs a
// device (any spelling of either: pathForms), but pairing's two routes, in exactly this spelling:
// the code typed on the pairing screen, and "who am I", which tells the shell to show that screen;
// and the one by which a computer links with the code shown here.
const PAIRING_ROUTES = new Set(['POST /api/remote/pair', 'GET /api/remote/whoami']);
const linking = (a: Asked): boolean =>
  a.method === 'POST' && a.path === LINK_PAIR && !isWebSocket(a.req);
const aPairedDevice: GateCheck = (a, { devices }) => {
  if (!viaRemote(a) || a.computer !== null) return null;
  const token = cookie(a.req.headers.get('cookie'), DEVICE_COOKIE);
  const found = token === null ? null : (devices?.find(token) ?? null);
  if (found !== null && found.login === a.remote.login) {
    a.device = found.id;
    devices?.seen(found.id);
    return null;
  }
  if (theShell(a) || linking(a)) return null;
  if (PAIRING_ROUTES.has(`${a.method} ${a.path}`) && !isWebSocket(a.req)) return null;
  return refuse('device', 401, null);
};

function theShell(a: Asked): boolean {
  if (!READS.has(a.method) || isWebSocket(a.req)) return false;
  return pathForms(a.path).every(
    (p) => !(p === '/api' || p.startsWith('/api/') || p === '/files' || p.startsWith('/files/')),
  );
}

/** One cookie's value; null when absent, empty or given twice (neither counts). */
function cookie(header: string | null, name: string): string | null {
  if (!header) return null;
  let found: string | null = null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    if (found !== null) return null;
    found = part.slice(eq + 1).trim();
  }
  return found || null;
}

// 8. A remote device widening its own power or copying the whole store: the Mac-only list.
const notMacOnly: GateCheck = (a) =>
  a.device !== null && macOnlyRoute(a.method, a.path)
    ? // Its page shows the words, so they are JSON as a route's own refusal is.
      { status: 403, check: 'mac-only', header: null, reason: ONLY_ON_MAC, json: true }
    : null;

// 9. A page this server did not serve cannot read the per-install terminal token, which only GET
// /api/hosted-sessions/token hands out under the checks above. The bridge's routes carry it, in
// X-Vitrine-Token or, on the WebSocket, which cannot set headers, as `?token=`. A linked computer
// has none and is given none: no page can send its key, which says more than the token does.
const theTerminalToken: GateCheck = (a, { bridge }) => {
  if (a.computer !== null || !bridge?.needsToken(a.path)) return null;
  const h = a.req.headers;
  const given =
    h.get('x-vitrine-token') ??
    (isWebSocket(a.req) ? new URL(a.req.url).searchParams.get('token') : null);
  if (sameToken(given, bridge.token())) return null;
  return {
    status: 403,
    check: 'token',
    header: null,
    reason: 'missing or wrong terminal token',
    json: true,
  };
};

/** The checks, in the order they run (10 is RemoteSwitch's). */
export const CHECKS: readonly (readonly [GateCheckName, GateCheck])[] = [
  ['host', hostNamesThisServer],
  ['funnel', notThroughFunnel],
  ['computer', aLinkedComputer],
  ['proxy', localOrThroughTheProxy],
  ['remote', theProxysShape],
  ['login', theOwnersLogin],
  ['origin', fromThisServersPages],
  ['device', aPairedDevice],
  ['mac-only', notMacOnly],
  ['token', theTerminalToken],
];

/** Requests made here for a route a linked computer asked for (link/relay.ts). */
const relayed = new WeakSet<Request>();

/**
 * Marks a request as the route a linked computer's request named, before it meets the gate in its
 * turn: then its key reaches that route, if its level does, and not only the link's own. False,
 * and no mark, unless the gate let the first one in as a linked computer's.
 */
export function asRelayed(outer: Request, inner: Request): boolean {
  if (admitted.get(outer)?.kind !== 'computer') return false;
  relayed.add(inner);
  return true;
}

const LOCAL: Caller = { kind: 'local' };
const OUTSIDE: Caller = { kind: 'outside' };
const UNPAIRED: Caller = { kind: 'unpaired' };

/** The gate's verdict on a request: who is asking, or the first check that refuses it. */
export function decide(req: Request, context: GateContext, peer: string | null = null): Verdict {
  const asked: Asked = {
    req,
    method: req.method.toUpperCase(),
    // pathOf: an HTTP/1.0 request without Host has a URL no parser takes; check 1 refuses it.
    path: pathOf(req.url),
    host: parseHost(req.headers.get('host')),
    peer,
    direct: isDirect(req.headers, peer),
    remote: context.remote?.on ?? null,
    relayed: relayed.has(req),
    computer: null,
    device: null,
  };
  for (const [name, check] of CHECKS) {
    if (context.skip?.has(name)) continue;
    const refusal = check(asked, context);
    if (refusal) return { kind: 'refused', refusal };
  }
  if (asked.computer !== null) {
    const { id, level } = asked.computer;
    context.computers?.seen(id);
    const device = req.headers.get(FOR_HEADER) === 'device' ? { device: true as const } : {};
    return { kind: 'computer', computer: id, level, direct: asked.direct, ...device };
  }
  if (asked.direct) return LOCAL;
  if (asked.remote === null) return OUTSIDE;
  return asked.device === null ? UNPAIRED : { kind: 'device', device: asked.device };
}

/** Who each request the gate let in is, for the routes behind it (verdictOf). */
const admitted = new WeakMap<Request, Caller>();

/**
 * The answer to a refused request, or null when the gate lets it in; the request's caller is
 * kept for the routes (callerOf). `peer` is the connection's address (Bun's requestIP).
 */
export function gate(
  req: Request,
  context: GateContext,
  peer: string | null = null,
): Response | null {
  const verdict = decide(req, context, peer);
  if (verdict.kind !== 'refused') {
    admitted.set(req, verdict);
    return null;
  }
  const { refusal } = verdict;
  context.log?.refused(refusal, req);
  if (refusal.json) {
    return Response.json(
      { error: sayHere(refusal.reason) },
      { status: refusal.status, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return new Response(`${refusal.reason}\n`, {
    status: refusal.status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/**
 * Who is asking, as the gate decided. A request that did not pass the gate (a test calling an app
 * directly) is read as check 3 reads it while remote access is off: local or outside, never a
 * device.
 */
export function verdictOf(req: Request, peer: () => string | null): Caller {
  return admitted.get(req) ?? (isDirect(req.headers, peer()) ? LOCAL : OUTSIDE);
}

/** A request the gate let in as local, found to be another account's: from outside from here on. */
export function asOtherAccount(req: Request): void {
  admitted.set(req, { kind: 'outside', otherAccount: true });
}

/** The same for one whose caller is gone, so that whose it was cannot be told any more. */
export function asOutside(req: Request): void {
  admitted.set(req, OUTSIDE);
}

/** What another account of this machine is told where an outside caller is refused. */
export const OTHER_ACCOUNT =
  'This page is for the account that runs Vitrine on this computer; another account asked.';

/** Why a route refuses this caller: the route's own words, or OTHER_ACCOUNT. */
export const refusalFor = (caller: Caller, words: string): string =>
  caller.kind === 'outside' && caller.otherAccount ? OTHER_ACCOUNT : words;

/** The peer's address, from the Bun server the app is fetched with (`app.fetch(req, server)`). */
export function peerOf(c: Context): string | null {
  const env = c.env as { requestIP?: (req: Request) => { address: string } | null } | undefined;
  try {
    return env?.requestIP?.(c.req.raw)?.address ?? null;
  } catch {
    return null;
  }
}

/** The server that took a request, as far as it knows the connection: a route's env, and Bun's own. */
export interface TakenBy {
  port?: number;
  requestIP?: (req: Request) => { address: string; port: number } | null;
}

/** Where a page reads the terminal token (check 9). */
const TOKEN_READ = '/api/hosted-sessions/token';

/**
 * Whether a request's trace may rest after one that ran over its limit: a read that neither table
 * keeps for the owner (mac-only.ts, owner-table.ts), and no WebSocket. What is left is what a page
 * asks for all the time, as the list of sessions; the backup, the vault and the owner's chats are
 * traced as a write is. So is the terminal token: the bridge's other reads want it, so that nobody
 * comes by them through a rest, and a page asks for it once.
 */
function mayRest(req: Request): boolean {
  if (!READS.has(req.method.toUpperCase()) || req.headers.has('upgrade')) return false;
  const { pathname } = new URL(req.url);
  return (
    !macOnlyRoute('GET', pathname) &&
    !ownersRead(pathname) &&
    !pathForms(pathname).includes(TOKEN_READ)
  );
}

/** The far end of each request's connection, as first seen. */
const farEnds = new WeakMap<Request, PeerAddress>();

/**
 * The connection's two ends, to find the process behind it; null when not known, or closed. The
 * same object for a request each time, so that every guard it meets shares one trace of it
 * (peerTracer, src/core/vault/caller.ts); one whose trace may rest is marked so.
 */
export function peerAddress(req: Request, server: TakenBy | undefined): PeerAddress | null {
  try {
    // Asked each time: a connection closed since then has no address any more.
    const ip = server?.requestIP?.(req);
    if (!ip) return null;
    const known = farEnds.get(req);
    if (known) return known;
    const end: PeerAddress = { address: ip.address, port: ip.port, serverPort: server?.port };
    farEnds.set(req, end);
    return mayRest(req) ? ofRead(end) : end;
  } catch {
    return null;
  }
}

/** The same of a request a route answers. */
export const peerAddressOf = (c: Context): PeerAddress | null =>
  peerAddress(c.req.raw, c.env as TakenBy | undefined);

/** Who is asking for the request a route answers. */
export const callerOf = (c: Context): Caller => verdictOf(c.req.raw, () => peerOf(c));

/**
 * Whether the request carries the board access token (X-Vitrine-Board-Token, or Authorization:
 * Bearer): what lets an outside caller use the bridge, settings writes and the store, as before.
 */
export function boardTokenHeld(req: Request, board: string | undefined): boolean {
  if (!board) return false;
  const given =
    req.headers.get('x-vitrine-board-token') ??
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ??
    null;
  return sameToken(given, board);
}

/** What a caller from outside is told that asks for more than a read without the board token. */
export const OUTSIDE_READS =
  'This page is for the account that runs Vitrine on this computer: anyone else only reads it, unless a proxy in front of it sends the board access token.';

/**
 * The answer to a request from outside that is no read and carries no board access token; null for
 * every other. A write reaches the owner's agents as the owner's word and changes what the owner
 * sees, so it is one rule for every route, asked in serve.ts before any of them, not each route's.
 */
export function outsideRefusal(req: Request, board: () => string | undefined): Response | null {
  if (READS.has(req.method.toUpperCase())) return null;
  if (verdictOf(req, () => null).kind !== 'outside' || boardTokenHeld(req, board())) return null;
  return Response.json(
    { error: OUTSIDE_READS },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  );
}

// --------------------------------------------------------------- check 10

interface Held {
  device: string;
  close: () => void;
  /** Over loopback, not through the remote proxy: Off leaves it. */
  direct: boolean;
}

/** What a caller of its own, a device or a linked computer, holds an answer by. */
export interface HoldOptions {
  /** A linked computer over loopback: remote access need not be on, and Off does not end it. */
  direct?: boolean;
}

/**
 * Remote access, on or off, and what devices hold open. Only the switch's On (after the way in
 * served this server and read it back) and tests turn it on (the header above).
 */
export class RemoteSwitch {
  #on: RemoteOn | null;
  readonly #keepOpen: boolean;
  readonly #held = new Set<Held>();
  /** Devices revoked while this server runs: what one of them opens later ends at once. */
  readonly #ended = new Set<string>();

  /** `keepOpen`: test only, check 10 switched off to prove its test red. */
  constructor(on: RemoteOn | null = null, { keepOpen = false }: { keepOpen?: boolean } = {}) {
    const name = on ? parseHost(on.name)?.name : undefined;
    this.#on = on && name && on.login ? { name, login: on.login } : null;
    this.#keepOpen = keepOpen;
  }

  get on(): RemoteOn | null {
    return this.#on;
  }

  /** Remote access on under this name and login; false when the name is not one host name. */
  turnOn(on: RemoteOn): boolean {
    const name = parseHost(on.name)?.name;
    if (!name || !on.login) return false;
    this.#on = { name, login: on.login };
    return true;
  }

  /**
   * Holds a device's, or a linked computer's, open answer or WebSocket until it ends; returns what
   * lets it go.
   */
  hold(device: string, close: () => void, { direct = false }: HoldOptions = {}): () => void {
    // Admitted before Off or Revoke but held after it (a route that awaited first): ended now.
    if (!this.#keepOpen && ((this.#on === null && !direct) || this.#ended.has(device))) {
      try {
        close();
      } catch {
        // Already closed.
      }
      return () => {};
    }
    const held: Held = { device, close, direct };
    this.#held.add(held);
    return () => this.#held.delete(held);
  }

  /** Check 10: forgets the remote name, so check 1 refuses the next request, and ends all. */
  off(): void {
    this.#on = null;
    this.#end((held) => !held.direct);
  }

  /** A computer linked anew after its link was ended: what it holds from now on stays. */
  letBack(computer: string): void {
    this.#ended.delete(computer);
  }

  /** Ends what one device, or one linked computer, holds open (Revoke). */
  endDevice(device: string): void {
    this.#ended.add(device);
    this.#end((held) => held.device === device);
  }

  #end(which: (held: Held) => boolean): void {
    if (this.#keepOpen) return;
    for (const held of [...this.#held]) {
      if (!which(held)) continue;
      this.#held.delete(held);
      try {
        held.close();
      } catch {
        // Already closed.
      }
    }
  }
}

/**
 * A device's answer while its route still works on it, or null as soon as remote access goes off
 * or the device is revoked: a long wait ends then, not when the route is done. The route's own
 * answer, if it comes later, is let go of unread.
 */
export async function answerWhileOn(
  remote: RemoteSwitch,
  device: string,
  answer: Response | undefined | Promise<Response | undefined>,
  options?: HoldOptions,
): Promise<Response | undefined | null> {
  const route = Promise.resolve(answer);
  let release = () => {};
  const ended = new Promise<null>((resolve) => {
    release = remote.hold(device, () => resolve(null), options);
  });
  try {
    const first = await Promise.race([ended, route]);
    if (first === null) {
      route.then((late) => late?.body?.cancel()).catch(() => {});
    }
    return first;
  } finally {
    release();
  }
}

/** What a request gets whose device was revoked, or remote access turned off, while it waited. */
export const endedAnswer = (): Response =>
  new Response('Unauthorized.\n', {
    status: 401,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });

/**
 * A device's answer, its body ended when remote access goes off or the device is revoked. A body
 * that declares its length is cut there: the stream of a sliced file (a Range answer, 206) runs on
 * to the file's end in Bun, where the answer itself would have stopped.
 */
export function heldAnswer(
  remote: RemoteSwitch,
  device: string,
  res: Response,
  options?: HoldOptions,
): Response {
  const body = res.body;
  if (!body) return res;
  const declared = res.headers.get('content-length');
  let left =
    declared !== null && /^\d+$/.test(declared) ? Number(declared) : Number.POSITIVE_INFINITY;
  const reader = body.getReader();
  let ended = false;
  let release = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const end = () => {
        if (ended) return;
        ended = true;
        reader.cancel('remote access ended').catch(() => {});
        controller.error(new Error('remote access ended'));
      };
      release = remote.hold(device, end, options);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (ended) return;
        if (done) {
          ended = true;
          release();
          controller.close();
          return;
        }
        const chunk = value.byteLength > left ? value.subarray(0, left) : value;
        left -= chunk.byteLength;
        if (chunk.byteLength > 0) controller.enqueue(chunk);
        if (left === 0) {
          ended = true;
          release();
          controller.close();
          reader.cancel().catch(() => {});
        }
      } catch (error) {
        if (ended) return;
        ended = true;
        release();
        controller.error(error);
      }
    },
    cancel(reason) {
      ended = true;
      release();
      return reader.cancel(reason);
    },
  });
  return new Response(stream, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

/**
 * A device's or a linked computer's answer as it is sent. JSON is read whole while it is held, then
 * sent in one piece: nothing of it is left to end. Anything else, and what declares its length, has
 * its body held (heldAnswer).
 *
 * JSON is not wrapped in a stream of ours: with such answers among them, Bun 1.3.14 took a request
 * for done that was still open, once the server had ended another one's stream, and the whole server
 * crashed as that caller hung up (RequestContext.onAbort, a null pointer).
 */
export async function sentWhileOn(
  remote: RemoteSwitch,
  device: string,
  res: Response,
  options?: HoldOptions,
): Promise<Response> {
  const json = /^application\/json\b/.test(res.headers.get('content-type') ?? '');
  if (!res.body || !json || res.headers.has('content-length')) {
    return heldAnswer(remote, device, res, options);
  }
  const { status, statusText, headers } = res;
  const whole = res
    .arrayBuffer()
    .then((bytes) => new Response(bytes, { status, statusText, headers }));
  return (await answerWhileOn(remote, device, whole, options)) ?? endedAnswer();
}

// ------------------------------------------------------------------ the log

/** Lines a minute for one value, and in all. */
export const LINES_PER_VALUE = 3;
export const LINES_IN_ALL = 30;
/** Names counted one by one; refusals of any further name are counted together. */
const NAMES_KEPT = 50;
/** Values whose minute is remembered for the per-value cap. */
const WINDOWS_KEPT = 1000;
const MINUTE = 60_000;
const NONE = '(none)';

/** Text from a request as a log line shows it: no control or format characters, clipped. */
export function clip(text: string, max: number): string {
  const chars = [...text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')];
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('');
}

/** A request's path without its query, also when its URL does not parse. */
function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '').replace(/[?#].*$/s, '') || '/';
  }
}

interface Window {
  from: number;
  written: number;
  /** Lines held back past the cap, said on the next line written. */
  held: number;
}

/** The gate's refusals: one log line each within the caps, and a count by name. */
export class GateLog {
  readonly since: number;
  readonly #write: (line: string) => void;
  readonly #now: () => number;
  readonly #windows = new Map<string, Window>();
  #all: Window;
  readonly #names = new Map<string, GateRefusedName>();
  #refused = 0;
  #others = 0;

  constructor({
    write = (line: string) => console.warn(line),
    now = Date.now,
  }: { write?: (line: string) => void; now?: () => number } = {}) {
    this.#write = write;
    this.#now = now;
    this.since = now();
    this.#all = { from: this.since, written: 0, held: 0 };
  }

  refused(refusal: Refusal, req: Request): void {
    const at = this.#now();
    const header = refusal.header === null ? null : req.headers.get(refusal.header);
    const value = header === null ? NONE : clip(header, 64);
    const key = `${refusal.status} ${refusal.check} ${header === null ? '' : 'v'}${value}`;
    this.#count(key, refusal, value, at);
    if (this.#all.from + MINUTE <= at) this.#all = { from: at, written: 0, held: 0 };
    const window = this.#window(key, at);
    if (window.written >= LINES_PER_VALUE || this.#all.written >= LINES_IN_ALL) {
      window.held++;
      return;
    }
    window.written++;
    this.#all.written++;
    const shown = header === null ? NONE : JSON.stringify(value);
    const held = window.held > 0 ? ` (${window.held} more like it not logged)` : '';
    window.held = 0;
    this.#write(
      `vitrine: gate refused ${clip(req.method, 16)} ${clip(pathOf(req.url), 120)}: ` +
        `${refusal.status} ${refusal.check} ${shown}${held}`,
    );
  }

  /** Every refusal since the server started, by name, the most refused first. */
  summary(): GateResponse {
    const names = [...this.#names.values()].sort(
      (a, b) => b.count - a.count || b.lastAt - a.lastAt,
    );
    return {
      since: this.since,
      refused: this.#refused,
      names: names.map((n) => ({ ...n })),
      others: this.#others,
      now: this.#now(),
    };
  }

  #count(key: string, refusal: Refusal, value: string, at: number): void {
    this.#refused++;
    const known = this.#names.get(key);
    if (known) {
      known.count++;
      known.lastAt = at;
    } else if (this.#names.size < NAMES_KEPT) {
      const { check, status } = refusal;
      this.#names.set(key, { check, status, value, count: 1, lastAt: at });
    } else this.#others++;
  }

  /**
   * The value's minute, a new one once the last is over. The map is in the order the minutes
   * began; when it is full, the oldest go: those over, then any, so many names in one minute
   * cannot grow it without end.
   */
  #window(key: string, at: number): Window {
    let window = this.#windows.get(key);
    if (!window || window.from + MINUTE <= at) {
      const held = window?.held ?? 0;
      this.#windows.delete(key);
      if (this.#windows.size >= WINDOWS_KEPT) {
        for (const [k, w] of this.#windows) {
          if (w.from + MINUTE > at && this.#windows.size < WINDOWS_KEPT) break;
          this.#windows.delete(k);
        }
      }
      window = { from: at, written: 0, held };
      this.#windows.set(key, window);
    }
    return window;
  }
}

/** What `vitrine doctor` calls each check's value: the header it read, or what was missing. */
const SHOWN: Record<GateCheckName, string> = {
  host: 'Host',
  funnel: 'Tailscale-Funnel-Request',
  proxy: 'Host',
  remote: 'X-Forwarded-Proto',
  login: 'Tailscale-User-Login',
  origin: 'Origin',
  device: 'paired device',
  computer: 'linked computer',
  'mac-only': 'Mac-only route',
  token: 'terminal token',
};
/** Checks that log no value: what was refused is named instead. */
const HEADERLESS = new Set<GateCheckName>(['computer', 'device', 'mac-only', 'token']);

/** How long ago, in words: "under a minute", "12 min", "5 h", "3 days". */
function ago(ms: number): string {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 1) return 'under a minute ago';
  if (minutes < 90) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

/** `vitrine doctor`'s line: how many were refused since the server started, and for which names. */
export function refusalSummary(r: GateResponse): string {
  const started = `since the server started ${ago(r.now - r.since)}`;
  if (r.refused === 0) return `none refused ${started}`;
  const shown = r.names.slice(0, 5);
  const named = shown.map((n) =>
    HEADERLESS.has(n.check)
      ? `${SHOWN[n.check]} (${n.count})`
      : n.value === NONE
        ? `no ${SHOWN[n.check]} (${n.count})`
        : `${n.value} (${SHOWN[n.check]}, ${n.count})`,
  );
  const rest = r.refused - shown.reduce((sum, n) => sum + n.count, 0);
  const more = rest > 0 ? `; ${rest} more for other names` : '';
  return `${r.refused} refused ${started}: ${named.join(', ')}${more}`;
}

/**
 * When finding who made a request last ran over its limit (peerTracer, src/core/vault/caller.ts),
 * for `vitrine doctor`; null when it never did. Linux names an account by itself.
 */
export function traceSummary(
  r: Pick<GateResponse, 'now' | 'traceOverAt'>,
  platform: string = process.platform,
): string | null {
  if (r.traceOverAt === undefined) return null;
  const over =
    `did not say who asked within ${TRACE_MS / 1000} s ${ago(r.now - r.traceOverAt)}: ` +
    'that request passed for yours, whoever made it';
  if (platform === 'linux') return over;
  const rest = `${TRACE_REST_MS / 1000} s`;
  return `${over}, and for ${rest} after it another account that has the terminal token could read the list of sessions`;
}

/**
 * `vitrine doctor`'s line on how a request is traced to its process (traceWay), with what
 * traceSummary said of it; `way` null: nothing here can tell.
 */
export function callersLine(way: TraceWay | null, slow: string | null): string {
  if (way === null)
    return (
      "NOT told (lsof is not installed): another account's request, or a Claude Code session's, " +
      'passes for yours'
    );
  const told = way === 'proc' ? 'told from /proc' : 'told with lsof';
  return slow === null ? told : `${told}, which ${slow}`;
}
