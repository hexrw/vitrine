// The way to a linked computer for this computer's page (docs/computers.md, "Acting from here"):
// `/api/at/<its id>/<a route there>` is sent to that computer's relay (link/relay.ts) under this
// computer's key, and what the route there answers comes back, an event stream as it comes.
//
// It is the owner's, reads too: a Claude Code session is refused before anything is sent
// (owner-table.ts), and so are an outside caller and a command. A paired device reaches there what
// it may use here, by the same lists (mac-only.ts), and the other computer is told that it is one.
// What the other computer lets this one do is its own to say, by its level.
//
// Only what a route reads goes across, by name: no cookie, no token, nothing of the page. Only what
// a page reads comes back, by name, and none of it runs as this site: the other computer may be the
// one that was broken into.
//
// A write has a one-time id, the page's or one made here. When the answer does not come, the page is
// told whether what it sent may have arrived (AtFailure): it may then send it again under that id,
// and it is not done twice.
import type { Context, Hono } from 'hono';
import { isComputerId, knownComputerId } from '../../core/computer.ts';
import {
  keyHeader,
  type LinkedRow,
  linkedComputers,
  linkKey,
  recordComputerAction,
  Visits,
} from '../../core/computers.ts';
import type { Db } from '../../core/db.ts';
import { sessionOfPath } from '../../core/devices.ts';
import type { AtFailure } from '../../shared/types.ts';
import { relayReach } from '../computer-may.ts';
import { followsOwner } from '../follow-routes.ts';
import { answerWhileOn, callerOf, heldAnswer, type RemoteSwitch, refusalFor } from '../gate.ts';
import type { LinkClient } from './client.ts';
import {
  AT_PREFIX,
  atTarget,
  FOR_HEADER,
  LINK_PREFIX,
  ONCE_HEADER,
  RELAY_PREFIX,
  RELAYED_HEADER,
  RELAYED_METHODS,
} from './paths.ts';
import { isOnce, RELAY_BODY_MAX } from './relay.ts';
import { askOther, type LinkFetch, NoAnswer } from './wire.ts';

/** How long until the other computer's answer begins; a stream may then last. */
export const READ_MS = 30_000;
export const WRITE_MS = 60_000;
/** How long it may take to say that it is there, asked before a write while its line is not live. */
const THERE_MS = 5_000;
/** The link is this computer's, not the way in's: it stands also while remote access is off. */
const DIRECT = { direct: true };

/** What of a page's request a route reads. */
const SENT = [
  'accept',
  'content-type',
  'if-none-match',
  'if-range',
  'last-event-id',
  'range',
  'x-vitrine-name',
];
/** What of an answer a page reads; a length only where nothing was unpacked on the way. */
const PASSED = [
  'accept-ranges',
  'content-disposition',
  'content-range',
  'content-type',
  'etag',
  'last-modified',
  'retry-after',
];

export interface LinkDoorOptions {
  db: Db;
  /** The gate's switch: what is held open ends with the link. */
  gate: RemoteSwitch;
  client: Pick<LinkClient, 'view'>;
  fetch?: LinkFetch;
  now?: () => number;
  /** Tests make them short. */
  readMs?: number;
  writeMs?: number;
}

type Failure = AtFailure['at']['why'];
/** Never 403: a page then asks for a new terminal token and sends again. */
const STATUS: Readonly<Record<Failure, 404 | 409 | 502>> = {
  unlinked: 404,
  inward: 409,
  refused: 409,
  level: 409,
  never: 409,
  away: 502,
  unknown: 502,
};

export class LinkDoor {
  readonly #options: LinkDoorOptions;
  readonly #now: () => number;
  readonly #visits = new Visits();

