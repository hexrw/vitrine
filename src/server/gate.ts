// The web server's gate: the first thing every request meets (serve.ts), before the terminal
// bridge, the app's routes, the hooks' intake, static files and /files, the event streams and the
// WebSocket upgrade. Its checks run in order and the first refusal answers, with a status and one
// plain line that say why and nothing about the install:
//
//   1. Host names this server (src/core/host-names.ts). A page of another site whose name was
//      re-pointed at 127.0.0.1 (DNS rebinding) still sends that name, while its browser lets it
//      read whatever the name answers. No Host, two, or not one host name: 400, as RFC 9112 (3.2)
//      asks. A name this server does not answer to: 421 Misdirected Request (RFC 9110, 15.5.20),
//      which says exactly that, rather than 403, which says the request was understood and
//      refused, and which the checks behind the gate keep answering.
//   2. Origin, when sent, is this server's own: a page of another site neither writes nor reads
//      (a browser sends Origin on such a read), and a WebSocket upgrade must carry one, as every
//      browser's does. 403.
//
// Later checks go into CHECKS in their place (proxy headers, a paired device, the routes that
// answer only on this machine). Behind the gate each area keeps its own: Sec-Fetch-Site, the peer,
// the board and terminal tokens, the hook secret (docs/architecture.md, "How a request is
// checked"). tests/gate.test.ts requests every route the server registers through it.
import { parseHost } from '../core/host-names.ts';

/** Headers a proxy adds: a request carrying one did not come from this machine directly. */
export const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-real-ip', 'tailscale-user-login'];

/** A loopback peer address, as Bun reports it. */
export const isLoopback = (address: string): boolean =>
  address === '::1' || address.startsWith('127.') || address.startsWith('::ffff:127.');

/** Whether an Origin header names the host and port of the Host header; "null" never does. */
export function sameOrigin(origin: string, host: string): boolean {
  try {
    return new URL(origin).host === host.toLowerCase();
  } catch {
    return false;
  }
}

export interface Refusal {
  status: 400 | 403 | 421;
  /** One sentence, shown as the answer's text. */
  reason: string;
}

export interface GateContext {
  /** Every name a request may give in Host (allowedNames), read as the server starts. */
  names: ReadonlySet<string>;
}

/** One check: why the request is refused, or null to go on to the next. */
export type GateCheck = (req: Request, context: GateContext) => Refusal | null;

const hostNamesThisServer: GateCheck = (req, { names }) => {
  const host = parseHost(req.headers.get('host'));
  if (!host) {
    return {
      status: 400,
      reason: 'Bad request: the Host header is missing or is not one host name.',
    };
  }
  if (!names.has(host.name)) {
    return {
      status: 421,
      reason: 'Misdirected request: this server does not answer to that name.',
    };
  }
  return null;
};

const fromThisServersPages: GateCheck = (req) => {
  const origin = req.headers.get('origin');
  if (origin === null) {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return null;
    return {
      status: 403,
      reason: "Forbidden: a WebSocket opens only from this server's own pages.",
    };
  }
  // Host is one valid name here: the check before passed.
  if (sameOrigin(origin, req.headers.get('host') ?? '')) return null;
  return { status: 403, reason: 'Forbidden: a page of another site sent this request.' };
};

/** The checks, in the order they run. */
export const CHECKS: readonly GateCheck[] = [hostNamesThisServer, fromThisServersPages];

/** The answer to a refused request, or null when every check passed. */
export function gate(req: Request, context: GateContext): Response | null {
  for (const check of CHECKS) {
    const refusal = check(req, context);
    if (refusal) {
      return new Response(`${refusal.reason}\n`, {
        status: refusal.status,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
  }
  return null;
}
