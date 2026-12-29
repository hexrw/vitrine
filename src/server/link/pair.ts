// Linking two computers (docs/computers.md, "Linking"), both sides of it. The one to be reached
// shows a code; on the other the person types its address and that code. Trust is given at the
// computer that gives it: the code is made by its own page, and what the other may do is its level
// there. The code is a computer's alone: a device's code links none, nor this one pairs a device
// (each has a Pairing of its own, remote/pairing.ts, with the same waits, the same constant-time
// compare and the same five minutes).
//
//   here -> there   POST /api/link/pair { code, computer, keyForYou }
//                   there: the code; then `keyForYou` is tried against this computer's address
//   there -> here   { computer, key, level, twoWay }
//
// Each side ends with a row (src/core/computers.ts), the hash of the key it is called with, and, in
// links.json, the key it calls with. `keyForYou` counts here from the moment it is sent, for that
// one try, which is answered without a session in it (`pendingFor`).
import { timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { linkAddress, loopbackLinks, readComputer } from '../../core/computer.ts';
import {
  computerBook,
  dropLinkKey,
  isKey,
  isLevel,
  isOldKey,
  keyHeader,
  type LinkedRow,
  linkedComputers,
  linkKey,
  makeKey,
  nextKey,
  raises,
  recordComputerAction,
  revokeComputer,
  saveComputer,
  saveLinkKey,
  setComputerLevel,
} from '../../core/computers.ts';
import type { Db } from '../../core/db.ts';
import { tokenHash } from '../../core/devices.ts';
import { raiseQuietly } from '../../core/inbox.ts';
import { sayHere } from '../../core/say.ts';
import type {
  Computer,
  ComputerLevel,
  LinkPairRequest,
  LinkPairResponse,
} from '../../shared/types.ts';
import { LINK_PAIR, LINK_PREFIX } from '../computer-may.ts';
import { type ComputerBook, callerOf, fromBrowser, type RemoteSwitch } from '../gate.ts';
import { ANSWER_MS, CODE_LENGTH, normalCode, Pairing } from '../remote/pairing.ts';
import { smallBody, tooMany, warnOwner } from '../remote/routes.ts';
import type { Self } from './self.ts';
import { askOther, type LinkFetch, NoAnswer, readJson } from './wire.ts';

const NO_STORE = { 'Cache-Control': 'no-store' };
/** How long the other computer may take over the code; it tries this one's address meanwhile. */
export const PAIR_MS = 20_000;
/** How long the try of the address given may take. */
export const TRY_MS = 8_000;
export const FORGET_MS = 5_000;
/** What a computer may do that was given nothing more. */
const LEAST: ComputerLevel = 'look';
/** The id the gate gives a key that is being tried: no linked computer's. */
const PENDING = 'pending:';
export const isPending = (computer: string): boolean => computer.startsWith(PENDING);

/** Why a request to link got no link, in a word for the other side, which has words of its own. */
type LinkRefusal = 'code' | 'wait' | 'self' | 'malformed' | 'way';

/** Linking did not go through: why, for the page. */
export class LinkError extends Error {
  constructor(
    readonly status: 400 | 409 | 429 | 502,
    message: string,
  ) {
    super(message);
  }
}

export interface LinkPairingOptions {
  db: Db;
  self: Self;
  /** The gate's switch: remote access, and what a linked computer holds open. */
  gate: RemoteSwitch;
  /** The links changed: the client follows them. */
  changed?: () => void;
  /** A link is over: what was heard on it goes. */
  ended?: (id: string) => void;
  /** The pages hear of a new Inbox line. */
  notify?: () => void;
  /** What the way in is called, for the Inbox's words. */
  way?: string;
  fetch?: LinkFetch;
  /** The least time an answer to a typed code takes (ANSWER_MS); tests make it short. */
  answerMs?: number;
  now?: () => number;
}

export class LinkPairing {
  readonly #options: LinkPairingOptions;
  readonly #now: () => number;
  /** The code that links a computer: never the one that pairs a device. */
  readonly code: Pairing;
  /** What the computer that links by the last code may do here: chosen as the code was made. */
  #codeLevel: ComputerLevel = LEAST;
  /** Hashes of the keys sent to a computer that has not answered yet. */
  readonly #pending = new Set<Buffer>();

  constructor(options: LinkPairingOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.code = new Pairing({ now: this.#now });
  }

  /** Whether another computer can reach this one now. */
  get reachable(): boolean {
    return this.#options.self.url() !== null;
  }

  /** A code by which a computer links that may then do this here. */
  issueCode(level: ComputerLevel = LEAST): { code: string; expiresAt: number } {
    this.#codeLevel = level;
    return this.code.issue();
  }

  /** The linked computers, and the keys being tried, as the gate looks them up. */
  book(): ComputerBook {
    const book = computerBook(this.#options.db, this.#now);
    return {
      find: (id, key) => {
        const linked = book.find(id, key);
        if (linked === null && isOldKey(this.#options.db, id, key, { now: this.#now() })) {
          this.#shut(id, OLD_KEY_USED);
          return null;
        }
        const given = Buffer.from(tokenHash(key), 'hex');
        let tried = false;
        for (const hash of this.#pending) tried = timingSafeEqual(hash, given) || tried;
        return linked ?? (tried ? { id: `${PENDING}${id}`, level: LEAST } : null);
      },
      seen: (id) => {
        if (!isPending(id)) book.seen(id);
      },
    };
  }

  /** POST /api/link/key: a new key for the one a linked computer calls with; null for none. */
  nextKey(id: string, key: string): string | null {
    const next = nextKey(this.#options.db, id, key, { now: this.#now() });
    if (next.key === null && next.why === 'many') this.#shut(id, KEYS_ASKED);
    return next.key;
  }

  // ---------------------------------------------------------------- the computer that is reached

  /** POST /api/link/pair: the code another computer's Vitrine sends. */
  async answer(c: Context): Promise<Response> {
    const started = this.#now();
    const caller = callerOf(c);
    const on = this.#options.gate.on;
    const remote = caller.kind === 'unpaired' && on !== null;
    const loopback = caller.kind === 'local' && loopbackLinks();
    if ((!remote && !loopback) || fromBrowser(c.req.raw)) {
      return this.#refuse(c, 403, 'way', NOT_THIS_WAY);
    }
    // One caller, as for a device (openRemoteApp): the last address the way in names, and the login.
    const from = remote ? ((c.req.header('x-forwarded-for') ?? '').split(',').at(-1) ?? '') : '';
    const who = remote ? `${from.trim()}|${on.login}` : 'this machine';
    const leave = this.code.enter(who);
    if (!leave) return this.#refuse(c, 429, 'wait', tooMany(1), { 'Retry-After': '1' });
    try {
      const answer = await this.#answerTo(c, who, from.trim());
      const rest = started + (this.#options.answerMs ?? ANSWER_MS) - this.#now();
      if (rest > 0) await Bun.sleep(rest);
      return answer;
    } finally {
      leave();
    }
  }

  #refuse(
    c: Context,
    status: 400 | 403 | 409 | 429,
    reason: LinkRefusal,
    error: string,
    headers: Record<string, string> = {},
  ): Response {
    return c.json({ error, reason }, status, { ...NO_STORE, ...headers });
  }

  async #answerTo(c: Context, who: string, from: string): Promise<Response> {
    const { db, self, gate, changed, way = 'the way in' } = this.#options;
    const body = (await smallBody(c)) as Partial<Record<keyof LinkPairRequest, unknown>> | null;
    const wait = Math.ceil(this.code.waitFor(who) / 1000);
    if (wait > 0) {
      return this.#refuse(c, 429, 'wait', tooMany(wait), { 'Retry-After': `${wait}` });
    }
    const other = readComputer(body?.computer);
    const code = typeof body?.code === 'string' ? body.code : '';
    if (this.code.redeem(code, who) !== 'ok' || !this.reachable) {
      return this.#refuse(c, 403, 'code', WRONG_CODE);
    }
    const level = this.#codeLevel;
    if (other === null) return this.#refuse(c, 400, 'malformed', MALFORMED);
    const me = await self.computer();
    if (other.id === me.id) return this.#refuse(c, 409, 'self', ITSELF);
    // Whether this computer reaches the other one is tried, not believed: with the key it gave.
    const back = isKey(body?.keyForYou) ? body.keyForYou : null;
    const twoWay = back !== null && other.url !== null && (await this.#reaches(me.id, other, back));
    const key = makeKey();
    const before = this.#inPlaceOf(other.id);
    this.#keep(
      { ...other, url: twoWay ? other.url : null },
      { selfId: me.id, theirKey: key, myKey: twoWay ? back : null, level },
    );
    recordComputerAction(db, {
      computerId: other.id,
      at: this.#now(),
      direction: 'in',
      method: 'POST',
      path: LINK_PAIR,
      status: 200,
    });
    gate.letBack(other.id);
    changed?.();
    const where = /^[\da-f.:]{2,45}$/i.test(from) ? `From ${from} through ${way}` : 'From here';
    this.#warn(
      other,
      `${where}, ${sayHere('with a code from Settings on this Mac')}. ${mayDo(level)}${before} If that was not you, end the link in Settings, Computers.`,
    );
    return c.json({ computer: me, key, level, twoWay } satisfies LinkPairResponse, 200, {
      ...NO_STORE,
    });
  }

  /** Whether the other computer answers at its address, to its key, as itself. */
  async #reaches(selfId: string, other: Computer, key: string): Promise<boolean> {
    try {
      const res = await askOther(`${other.url}${LINK_PREFIX}/board`, {
        fetch: this.#options.fetch,
        key: keyHeader(selfId, key),
        timeoutMs: TRY_MS,
      });
      const said = await readJson(res);
      return res.ok && readComputer((said as { computer?: unknown })?.computer)?.id === other.id;
    } catch {
      return false;
    }
  }

  /** The link as this computer keeps it: the key it calls with first, then the row. */
  #keep(
    other: Computer,
    {
      selfId,
      theirKey,
      myKey,
      level,
    }: { selfId: string; theirKey: string | null; myKey: string | null; level: ComputerLevel },
  ): void {
    if (myKey === null) dropLinkKey(other.id);
    else saveLinkKey(other.id, myKey);
    saveComputer(this.#options.db, {
      computer: other,
      selfId,
      key: theirKey,
      level,
      now: this.#now(),
    });
  }

  /**
   * The link this one ends, for its warning: a computer says its own id, and one that gives another
   * one's takes that row, whose name and address the person knows.
   */
  #inPlaceOf(id: string): string {
    const row = linkedComputers(this.#options.db).find((one) => one.id === id);
    if (!row) return '';
    return ` It takes the place of a link with ${row.name}${row.url ? ` at ${row.url}` : ''}.`;
  }

  #warn(other: Computer, body: string): void {
    const { db, notify } = this.#options;
    warnOwner(db, `A computer was linked: ${other.name}`, body, notify, 'computers');
  }

  // ---------------------------------------------------------------- the computer that reaches out

  /** Links this computer with the one at an address, by the code it shows. */
  async link(given: { url: string; code: string }): Promise<{ id: string; twoWay: boolean }> {
    const { db, self, gate, changed } = this.#options;
    const url = linkAddress(given.url);
    if (url === null) throw new LinkError(400, NO_ADDRESS);
    const code = normalCode(given.code);
    if (code.length !== CODE_LENGTH) throw new LinkError(400, NO_CODE);
    const me = await self.computer();
    if (url === me.url) throw new LinkError(400, ITSELF);
    const host = new URL(url).host;
    const keyForYou = me.url === null ? null : makeKey();
    const pending = keyForYou === null ? null : Buffer.from(tokenHash(keyForYou), 'hex');
    if (pending) this.#pending.add(pending);
    let said: LinkPairResponse;
    try {
      said = await this.#send(url, host, { code, computer: me, keyForYou });
    } finally {
      if (pending) this.#pending.delete(pending);
    }
    const other = said.computer;
    if (other.id === me.id) throw new LinkError(400, ITSELF);
    const before = this.#inPlaceOf(other.id);
    // What it may do here is this computer's own to say, on its page: nothing more than the least.
    this.#keep(
      { ...other, url },
      { selfId: me.id, theirKey: said.twoWay ? keyForYou : null, myKey: said.key, level: LEAST },
    );
    recordComputerAction(db, {
      computerId: other.id,
      at: this.#now(),
      direction: 'out',
      method: 'POST',
      path: LINK_PAIR,
      status: 200,
    });
    gate.letBack(other.id);
    changed?.();
    this.#warn(
      other,
      `At ${host}, ${sayHere('from Settings on this Mac')}. ${said.twoWay ? mayDo(LEAST) : 'It cannot reach this computer.'}${before} If that was not you, end the link in Settings, Computers.`,
    );
    return { id: other.id, twoWay: said.twoWay };
  }

  /** The request that links, and the other's answer checked; its words are never shown. */
  async #send(url: string, host: string, body: LinkPairRequest): Promise<LinkPairResponse> {
    let res: Response;
    let said: unknown;
    try {
      res = await askOther(`${url}${LINK_PAIR}`, {
        fetch: this.#options.fetch,
        method: 'POST',
        body: JSON.stringify(body),
        timeoutMs: PAIR_MS,
      });
      said = await readJson(res);
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      throw new LinkError(502, noAnswer(host, error.why));
    }
    const answer = said as Partial<Record<keyof LinkPairResponse | 'reason', unknown>> | null;
    if (!res.ok) {
      const reason = answer?.reason;
      if (reason === 'code') throw new LinkError(400, WRONG_CODE);
      if (reason === 'self') throw new LinkError(400, ITSELF);
      if (reason === 'wait') {
        const wait = Number(res.headers.get('retry-after'));
        throw new LinkError(429, tooManyHere(wait > 0 && wait <= 60 ? Math.ceil(wait) : 60));
      }
      // The gate there refuses before anything is read: another login, or none.
      throw new LinkError(502, res.status === 403 ? notByName(host) : noVitrine(host));
    }
    const computer = readComputer(answer?.computer);
    if (computer === null || !isKey(answer?.key)) throw new LinkError(502, noVitrine(host));
    return {
      computer,
      key: answer.key,
      level: isLevel(answer.level) ? answer.level : LEAST,
      twoWay: answer.twoWay === true && body.keyForYou !== null,
    };
  }

  // ---------------------------------------------------------------- what it may do here

  /**
   * What a linked computer may do here from now on; false when no such computer is linked. Given
   * less, what it holds open ends at once; given more, the Inbox says so. Who may ask for which is
   * the route's to check (computer-routes.ts).
   */
  setLevel(id: string, level: ComputerLevel): boolean {
    const { db, gate, changed, notify } = this.#options;
    const row = linkedComputers(db).find((one) => one.id === id);
    if (!row || !setComputerLevel(db, id, level)) return false;
    if (row.level === level) return true;
    if (raises(row.level, level)) {
      warnOwner(
        db,
        `A linked computer may do more here: ${row.name}`,
        `${mayDo(level)} If that was not you, end the link in Settings, Computers.`,
        notify,
        'computers',
      );
    } else {
      gate.endDevice(id);
      gate.letBack(id);
      notify?.();
    }
    changed?.();
    return true;
  }

  // ---------------------------------------------------------------- ending a link

  /**
   * Ends a link from here: here at once, then the other is told, as far as it can be. Null: there is
   * no such link; `told` false: it still counts there until it is ended there too, or 30 days pass.
   */
  async end(id: string, from: string): Promise<{ told: boolean } | null> {
    const row = linkedComputers(this.#options.db).find((one) => one.id === id);
    if (!row) return null;
    const key = linkKey(id);
    this.#over(id);
    this.#tell(row.name, from);
    return { told: await this.#sayOver(row, key) };
  }

  /**
   * Somebody called with a key that a newer one replaced a while ago (computer-keys.ts). The
   * computer it was given to has the newer one, so this is a copy: the link is shut at once, both
   * ways, and the owner told. The other computer hears of it as of any end.
   */
  #shut(id: string, why: string): void {
    const { db, notify } = this.#options;
    const row = linkedComputers(db).find((one) => one.id === id);
    if (!row) return;
    const key = linkKey(id);
    this.#over(id);
    warnOwner(
      db,
      `A link was shut: ${row.name}`,
      `${why}: somebody may have a copy of its keys. Look at that computer before you link the two again, in Settings, Computers.`,
      notify,
      'computers',
    );
    this.#sayOver(row, key).catch((error: unknown) =>
      console.error('vitrine: a linked computer was not told of the end:', error),
    );
  }

  /** Tells the other computer that the link is over, with the key it had; whether it knows. */
  async #sayOver({ id, url }: LinkedRow, key: string | null): Promise<boolean> {
    const { db, fetch } = this.#options;
    if (key === null || url === null) return false;
    const me = await this.#options.self.computer();
    let status: number | null = null;
    try {
      const res = await askOther(`${url}${LINK_PREFIX}/forget`, {
        fetch,
        method: 'POST',
        key: keyHeader(me.id, key),
        timeoutMs: FORGET_MS,
        // Said once: unheard, the link stays there, and the key to it still opens.
        ownConnection: true,
      });
      status = res.status;
      await res.body?.cancel();
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
    }
    recordComputerAction(db, {
      computerId: id,
      at: this.#now(),
      direction: 'out',
      method: 'POST',
      path: `${LINK_PREFIX}/forget`,
      status,
    });
    // 401: it had ended the link itself.
    return status === 200 || status === 401;
  }

  /** POST /api/link/forget: the other computer ended the link. */
  forgotten(id: string): void {
    const { db } = this.#options;
    const row = linkedComputers(db).find((one) => one.id === id);
    if (!row) return;
    this.#over(id);
    recordComputerAction(db, {
      computerId: id,
      at: this.#now(),
      direction: 'in',
      method: 'POST',
      path: `${LINK_PREFIX}/forget`,
      status: 200,
    });
    this.#tell(row.name, 'from that computer');
  }

  /** Its key lets it in no more, what it holds open ends, and this computer calls it no more. */
  #over(id: string): void {
    const { db, gate, changed, ended } = this.#options;
    revokeComputer(db, id, this.#now());
    gate.endDevice(id);
    ended?.(id);
    changed?.();
  }

  #tell(name: string, from: string): void {
    const { db, notify } = this.#options;
    raiseQuietly(
      db,
      {
        kind: 'remote-device',
        title: 'A link with a computer was ended',
        body: `${name}, ${from}`,
      },
      {},
      notify ? () => notify() : undefined,
    );
  }
}

