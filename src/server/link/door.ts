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
import {
  answerWhileOn,
  type Caller,
  callerOf,
  heldAnswer,
  type RemoteSwitch,
  refusalFor,
} from '../gate.ts';
import type { LinkClient } from './client.ts';
import { FarTerminal } from './far-terminal.ts';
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
/** The most of a JSON answer that is read here before it is sent on. */
const JSON_MAX = 64 * 1024 * 1024;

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
  client: Pick<LinkClient, 'stands'>;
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
    const { client } = this.#options;
    const { row, authorization, why } = this.#way(to.computer);
    const fail = (because: Failure) => failed(because, row?.name ?? null, to.computer, once);
    if (reach === 'never' && row) return fail('never');
    if (why !== null) return fail(why);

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
    // While its line does not stand, a write is not sent on trust: a computer that is off would
    // leave the page not knowing whether it arrived.
    if (!read && !client.stands(row.id) && !(await this.#there(row, authorization))) {
      return fail('away');
    }
    return this.#send(row, authorization, {
      path: `${to.path}${queryOf(url)}`,
      about: to.path,
      method,
      headers,
      body,
      // A page that closes lets go of what it reads; what it sent still arrives.
      signal: read ? c.req.raw.signal : undefined,
      fail,
    });
  }

  /** How a linked computer is asked now, or why it cannot be. */
  #way(
    id: string,
  ):
    | { row: LinkedRow; authorization: string; why: null }
    | { row: LinkedRow | undefined; authorization: null; why: Failure } {
    const row = linkedComputers(this.#options.db).find((one) => one.id === id);
    const cannot = (why: Failure) => ({ row, authorization: null, why });
    if (!row) return cannot('unlinked');
    if (row.url === null) return cannot('inward');
    const selfId = knownComputerId();
    const key = linkKey(id);
    if (selfId === null || key === null) return cannot('refused');
    return { row, authorization: keyHeader(selfId, key), why: null };
  }

  /**
   * A terminal there, for a page here whose request passed the bridge's checks and the owner's
   * (terminals.ts): what its WebSocket is relayed by, or why there is none.
   */
  terminal(req: Request, caller: Caller): FarTerminal | Response {
    const url = new URL(req.url);
    const to = atTarget(url.pathname);
    if (to === null || (caller.kind !== 'local' && caller.kind !== 'device')) {
      return Response.json({ error: refusalFor(caller, PAGE_ONLY) }, { status: 403 });
    }
    const { row, authorization, why } = this.#way(to.computer);
    if (why !== null) return failed(why, row?.name ?? null, to.computer, null);
    const asked = new URLSearchParams();
    // The page's terminal token stays here.
    for (const name of ['cols', 'rows', 'wake']) {
      const value = url.searchParams.get(name);
      if (value !== null) asked.set(name, value);
    }
    const there = `${row.url}${RELAY_PREFIX}${to.path}`;
    const { gate } = this.#options;
    return new FarTerminal({
      url: `${there.replace(/^http/, 'ws')}?${asked}`,
      headers: {
        Authorization: authorization,
        ...(caller.kind === 'device' ? { [FOR_HEADER]: 'device' } : {}),
      },
      hold: (end) => {
        const link = gate.hold(row.id, () => end('the link was ended'), DIRECT);
        const way =
          caller.kind === 'device'
            ? gate.hold(caller.device, () => end('remote access ended'))
            : () => {};
        return () => {
          link();
          way();
        };
      },
      opened: () => this.#record(row.id, 'WS', to.path, 101),
      why: async () => {
        const because = await this.#whyNot(there, authorization);
        return because === null
          ? `${row.name} could not open the terminal.`
          : WORDS[because](row.name);
      },
    });
  }

  /** Why a terminal there did not open: asked again as a plain request, which says it. */
  async #whyNot(there: string, key: string): Promise<Failure | null> {
    try {
      const { fetch } = this.#options;
      const res = await askOther(there, { fetch, key, timeoutMs: THERE_MS });
      await res.body?.cancel();
      return res.headers.get(RELAYED_HEADER) === null ? whyOf(res.status, true) : null;
    } catch (error) {
      if (error instanceof NoAnswer) return 'away';
      throw error;
    }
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
          // By its one-time id; a draft or a read mark is the same however often.
          repeatable: true,
          signal,
        }),
        DIRECT,
      );
      // The link was ended here meanwhile.
      if (!res) return fail(read ? 'unlinked' : 'unknown');
      status = res.status;
      if (res.headers.get(RELAYED_HEADER) !== null) {
        if (!res.body || !isJson(res, about)) {
          return heldAnswer(gate, row.id, passed(res, about), DIRECT);
        }
        const whole = await this.#readWhole(row.id, res.body);
        if (typeof whole !== 'string') return passed(res, about, whole);
        return fail(read ? (whole === 'ended' ? 'unlinked' : 'away') : 'unknown');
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

  /**
   * A JSON answer's body, read whole while the link stands, then sent in one piece. It is not wrapped
   * in a stream that ends with the link: with such answers among them Bun 1.3.14 can crash the whole
   * server as a page hangs up (sentWhileOn in gate.ts). 'broken': the line broke under it, or it is
   * larger than any answer of a route.
   */
  async #readWhole(
    computer: string,
    body: ReadableStream<Uint8Array>,
  ): Promise<Uint8Array<ArrayBuffer> | 'ended' | 'broken'> {
    const reader = body.getReader();
    let ended = false;
    const stop = () => reader.cancel().catch(() => {});
    const release = this.#options.gate.hold(
      computer,
      () => {
        ended = true;
        stop();
      },
      DIRECT,
    );
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (ended) return 'ended';
        if (done) return new Uint8Array(Buffer.concat(chunks));
        size += value.byteLength;
        if (size > JSON_MAX) {
          stop();
          return 'broken';
        }
        chunks.push(value);
      }
    } catch {
      return ended ? 'ended' : 'broken';
    } finally {
      release();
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

/** A request's query as it goes across: without a terminal token, which stays here. */
function queryOf(url: URL): string {
  if (!url.searchParams.has('token')) return url.search;
  const query = new URLSearchParams(url.searchParams);
  query.delete('token');
  return query.size === 0 ? '' : `?${query}`;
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

/** What a route there says in JSON; a stored file is sent as it comes, whatever is in it. */
const isJson = (res: Response, path: string): boolean =>
  !path.startsWith('/files/') &&
  /^application\/json\b/i.test(res.headers.get('content-type') ?? '');

/** A route's answer there, for a page here: what a page reads of it, and nothing that could act. */
function passed(res: Response, path: string, body: Bun.BodyInit | null = res.body): Response {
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
  return new Response(bodyless ? null : body, { status: res.status, headers });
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
