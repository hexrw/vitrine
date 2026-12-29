// A route of this server, run for a linked computer (docs/computers.md, "Acting from here"):
// `/api/link/relay/<the route>`, asked with its key. The gate let that request in at the level this
// computer keeps for the one asking (computer-may.ts); then the route it names is made a request of
// its own and goes the way of every other: the gate again, with every check, and the same handlers,
// which know who asks (callerOf: `computer`). There is no second way to a route that could leave a
// check out. What the route answers goes back as it is, a stream as it comes; when either end
// closes, the other does.
//
// A write carries a one-time id (ONCE_HEADER). It is run once its whole body is here, so a line cut
// in the middle of a prompt types nothing; and the same id again, within ten minutes, runs nothing
// and gets the first answer, also while the first is still at work: the other side cannot know
// whether what it sent arrived, and may ask again (send-once.ts, as for a prompt). A write that
// failed forgets its id.
import { recordComputerAction, Visits } from '../../core/computers.ts';
import type { Db } from '../../core/db.ts';
import { sessionOfPath } from '../../core/devices.ts';
import { followsOwner } from '../follow-routes.ts';
import { asRelayed, verdictOf } from '../gate.ts';
import type { RegisteredRoute } from '../route-names.ts';
import { SendOnce } from '../send-once.ts';
import {
  ONCE_HEADER,
  RELAY_PREFIX,
  RELAYED_HEADER,
  RELAYED_METHODS,
  relayTarget,
} from './paths.ts';

type Answer = Response | undefined | Promise<Response | undefined>;
/** What the handlers ask of the server that took a request (their env). */
export type RelayServer = Pick<Bun.Server<unknown>, 'port' | 'requestIP' | 'timeout' | 'upgrade'>;

/** The most of a write's body that is taken: an attached file is at most 10 MB. */
export const RELAY_BODY_MAX = 16 << 20;
/** Answers to writes kept for a repeat: how many, and how much of one. */
const KEPT_ANSWERS = 500;
const KEPT_BYTES = 32 << 10;

const NO_STORE = { 'Cache-Control': 'no-store' };
const NOT_LINKED = 'Only a linked computer asks for this, with its key.';
const NO_ONCE = 'A write over a link carries a one-time id.';
const TOO_LARGE = 'That is too large to send to another computer.';
const DONE_ALREADY = 'This was done already; its answer was not kept.';

/** A one-time id: the page's is 32 characters. */
export const isOnce = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{8,128}$/.test(value);

/** What stays here: the page's own proofs, and what is said between the two computers. */
const NOT_PASSED = ['x-vitrine-token', 'x-vitrine-board-token', ONCE_HEADER, 'content-length'];

interface Kept {
  status: number;
  headers: Headers;
  /** Null: too large, or a stream. */
  body: Uint8Array<ArrayBuffer> | null;
}
/** The route refused or failed: the same id may go again. */
class NotDone extends Error {
  constructor(readonly kept: Kept) {
    super('not done');
  }
}

export interface RelayOptions<S extends RelayServer> {
  db: Db;
  /** The gate, asked of the route as it was of the request: the refusal, or null. */
  gate: (req: Request, peer: string | null) => Response | null;
  /** Where every request the gate lets in goes. */
  route: (req: Request, server: S) => Answer;
  now?: () => number;
}

export class LinkRelay<S extends RelayServer> {
  readonly #options: RelayOptions<S>;
  readonly #now: () => number;
  readonly #once: SendOnce<Kept>;
  readonly #visits = new Visits();

