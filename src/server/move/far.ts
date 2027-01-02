// What the computer a session leaves asks of the one it goes to, over their link and with its key
// (docs/computers.md, "Moving a session"). Every answer is read by words.ts. What goes wrong is one
// of two things, and the steps of a move treat them apart: the other computer cannot be reached
// (`unreachable`: it is asked again), or it answered and said no.
import { knownComputerId } from '../../core/computer.ts';
import {
  keyHeader,
  type LinkedRow,
  linkedComputers,
  linkKey,
  recordComputerAction,
} from '../../core/computers.ts';
import type { Db } from '../../core/db.ts';
import { askOther, type LinkFetch, NoAnswer, readJson } from '../link/wire.ts';
import {
  type FactsAsk,
  type FactsSaid,
  LINK_MOVES,
  type MoveSaid,
  type OpenAsk,
  readFactsSaid,
  readMoveSaid,
} from './words.ts';

export class FarError extends Error {
  constructor(
    message: string,
    readonly unreachable: boolean,
    /** What it answered with; null: nothing. */
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

/** Looking at a repository and a disk there. */
const FACTS_MS = 60_000;
const ASK_MS = 20_000;
/** One piece, on a slow line too. */
const PIECE_MS = 120_000;

interface Asked {
  json?: object;
  bytes?: ArrayBuffer;
  timeoutMs?: number;
  /** The session, for the record of what crossed the link; none: a question asked over and over. */
  about?: string;
}

export class Far {
  readonly #db: Db;
  readonly #fetch: LinkFetch | undefined;

  constructor(db: Db, fetch?: LinkFetch) {
    this.#db = db;
    this.#fetch = fetch;
  }

  /** The linked computer; a FarError in words when there is none that can be asked. */
  link(id: string): LinkedRow & { url: string } {
    const row = linkedComputers(this.#db).find((one) => one.id === id);
    if (!row) throw new FarError('No such linked computer.', false, 404);
    const { url, name } = row;
    if (url === null) {
      throw new FarError(
        `This computer cannot reach ${name}: turn on its Remote access, then link again.`,
        false,
      );
    }
    return { ...row, url };
  }

  async facts(id: string, ask: FactsAsk): Promise<FactsSaid> {
    const { name } = this.link(id);
    const said = await this.#ask(id, 'POST', '/facts', { json: ask, timeoutMs: FACTS_MS });
    const facts = readFactsSaid(said, name);
    if (facts === null) throw notRead(name);
    return facts;
  }

  open = (id: string, ask: OpenAsk) =>
    this.#move(id, 'POST', '', { json: ask, about: ask.session });
  said = (id: string, move: string) => this.#move(id, 'GET', `/${move}`);
  /** One piece of a part, from byte `at` on. */
  put = (id: string, move: string, part: string, at: number, bytes: ArrayBuffer) =>
    this.#move(id, 'PUT', `/${move}/parts/${encodeURIComponent(part)}?at=${at}`, {
      bytes,
      timeoutMs: PIECE_MS,
    });
  unpack = (id: string, move: string, about: string) =>
    this.#move(id, 'POST', `/${move}/unpack`, { json: {}, about });
  start = (id: string, move: string, about: string) =>
    this.#move(id, 'POST', `/${move}/start`, { json: {}, about });
  /** The signpost stands here: what was sent is not needed any more. */
  arrived = (id: string, move: string, about: string) =>
    this.#move(id, 'POST', `/${move}/arrived`, { json: {}, about });
  /** It is off. `count`: how often the copy here has moved, the higher one being the true one. */
  cancel = (id: string, move: string, count: number, about: string) =>
    this.#move(id, 'POST', `/${move}/cancel`, { json: { count }, about });

  async #move(id: string, method: string, path: string, asked: Asked = {}): Promise<MoveSaid> {
    const said = readMoveSaid(await this.#ask(id, method, path, asked));
    if (said === null) throw notRead(this.link(id).name);
    return said;
  }

  async #ask(id: string, method: string, path: string, asked: Asked): Promise<unknown> {
    const { url, name } = this.link(id);
    const selfId = knownComputerId();
    const key = linkKey(id);
    if (selfId === null || key === null) throw noLonger(name);
    const { json, bytes, timeoutMs = ASK_MS, about } = asked;
    let status: number | null = null;
    try {
      const res = await askOther(`${url}${LINK_MOVES}${path}`, {
        method,
        key: keyHeader(selfId, key),
        fetch: this.#fetch,
        timeoutMs,
        // Each step finds what was done of it (in.ts), since it is asked again after any failure.
        repeatable: true,
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
        ...(bytes === undefined
          ? {}
          : { body: bytes, headers: { 'Content-Type': 'application/octet-stream' } }),
      });
      status = res.status;
      const answer = await readJson(res, { timeoutMs: ASK_MS });
      if (res.ok) return answer;
      const error = (answer as { error?: unknown } | null)?.error;
      if (typeof error === 'string') throw new FarError(error.slice(0, 500), false, status);
      if (status === 401 || status === 421) throw noLonger(name);
      if (status === 403) {
        throw new FarError(
          `${name} does not take sessions from this computer: raise its level to Host there, in Settings, Computers, What it may do here`,
          false,
          status,
        );
      }
      // Its gate's words, or those of a proxy whose server is gone or is starting again.
      throw new FarError(`${name} answered ${status}`, status >= 500, status);
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      throw new FarError(`${name} cannot be reached now`, true);
    } finally {
      if (about !== undefined) {
        const plain = path.split('?')[0] ?? '';
        recordComputerAction(this.#db, {
          computerId: id,
          at: Date.now(),
          direction: 'out',
          method,
          path: `${LINK_MOVES}${plain}`,
          sessionId: about,
          status,
        });
      }
    }
  }
}

const noLonger = (name: string) =>
  new FarError(`${name} no longer lets this computer in: link the two again.`, false, 401);
const notRead = (name: string) =>
  new FarError(`What ${name} answers cannot be read: update Vitrine on both.`, false);