  constructor(options: LinkDoorOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** Each method by itself: no table asks for a route that answers them all. */
  routes(app: Hono): void {
    app.on([...RELAYED_METHODS], `${AT_PREFIX}/:computer/*`, (c) => this.#answer(c));
  }

  async #answer(c: Context): Promise<Response> {
    const caller = callerOf(c);
    const url = new URL(c.req.url);
    const to = atTarget(url.pathname);
    const method = c.req.method === 'HEAD' ? 'GET' : c.req.method.toUpperCase();
    const read = method === 'GET';
    if (!(caller.kind === 'device' || (caller.kind === 'local' && fromPage(c, read)))) {
      return c.json({ error: refusalFor(caller, PAGE_ONLY) }, 403);
    }
    if (to === null || !isComputerId(to.computer)) return c.json({ error: 'not found' }, 404);
    const reach = relayReach(method, to.path);
    if (reach === null) return c.json({ error: 'not found' }, 404);
    const given = c.req.header(ONCE_HEADER);
    if (given !== undefined && !isOnce(given)) return c.json({ error: NO_ONCE }, 400);
    const once = read ? null : (given ?? crypto.randomUUID());
    const { db, client } = this.#options;
    const row = linkedComputers(db).find((one) => one.id === to.computer);
    const fail = (why: Failure) => failed(why, row?.name ?? null, to.computer, once);
    if (!row) return fail('unlinked');
    if (reach === 'never') return fail('never');
    if (row.url === null) return fail('inward');
    const selfId = knownComputerId();
    const key = linkKey(row.id);
    if (selfId === null || key === null) return fail('refused');

    // A slow answer and a quiet stream are both waited for: the times below are this route's own.
    (c.env as { timeout?: (req: Request, seconds: number) => void }).timeout?.(c.req.raw, 0);
    let body: ArrayBuffer | undefined;
    if (!read) {
      const declared = Number(c.req.header('content-length'));
      if (declared <= RELAY_BODY_MAX || Number.isNaN(declared)) body = await c.req.arrayBuffer();
      if (body === undefined || body.byteLength > RELAY_BODY_MAX) {
        return c.json({ error: TOO_LARGE }, 413);
      }
    }
    const headers: Record<string, string> = {
      ...(once === null ? {} : { [ONCE_HEADER]: once }),
      ...(caller.kind === 'device' ? { [FOR_HEADER]: 'device' } : {}),
    };
    for (const name of SENT) {
      const value = c.req.header(name);
      if (value !== undefined) headers[name] = value;
    }
    const authorization = keyHeader(selfId, key);
    // While its line is not live, a write is not sent on trust: a computer that is off would leave
    // the page not knowing whether it arrived.
    if (!read && client.view(row.id).state !== 'live' && !(await this.#there(row, authorization))) {
      return fail('away');
    }
    return this.#send(row, authorization, {
      path: `${to.path}${url.search}`,
      about: to.path,
      method,
      headers,
      body,
      // A page that closes lets go of what it reads; what it sent still arrives.
      signal: read ? c.req.raw.signal : undefined,
      fail,
    });
  }

  /** Whether the other computer answers now, whatever it says. */
  async #there(row: LinkedRow, key: string): Promise<boolean> {
    try {
      const res = await askOther(`${row.url}${LINK_PREFIX}/board`, {
        fetch: this.#options.fetch,
        key,
        timeoutMs: THERE_MS,
      });
      await res.body?.cancel();
      return true;
    } catch (error) {
      if (error instanceof NoAnswer) return false;
      throw error;
    }
  }

  async #send(
    row: LinkedRow,
    key: string,
    {
      path,
      about,
      method,
      headers,
      body,
      signal,
      fail,
    }: {
      path: string;
      about: string;
      method: string;
      headers: Record<string, string>;
      body: ArrayBuffer | undefined;
      signal: AbortSignal | undefined;
      fail: (why: Failure) => Response;
    },
  ): Promise<Response> {
    const { gate, fetch, readMs = READ_MS, writeMs = WRITE_MS } = this.#options;
    const read = method === 'GET';
    let status: number | null = null;
    try {
      const res = await answerWhileOn(
        gate,
        row.id,
        askOther(`${row.url}${RELAY_PREFIX}${path}`, {
          fetch,
          method,
          key,
          headers,
          body: body === undefined || body.byteLength === 0 ? undefined : body,
          timeoutMs: read ? readMs : writeMs,
          signal,
        }),
        DIRECT,
      );
      // The link was ended here meanwhile.
      if (!res) return fail(read ? 'unlinked' : 'unknown');
      status = res.status;
      if (res.headers.get(RELAYED_HEADER) !== null) {
        return heldAnswer(gate, row.id, passed(res, about), DIRECT);
      }
      // No route's answer: its gate's, or that of what stands before it.
      res.body?.cancel().catch(() => {});
      return fail(whyOf(status, read));
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      return fail(read || !error.sent ? 'away' : 'unknown');
    } finally {
      this.#record(row.id, method, about, status);
    }
  }

  /** As the other computer's relay records it: a write is a line, the reads of a visit are one. */
  #record(computer: string, method: string, path: string, status: number | null): void {
    const at = this.#now();
    const sessionId = sessionOfPath(path);
    if (method === 'GET' ? !this.#visits.begins(computer, sessionId, at) : followsOwner(path)) {
      return;
    }
    try {
      recordComputerAction(this.#options.db, {
        computerId: computer,
        at,
        direction: 'out',
        method,
        path: path.slice(0, 500),
        sessionId,
        status,
      });
    } catch (error) {
      console.error(error);
    }
  }
}