  constructor(options: RelayOptions<S>) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#once = new SendOnce({ now: this.#now, max: KEPT_ANSWERS });
  }

  /** What serve.ts sends here by hand, for the gate's walk over every route (tests/gate.test.ts). */
  readonly routes: readonly RegisteredRoute[] = RELAYED_METHODS.map((method) => ({
    method,
    path: `${RELAY_PREFIX}/*`,
    before: false,
  }));

  /** The answer to a request under RELAY_PREFIX that the gate let in. */
  async answer(req: Request, server: S): Promise<Response | undefined> {
    const caller = verdictOf(req, () => null);
    const url = new URL(req.url);
    const target = relayTarget(url.pathname);
    if (caller.kind !== 'computer' || target === null) return refused(403, NOT_LINKED);
    const method = req.method.toUpperCase();
    const { computer } = caller;
    // A terminal's WebSocket, the most powerful write of all, is a line in the record as it opens.
    const socket = req.headers.get('upgrade') !== null;
    const about = { computer, method: socket ? 'WS' : method, path: target };
    if (method === 'GET') {
      const res = await this.#run(req, url, target, server, undefined);
      this.#record(about, res?.status ?? (socket ? 101 : null));
      return res && marked(res);
    }
    const once = req.headers.get(ONCE_HEADER);
    if (!isOnce(once)) return marked(refused(400, NO_ONCE));
    if (Number(req.headers.get('content-length')) > RELAY_BODY_MAX)
      return marked(refused(413, TOO_LARGE));
    const body = await req.arrayBuffer();
    if (body.byteLength > RELAY_BODY_MAX) return marked(refused(413, TOO_LARGE));
    const run = () => this.#run(req, url, target, server, body);
    // Saved every second as one types, and the same however often: nothing to keep an answer for.
    if (followsOwner(target)) return marked((await run()) ?? gone());
    /** The whole answer, for the one that did it; a repeat gets what was kept of it. */
    const mine: { whole?: Response } = {};
    const kept = await this.#once
      .run(computer, `${once}\n${method} ${target}${url.search}`, async () => {
        let status: number | null = null;
        try {
          const res = (await run()) ?? gone();
          status = res.status;
          const said = await keep(res);
          mine.whole = said.whole;
          if (status >= 400) throw new NotDone(said.kept);
          return said.kept;
        } finally {
          this.#record(about, status);
        }
      })
      .catch((error: unknown) => {
        if (error instanceof NotDone) return error.kept;
        throw error;
      });
    return marked(mine.whole ?? again(kept));
  }

  /** The route as a request of its own: the gate, then where every request goes. */
  async #run(
    req: Request,
    url: URL,
    target: string,
    server: S,
    body: ArrayBuffer | undefined,
  ): Promise<Response | undefined> {
    const at = `${url.origin}${target}${url.search}`;
    // What the gate reads is what runs: a path that would be read as another is none.
    if (new URL(at).pathname !== target) return refused(400, 'No such route.');
    const headers = new Headers(req.headers);
    for (const name of NOT_PASSED) headers.delete(name);
    const inner = new Request(at, {
      method: req.method,
      headers,
      signal: req.signal,
      ...(body === undefined || body.byteLength === 0 ? {} : { body }),
    });
    if (!asRelayed(req, inner)) return refused(403, NOT_LINKED);
    const no = this.#options.gate(inner, server.requestIP(req)?.address ?? null);
    // The handlers ask the server about the request they were given: it answers for the one it took.
    return no ?? this.#options.route(inner, serverOf(req, server));
  }

  /** A write is a line in the record; the reads of one visit to a session are one. */
  #record(
    { computer, method, path }: { computer: string; method: string; path: string },
    status: number | null,
  ): void {
    const at = this.#now();
    const sessionId = sessionOfPath(path);
    if (method === 'GET' && !this.#visits.begins(computer, sessionId, at)) return;
    try {
      recordComputerAction(this.#options.db, {
        computerId: computer,
        at,
        direction: 'in',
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

/** The server as a relayed request's handlers see it: what they ask of theirs is asked of the first. */
function serverOf<S extends RelayServer>(req: Request, server: S): S {
  const asked: RelayServer = {
    port: server.port,
    requestIP: () => server.requestIP(req),
    timeout: (_, seconds) => server.timeout(req, seconds),
    upgrade: ((_: Request, options?: { data: unknown }) =>
      server.upgrade(req, options as never)) as RelayServer['upgrade'],
  };
  return asked as S;
}

const refused = (status: 400 | 403 | 413, error: string): Response =>
  Response.json({ error }, { status, headers: NO_STORE });
/** A route that answers nothing: no write's does. */
const gone = (): Response => Response.json({ error: 'not found' }, { status: 404 });

/** Says that a route of this server answered, and not what stands before it. */
function marked(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set(RELAYED_HEADER, '1');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** An answer to pass on whole, and as much of it as a repeat gets. A stream is never waited for. */
async function keep(res: Response): Promise<{ whole: Response; kept: Kept }> {
  const { status } = res;
  const headers = new Headers(res.headers);
  const json = /^application\/json\b/.test(headers.get('content-type') ?? '');
  if (res.body !== null && !json) return { whole: res, kept: { status, headers, body: null } };
  const bytes = new Uint8Array(await res.arrayBuffer());
  return {
    whole: new Response(bytes, { status, headers }),
    kept: { status, headers, body: bytes.byteLength <= KEPT_BYTES ? bytes : null },
  };
}

const again = ({ status, headers, body }: Kept): Response =>
  body === null
    ? Response.json({ error: DONE_ALREADY }, { status: 409, headers: NO_STORE })
    : new Response(body.slice(), { status, headers });