// ------------------------------------------------------------------ the words

const OLD_KEY_USED = 'A key of it was used that the weekly change had replaced';
const KEYS_ASKED = 'New keys for it were asked for again and again, and none was used';

const MAY_DO: Readonly<Record<ComputerLevel, string>> = {
  look: 'It may look at the sessions on this Mac: titles and states.',
  work: 'It may work with the sessions on this Mac: read them, prompt and stop them, use their terminals. That is close to a shell on it.',
  host: 'It may work with the sessions on this Mac and start new ones. That is close to a shell on it.',
};
const mayDo = (level: ComputerLevel): string => sayHere(MAY_DO[level]);
const NOT_THIS_WAY = 'Linking is for a computer that reaches this one through remote access.';
const MALFORMED = 'The request to link does not say which computer it is.';
export const ITSELF = 'That is this same computer.';
export const NO_ADDRESS =
  'That is no address of a computer: give the one it shows in Settings, Remote access, as in https://name.example.';
export const NO_CODE = 'A code has 8 characters: type the one the other computer shows.';
export const WRONG_CODE =
  'That code does not work: it is wrong, used, or over 5 minutes old. Make a new one on the other computer: Settings, Computers, Let another computer in.';
const tooManyHere = (seconds: number) =>
  `Too many tries from this computer. Wait ${seconds} ${seconds === 1 ? 'second' : 'seconds'}, then try again.`;
const noAnswer = (host: string, why: NoAnswer['why']) =>
  why === 'certificate'
    ? `What answers at ${host} does not prove that name, so nothing was sent to it.`
    : `Nothing answered at ${host}. Is that computer on, on your private network, with its Remote access on?`;
const notByName = (host: string) =>
  `${host} refused this computer before the code was looked at: your private network names it by another login than yours, or by none, as it does a tagged machine. Sign it in to the private network as yourself, then try again.`;
const noVitrine = (host: string) =>
  `What answers at ${host} is no Vitrine that can be linked. Is the address right, and is Vitrine up to date there?`;