/** This board's page here: its own request, or for a read a file it opened in a tab. */
function fromPage(c: Context, read: boolean): boolean {
  const site = c.req.header('sec-fetch-site');
  return site === 'same-origin' || (read && site === 'none');
}

/** What it means that the other computer answered with this status, and not a route of it. */
function whyOf(status: number, read: boolean): Failure {
  if (status === 401 || status === 421) return 'refused';
  if (status === 403) return 'level';
  // A proxy says so whose server is gone, or went while it was at work.
  return read || status < 500 ? 'away' : 'unknown';
}

/** A route's answer there, for a page here: what a page reads of it, and nothing that could act. */
function passed(res: Response, path: string): Response {
  const headers = new Headers();
  for (const name of PASSED) {
    const value = res.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const length = res.headers.get('content-length');
  if (length !== null && res.headers.get('content-encoding') === null) {
    headers.set('Content-Length', length);
  }
  const file = path.startsWith('/files/') && res.ok;
  headers.set('Cache-Control', file ? 'private, max-age=3600' : 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Accel-Buffering', 'no');
  const type = (headers.get('content-type') ?? '').toLowerCase();
  // As stored pages are sent here (sendStored, app.ts): they may run their scripts, never as this
  // site. Any other kind of document runs nothing. A PDF's viewer does not open in a sandbox.
  if (file && /^(text\/html|image\/svg\+xml)\b/.test(type)) {
    headers.set('Content-Security-Policy', 'sandbox allow-scripts');
  } else if (!/^application\/pdf\b/.test(type)) {
    headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
  }
  const bodyless = res.status === 204 || res.status === 304;
  return new Response(bodyless ? null : res.body, { status: res.status, headers });
}

// ------------------------------------------------------------------ the words

const PAGE_ONLY = 'A linked computer is asked only by Vitrine’s own page on this Mac.';
const NO_ONCE = 'X-Vitrine-Once: 8 to 128 letters, digits, - or _';
const TOO_LARGE = 'That is too large to send to another computer.';

const WORDS: Readonly<Record<Failure, (name: string) => string>> = {
  unlinked: () => 'No such linked computer.',
  inward: (name) =>
    `This computer cannot reach ${name}: turn on its Remote access, then link again.`,
  refused: (name) => `${name} no longer lets this computer in: link the two again.`,
  level: (name) =>
    `${name} does not let this computer do that. It is allowed there, in Settings, Computers.`,
  never: (name) => `That is done on ${name} itself.`,
  away: (name) => `${name} cannot be reached now. Nothing was done.`,
  unknown: (name) =>
    `${name} did not answer: it is not known whether this arrived. Sent again as it is, it is not done twice.`,
};

function failed(
  why: Failure,
  name: string | null,
  computer: string,
  once: string | null,
): Response {
  return Response.json(
    { error: WORDS[why](name ?? 'It'), at: { computer, why, once } } satisfies AtFailure,
    { status: STATUS[why], headers: { 'Cache-Control': 'no-store' } },
  );
}
