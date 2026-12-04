// The web server's bridge to the session daemon: REST endpoints for hosted sessions and a
// WebSocket per open terminal, relayed to the daemon's socket. The contract is documented in
// src/shared/types.ts (hosted sessions).
//
// Typing into a terminal runs commands as the owner, so every request must:
//   - reach a server bound to loopback, or one with a board access token configured (otherwise
//     the feature is off);
//   - name this server in its Host header (a page that rebinds its own name to 127.0.0.1 cannot);
//   - come from this server's own pages: Origin, when sent, is this server (always required on
//     the WebSocket), and a browser's Sec-Fetch-Site is same-origin or none;
//   - come from this machine directly (a loopback peer, no proxy headers), or carry the board
//     access token;
//   - carry the per-install terminal token (<data>/terminals/token), which only this server's
//     own pages can read, from GET /api/hosted-sessions/token.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { findHosted, HostedError, listHosted, toHosted } from '../core/hosted.ts';
import { baseUrl } from '../core/paths.ts';
import { secret } from '../core/secrets.ts';
import { call, DaemonConnection, DaemonError, DaemonUnavailable } from '../daemon/client.ts';
import { herdrPanes, importHerdr, importRowView } from '../daemon/herdr.ts';
import { sameToken, socketPath, terminalToken } from '../daemon/paths.ts';
import { watchTrust } from '../daemon/trust.ts';
import type {
  HerdrImportResponse,
  HostedSessionResponse,
  HostedSessionsResponse,
  HostedTokenResponse,
} from '../shared/types.ts';

export const HOSTED_PREFIX = '/api/hosted-sessions';

/** A browser's buffered bytes past which it gets no output until it drains. */
const BROWSER_HIGH = 1024 * 1024;

export interface BridgeSocket {
  session: string;
  cols?: number;
  rows?: number;
  wake: boolean;
  conn: DaemonConnection | null;
  /** Frames from the browser before the daemon connection opened. */
  early: (string | Uint8Array)[];
  /** Output was dropped; a snapshot has been or will be asked for. */
  behind: boolean;
  asked: boolean;
}

export interface TerminalBridgeOptions {
  db: Db;
  /** The address the server listens on. */
  host: string;
  socket?: string;
  /** The board access token, when one is configured. */
  boardToken?: () => string | undefined;
  /** The terminal token. */
  token?: () => string;
  /** The address people open (VITRINE_URL): its host name is accepted in Host. */
  url?: () => string;
}

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export const isLoopbackAddress = (address: string): boolean =>
  address === '::1' ||
  address.startsWith('127.') ||
  address.startsWith('::ffff:127.') ||
  address === 'localhost';

/** The host name of a Host header, without the port. */
function hostName(header: string): string {
  const v6 = /^\[([^\]]+)\]/.exec(header);
  if (v6?.[1]) return v6[1].toLowerCase();
  return header.replace(/:\d+$/, '').toLowerCase();
}

const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-real-ip', 'tailscale-user-login'];

