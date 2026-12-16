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
//
// Each refusal goes to the server's log as one line (GateLog): the check, its status, the Host or
// Origin value, the method and the path without its query; never a body, a cookie or a token. A
// few lines a minute per value at most, so a page or a tool calling in a loop cannot fill the log;
// every refusal is counted by name for `vitrine doctor` (GET /api/gate).
import { parseHost } from '../core/host-names.ts';
import type { GateRefusedName, GateResponse } from '../shared/types.ts';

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
  /** The header whose check refused, named in the log line. */
  check: 'host' | 'origin';
  /** One sentence, shown as the answer's text. */
  reason: string;
}

export interface GateContext {
  /** Every name a request may give in Host (allowedNames), read as the server starts. */
  names: ReadonlySet<string>;
  /** Where refusals are logged and counted; none in tests of the checks alone. */
  log?: GateLog;
}

/** One check: why the request is refused, or null to go on to the next. */
export type GateCheck = (req: Request, context: GateContext) => Refusal | null;

const hostNamesThisServer: GateCheck = (req, { names }) => {
  const host = parseHost(req.headers.get('host'));
  if (!host) {
    return {
      status: 400,
      check: 'host',
      reason: 'Bad request: the Host header is missing or is not one host name.',
    };
  }
  if (!names.has(host.name)) {
    return {
      status: 421,
      check: 'host',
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
      check: 'origin',
      reason: "Forbidden: a WebSocket opens only from this server's own pages.",
    };
  }
  // Host is one valid name here: the check before passed.
  if (sameOrigin(origin, req.headers.get('host') ?? '')) return null;
  return {
    status: 403,
    check: 'origin',
    reason: 'Forbidden: a page of another site sent this request.',
  };
};

/** The checks, in the order they run. */
export const CHECKS: readonly GateCheck[] = [hostNamesThisServer, fromThisServersPages];

/** The answer to a refused request, or null when every check passed. */
export function gate(req: Request, context: GateContext): Response | null {
  for (const check of CHECKS) {
    const refusal = check(req, context);
    if (refusal) {
      context.log?.refused(refusal, req);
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
    const header = req.headers.get(refusal.check);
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

const HEADER = { host: 'Host', origin: 'Origin' } as const;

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
    n.value === NONE
      ? `no ${HEADER[n.check]} (${n.count})`
      : `${n.value} (${HEADER[n.check]}, ${n.count})`,
  );
  const rest = r.refused - shown.reduce((sum, n) => sum + n.count, 0);
  const more = rest > 0 ? `; ${rest} more for other names` : '';
  return `${r.refused} refused ${started}: ${named.join(', ')}${more}`;
}