function statusOf(error: unknown): 400 | 403 | 404 | 409 | 500 | 503 {
  if (error instanceof DaemonUnavailable) return 503;
  const status = error instanceof DaemonError || error instanceof HostedError ? error.status : 500;
  return status === 400 || status === 404 || status === 409 || status === 503 ? status : 500;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function positive(text: string | null | undefined): number | undefined {
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

export class TerminalBridge {
  readonly websocket: Bun.WebSocketHandler<BridgeSocket>;
  readonly #options: TerminalBridgeOptions;
  readonly #app = new Hono();
  readonly #sockets = new Set<Bun.ServerWebSocket<BridgeSocket>>();

  constructor(options: TerminalBridgeOptions) {
    this.#options = options;
    this.websocket = {
      open: (ws) => this.#open(ws),
      message: (ws, data) => this.#message(ws, data),
      drain: (ws) => this.#drain(ws),
      close: (ws) => this.#close(ws),
    };
    this.#routes();
    const off = this.disabled();
    if (off) console.warn(`vitrine: ${off}`);
  }

  handles(path: string): boolean {
    return path === HOSTED_PREFIX || path.startsWith(`${HOSTED_PREFIX}/`);
  }

  /** Why the feature is off, or null when it is on. */
  disabled(): string | null {
    const host = this.#options.host;
    if (isLoopbackAddress(host) || LOOPBACK_NAMES.has(host)) return null;
    if (this.#boardToken()) return null;
    return (
      `terminals are off: the server listens on ${host}, beyond this machine, and no board ` +
      'access token (VITRINE_BOARD_TOKEN) is configured'
    );
  }

  fetch(req: Request, server: Bun.Server<BridgeSocket>): Response | Promise<Response> | undefined {
    const url = new URL(req.url);
    const refused = this.#refuse(req, server, url);
    if (refused) return Response.json({ error: refused }, { status: 403, headers: NO_STORE });
    const terminal = /^\/api\/hosted-sessions\/([^/]+)\/terminal$/.exec(url.pathname);
    if (terminal?.[1]) {
      if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return Response.json({ error: 'expected a WebSocket' }, { status: 400, headers: NO_STORE });
      }
      let id: string;
      try {
        id = findHosted(this.#options.db, decodeURIComponent(terminal[1])).id;
      } catch (error) {
        return Response.json({ error: message(error) }, { status: 404, headers: NO_STORE });
      }
      const data: BridgeSocket = {
        session: id,
        cols: positive(url.searchParams.get('cols')),
        rows: positive(url.searchParams.get('rows')),
        wake: url.searchParams.get('wake') === '1',
        conn: null,
        early: [],
        behind: false,
        asked: false,
      };
      if (server.upgrade(req, { data })) return undefined;
      return Response.json(
        { error: 'WebSocket upgrade failed' },
        { status: 400, headers: NO_STORE },
      );
    }
    return this.#app.fetch(req);
  }

  /** Closes every terminal WebSocket (the server is stopping). */
  close(): void {
    for (const ws of this.#sockets) ws.close(1001, 'server stopping');
    this.#sockets.clear();
  }

  // ------------------------------------------------------------ the checks

  #boardToken(): string | undefined {
    return (this.#options.boardToken ?? (() => secret('boardToken')))();
  }

  #token(): string {
    return (this.#options.token ?? terminalToken)();
  }

  #allowedHost(name: string): boolean {
    if (LOOPBACK_NAMES.has(name)) return true;
    const { host } = this.#options;
    if (name === host.toLowerCase()) return true;
    try {
      return (
        new URL((this.#options.url ?? baseUrl)()).hostname.toLowerCase().replace(/^\[|\]$/g, '') ===
        name
      );
    } catch {
      return false;
    }
  }

  /** Why a request is refused, or null. */
  #refuse(req: Request, server: Bun.Server<BridgeSocket>, url: URL): string | null {
    const off = this.disabled();
    if (off) return off;
    const host = req.headers.get('host') ?? url.host;
    if (!this.#allowedHost(hostName(host))) return `not this server's name: ${hostName(host)}`;
    const websocket = req.headers.get('upgrade')?.toLowerCase() === 'websocket';
    const origin = req.headers.get('origin');
    if (origin !== null || websocket) {
      let same = false;
      try {
        same = origin !== null && new URL(origin).host.toLowerCase() === host.toLowerCase();
      } catch {
        same = false;
      }
      if (!same) return 'only this board may open terminals (cross-origin request refused)';
    }
    const site = req.headers.get('sec-fetch-site');
    if (site !== null && site !== 'same-origin' && site !== 'none') {
      return 'only this board may open terminals (cross-site request refused)';
    }
    const peer = server.requestIP(req)?.address ?? '';
    const local = isLoopbackAddress(peer) && !PROXY_HEADERS.some((h) => req.headers.has(h));
    if (!local) {
      const board = this.#boardToken();
      const given =
        req.headers.get('x-vitrine-board-token') ??
        req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ??
        null;
      if (!board || !sameToken(given, board)) {
        return 'terminals open only from this machine, or with the board access token';
      }
    }
    if (url.pathname === `${HOSTED_PREFIX}/token`) return null;
    const token =
      req.headers.get('x-vitrine-token') ?? (websocket ? url.searchParams.get('token') : null);
    if (!sameToken(token, this.#token())) return 'missing or wrong terminal token';
    return null;
  }

  // ------------------------------------------------------------------ REST

  #routes(): void {
    const app = this.#app;
    const db = this.#options.db;
    const socket = this.#options.socket ?? socketPath();
    const opts = { socket };
    app.use('*', async (c, next) => {
      await next();
      c.res.headers.set('Cache-Control', 'no-store');
    });
    app.onError((error, c) => c.json({ error: message(error) }, statusOf(error)));

    app.get(`${HOSTED_PREFIX}/token`, (c) =>
      c.json({ token: this.#token() } satisfies HostedTokenResponse),
    );

    app.get(HOSTED_PREFIX, async (c) => {
      try {
        const sessions = await call('list', {}, opts);
        return c.json({ sessions, daemon: true } satisfies HostedSessionsResponse);
      } catch (error) {
        if (!(error instanceof DaemonUnavailable)) throw error;
        const sessions = listHosted(db).map((row) => toHosted(row));
        return c.json({ sessions, daemon: false } satisfies HostedSessionsResponse);
      }
    });

    app.post(HOSTED_PREFIX, async (c) => {
      const body = await jsonBody(c.req.raw);
      const cwd = homeRelative(typeof body.cwd === 'string' ? body.cwd.trim() : '');
      const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : null);
      const size = (key: string) =>
        typeof body[key] === 'number' ? (body[key] as number) : undefined;
      const session = await call(
        'create',
        {
          cwd,
          title: text('title'),
          prompt: text('prompt'),
          resume: text('resume'),
          cols: size('cols'),
          rows: size('rows'),
        },
        opts,
      );
      // As `vitrine session new --trust`: answers the folder trust dialog once it shows. It runs
      // on after the answer; a session that never shows the dialog is left alone.
      if (body.trust === true) {
        watchTrust(db, session.id, true, opts).catch((error: unknown) =>
          console.warn(`vitrine: trust check of ${session.id}: ${message(error)}`),
        );
      }
      return c.json({ session } satisfies HostedSessionResponse, 201);
    });

    // herdr's Claude panes, as `vitrine session import-herdr` plans them (read-only on herdr).
    app.get(`${HOSTED_PREFIX}/herdr`, (c) => c.json(herdrPlan(db, null)));

    app.post(`${HOSTED_PREFIX}/herdr`, async (c) => {
      const body = await jsonBody(c.req.raw);
      const panes = Array.isArray(body.panes)
        ? body.panes.filter((x): x is string => typeof x === 'string')
        : null;
      if (!panes) return c.json({ error: 'expected { panes: string[] }' }, 400);
      return c.json(herdrPlan(db, new Set(panes)));
    });

    app.put(`${HOSTED_PREFIX}/order`, async (c) => {
      const body = await jsonBody(c.req.raw);
      const ids = Array.isArray(body.ids)
        ? body.ids.filter((x): x is string => typeof x === 'string')
        : null;
      if (!ids) return c.json({ error: 'expected { ids: string[] }' }, 400);
      const sessions = await call('reorder', { ids }, opts);
      return c.json({ sessions, daemon: true } satisfies HostedSessionsResponse);
    });

    app.patch(`${HOSTED_PREFIX}/:id`, async (c) => {
      const body = await jsonBody(c.req.raw);
      const title = body.title;
      if (title !== null && typeof title !== 'string') {
        return c.json({ error: 'expected { title: string | null }' }, 400);
      }
      const session = await call('rename', { id: c.req.param('id'), title }, opts);
      return c.json({ session } satisfies HostedSessionResponse);
    });

    app.post(`${HOSTED_PREFIX}/:id/stop`, async (c) => {
      const session = await call('stop', { id: c.req.param('id') }, opts);
      return c.json({ session } satisfies HostedSessionResponse);
    });

    app.post(`${HOSTED_PREFIX}/:id/wake`, async (c) => {
      const session = await call('wake', { id: c.req.param('id') }, opts);
      return c.json({ session } satisfies HostedSessionResponse);
    });

    app.delete(`${HOSTED_PREFIX}/:id`, async (c) => {
      await call('remove', { id: c.req.param('id') }, opts);
      return c.json({ ok: true });
    });

    app.all('*', (c) => c.json({ error: 'not found' }, 404));
  }

  // ------------------------------------------------------------- WebSocket

  #open(ws: Bun.ServerWebSocket<BridgeSocket>): void {
    this.#sockets.add(ws);
    const { session, cols, rows, wake } = ws.data;
    DaemonConnection.open(
      {
        message: (m) => {
          if (ws.readyState !== 1) return;
          ws.send(JSON.stringify(m));
        },
        output: (bytes) => this.#send(ws, 2, bytes, true),
        screen: (bytes) => {
          ws.data.behind = false;
          ws.data.asked = false;
          this.#send(ws, 3, bytes, false);
        },
        close: () => {
          if (ws.readyState === 1) ws.close(1012, 'the session daemon closed the terminal');
        },
      },
      this.#options.socket ?? socketPath(),
    ).then(
      (conn) => {
        if (ws.readyState !== 1) {
          conn.close();
          return;
        }
        ws.data.conn = conn;
        conn.send({ t: 'attach', session, cols, rows, wake });
        for (const early of ws.data.early.splice(0)) this.#forward(ws, conn, early);
      },
      (error: unknown) => {
        if (ws.readyState !== 1) return;
        ws.send(JSON.stringify({ t: 'error', message: message(error) }));
        ws.close(1011, 'no session daemon');
      },
    );
  }

  #message(ws: Bun.ServerWebSocket<BridgeSocket>, data: string | Uint8Array): void {
    const conn = ws.data.conn;
    if (!conn) {
      if (ws.data.early.length < 100) ws.data.early.push(data);
      return;
    }
    this.#forward(ws, conn, data);
  }

  #forward(
    ws: Bun.ServerWebSocket<BridgeSocket>,
    conn: DaemonConnection,
    data: string | Uint8Array,
  ): void {
    if (typeof data !== 'string') {
      if (data[0] === 2) conn.input(data.subarray(1));
      return;
    }
    let msg: unknown;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const m = msg as Record<string, unknown>;
    const { cols, rows } = m;
    if (m.t === 'resize' && typeof cols === 'number' && typeof rows === 'number') {
      conn.send({ t: 'resize', cols, rows });
    } else if (m.t === 'snapshot') {
      conn.send({ t: 'snapshot' });
    } else if (m.t === 'detach') {
      conn.close();
      ws.close(1000, 'detached');
    }
  }

  #send(
    ws: Bun.ServerWebSocket<BridgeSocket>,
    type: number,
    bytes: Uint8Array,
    droppable: boolean,
  ): void {
    if (ws.readyState !== 1) return;
    if (droppable && (ws.data.behind || ws.getBufferedAmount() > BROWSER_HIGH)) {
      ws.data.behind = true;
      this.#drain(ws);
      return;
    }
    const frame = new Uint8Array(bytes.byteLength + 1);
    frame[0] = type;
    frame.set(bytes, 1);
    if (ws.sendBinary(frame) === 0) ws.data.behind = true;
  }

  #drain(ws: Bun.ServerWebSocket<BridgeSocket>): void {
    const { conn } = ws.data;
    if (!conn || !ws.data.behind || ws.data.asked) return;
    if (ws.getBufferedAmount() > BROWSER_HIGH / 4) return;
    ws.data.asked = true;
    conn.send({ t: 'snapshot' });
  }

  #close(ws: Bun.ServerWebSocket<BridgeSocket>): void {
    this.#sockets.delete(ws);
    ws.data.conn?.close();
    ws.data.conn = null;
  }
}

const NO_STORE = { 'Cache-Control': 'no-store' };

/** ~ and ~/x are taken in the home folder ($HOME), as a shell would. */
function homeRelative(path: string): string {
  const home = process.env.HOME || homedir();
  if (path === '~') return home;
  return path.startsWith('~/') ? join(home, path.slice(2)) : path;
}

/** The import plan of herdr's panes; with `only`, those panes are imported first. */
function herdrPlan(db: Db, only: ReadonlySet<string> | null): HerdrImportResponse {
  let panes: ReturnType<typeof herdrPanes>;
  try {
    panes = herdrPanes();
  } catch (error) {
    return { available: false, error: message(error), rows: [] };
  }
  const rows = only ? importHerdr(db, panes, { only }) : importHerdr(db, panes, { dryRun: true });
  return { available: true, error: null, rows: rows.map(importRowView) };
}

async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const data: unknown = await req.json();
    if (data && typeof data === 'object' && !Array.isArray(data))
      return data as Record<string, unknown>;
  } catch {
    // not JSON
  }
  throw new HostedError('expected a JSON object', 400);
}
