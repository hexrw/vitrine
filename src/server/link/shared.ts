// The person's arrangements over a link (docs/computers.md, "The same on every computer"): when a
// row here is found changed, the linked computers this one may work on are given it and asked for
// theirs in the same request, and those that listen here are told to ask. The rows and who wins are
// src/core/shared-rows.ts's.
//
// Both ways only with a computer that may work here, by the level THIS computer keeps for it: with
// one that may only look, nothing is sent, taken or told, whoever asks. What the other one says
// this computer may do there (`mayWorkOn`) is its own word: it spares a request that would be
// refused, and allows nothing.
//
//   found    at once after something here said that anything changed, else within ten seconds: a
//            command in a terminal writes to the store by itself
//   asked    by whichever reaches the other; both do when both can
//
// With no computer linked nothing here runs: no timer, no read.
import { computerId } from '../../core/computer.ts';
import { linkedComputers, recordComputerAction } from '../../core/computers.ts';
import { type Db, storeVersion } from '../../core/db.ts';
import {
  forgetPlace,
  placeOf,
  ROWS_MAX,
  reconcile,
  rowsAfter,
  setPlace,
  takeRows,
  topSeq,
} from '../../core/shared-rows.ts';
import { part } from '../../core/timed.ts';
import type { ComputerLevel, LinkSharedRequest, LinkSharedResponse } from '../../shared/types.ts';
import type { ChangeHub } from '../app.ts';
import type { LinkClient } from './client.ts';
import { LINK_PREFIX } from './paths.ts';
import { NoAnswer, readJson } from './wire.ts';

export const SHARED_PATH = `${LINK_PREFIX}/shared`;
/** How often the store is looked at for what another process changed. */
export const FIND_EVERY_MS = 10_000;
/** However often something changes, it is looked at no more than this often. */
const FIND_AGAIN_MS = 1_000;
const EXCHANGE_MS = 15_000;
/** The most requests of one exchange; what is left comes with the next. */
const TURNS_MAX = 50;
/** The most of one message that is read, either way: rowsAfter sends about 1 MB at most. */
export const SHARED_MAX = 4 * 1024 * 1024;

const place = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
/** The rows of a message; null when it has none, or more than one ever sends. */
const rowsOf = (value: unknown): unknown[] | null =>
  Array.isArray(value) && value.length <= ROWS_MAX ? value : null;

/** What came is an exchange's request; null when it is none. */
export function readRequest(value: unknown): LinkSharedRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const rows = rowsOf(v.rows);
  if (rows === null) return null;
  return {
    have: place(v.have),
    from: place(v.from),
    to: place(v.to),
    rows: rows as LinkSharedRequest['rows'],
  };
}

export interface LinkSharedOptions {
  db: Db;
  hub: Pick<ChangeHub, 'notify' | 'onChange'>;
  client: Pick<LinkClient, 'request' | 'mayWorkOn'>;
  /** This computer's id; tests run two in one process. */
  self?: () => string;
  now?: () => number;
  /** Tests make it short. */
  everyMs?: number;
}

export class LinkShared {
  readonly #options: LinkSharedOptions;
  readonly #now: () => number;
  readonly #told = new Set<{ computer: string; tell: (to: number) => void }>();
  /** The exchanges that run, and whether another one is wanted after it. */
  readonly #running = new Map<string, { again: boolean }>();
  /** When the last exchange with each was over. */
  readonly #ended = new Map<string, number>();
  #finding: ReturnType<typeof setInterval> | null = null;
  #soon: ReturnType<typeof setTimeout> | null = null;
  #stopHearing: (() => void) | null = null;
  #version: string | null = null;
  #stopped = false;

  constructor(options: LinkSharedOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** Runs while a computer is linked; asked at the start and whenever a link came, went or changed. */
  follow(): void {
    const linked = this.#stopped ? [] : linkedComputers(this.#options.db);
    if (linked.length === 0) {
      this.#rest();
      return;
    }
    // One that may do more here than before is heard from the start (placeOf).
    for (const { id } of linked) void this.exchange(id);
    if (this.#finding !== null) return;
    const { hub, everyMs = FIND_EVERY_MS } = this.#options;
    this.#finding = setInterval(() => this.find(), everyMs);
    this.#stopHearing = hub.onChange(() => {
      this.#soon ??= setTimeout(
        () => {
          this.#soon = null;
          this.find();
        },
        Math.min(FIND_AGAIN_MS, everyMs),
      );
    });
    this.find();
  }

  stop(): void {
    this.#stopped = true;
    this.#rest();
  }

  #rest(): void {
    if (this.#finding) clearInterval(this.#finding);
    if (this.#soon) clearTimeout(this.#soon);
    this.#stopHearing?.();
    this.#finding = null;
    this.#soon = null;
    this.#stopHearing = null;
    this.#version = null;
  }

  get idle(): boolean {
    return this.#finding === null && this.#soon === null && this.#running.size === 0;
  }

  /** Tells a computer the place of the last row here whenever it moves on, while it may have it. */
  listen(computer: string, tell: (to: number) => void): () => void {
    const one = { computer, tell };
    this.#told.add(one);
    return () => this.#told.delete(one);
  }

  /** Looks for what was changed here, and passes it on. */
  find(): void {
    try {
      if (this.#changed()) this.#passOn();
    } catch (error) {
      console.error('vitrine: what is the same on every computer could not be looked at:', error);
    }
  }

  #changed(): boolean {
    const { db, self = computerId } = this.#options;
    if (storeVersion(db) === this.#version) return false;
    const found = part('shared rows', () => reconcile(db, self(), this.#now()));
    this.#version = storeVersion(db);
    return found > 0;
  }

  /** `but`: the computer the rows came from, which has them. */
  #passOn(but: string | null = null): void {
    const { db, client } = this.#options;
    const to = topSeq(db);
    for (const { computer, tell } of [...this.#told]) {
      if (this.#levelHere(computer) !== null) tell(to);
    }
    for (const { id } of linkedComputers(db)) {
      if (id !== but && client.mayWorkOn(id)) void this.exchange(id);
    }
  }

  /** Rows of another computer were taken here: the pages ask again. */
  #took(from: string): void {
    this.#version = storeVersion(this.#options.db);
    this.#options.hub.notify();
    this.#passOn(from);
  }

  // ------------------------------------------------------------------- asked by the other one

  /**
   * Answers a computer: takes its rows, gives those it does not have. Null: it may not work here
   * (any more), and nothing was taken.
   */
  answer(computer: string, asked: LinkSharedRequest): LinkSharedResponse | null {
    const { db } = this.#options;
    const level = this.#levelHere(computer);
    if (level === null) return null;
    const now = this.#now();
    if (this.#changed()) this.#passOn(computer);
    const { got } = placeOf(db, computer, level);
    const taken = takeRows(db, asked.rows, { now });
    // Rows that begin past what is had here would leave a hole: it is told, and sends them again.
    const have = asked.from <= got ? Math.max(got, asked.to) : got;
    setPlace(db, computer, { got: have, sent: asked.have }, level);
    const { rows, to, more } = rowsAfter(db, asked.have);
    if (taken > 0) {
      this.#record(computer, 'in', 200);
      this.#took(computer);
    }
    const same = new Set(asked.rows.map((r) => `${r?.kind} ${r?.key} ${r?.at} ${r?.n} ${r?.by}`));
    const others = rows.filter((r) => !same.has(`${r.kind} ${r.key} ${r.at} ${r.n} ${r.by}`));
    return { have, took: taken, to, more, rows: others };
  }

  // ----------------------------------------------------------------------- asking the other one

  /** That computer has rows up to a place: asked for unless they are here. */
  heard(computer: string, to: number): void {
    const level = this.#levelHere(computer);
    if (level !== null && placeOf(this.#options.db, computer, level).got < to) {
      void this.exchange(computer);
    }
  }

  /** What it may do here, as this computer keeps it; null: too little for any of this, or nothing. */
  #levelHere(computer: string): ComputerLevel | null {
    const row = linkedComputers(this.#options.db).find((one) => one.id === computer);
    return row?.level === 'work' || row?.level === 'host' ? row.level : null;
  }

  /**
   * Gives a computer the rows it does not have and takes those it has, until neither has more; and
   * begins that no more than once in FIND_AGAIN_MS, however often it says that it has some.
   */
  async exchange(computer: string): Promise<void> {
    if (this.#stopped || this.#levelHere(computer) === null) return;
    if (!this.#options.client.mayWorkOn(computer)) return;
    const running = this.#running.get(computer);
    if (running) {
      running.again = true;
      return;
    }
    const mine = { again: true };
    this.#running.set(computer, mine);
    try {
      const { everyMs = FIND_EVERY_MS } = this.#options;
      const rest =
        Math.min(FIND_AGAIN_MS, everyMs) -
        (performance.now() - (this.#ended.get(computer) ?? -Infinity));
      if (rest > 0) await Bun.sleep(rest);
      for (let turn = 0; mine.again && turn < TURNS_MAX && !this.#stopped; turn++) {
        mine.again = false;
        if (await this.#turn(computer)) mine.again = true;
      }
    } catch (error) {
      // It is asked again when its line is open again, or something changes.
      if (!(error instanceof NoAnswer)) {
        console.error('vitrine: a linked computer’s shared rows:', error);
      }
    } finally {
      this.#running.delete(computer);
      this.#ended.set(computer, performance.now());
    }
  }

  /** One request and its answer; whether there is more, either way. */
  async #turn(computer: string): Promise<boolean> {
    const { db, client } = this.#options;
    const level = this.#levelHere(computer);
    if (level === null) return false;
    this.#changed();
    const before = placeOf(db, computer, level);
    const mine = rowsAfter(db, before.sent);
    const res = await client.request(computer, 'shared', EXCHANGE_MS, {
      have: before.got,
      from: before.sent,
      to: mine.to,
      rows: mine.rows,
    } satisfies LinkSharedRequest);
    if (res === null || !res.ok) {
      // It may do less there now, or that one is older: nothing is lost, its line says when.
      await res?.body?.cancel().catch(() => {});
      return false;
    }
    const said = (await readJson(res, { max: SHARED_MAX })) as Record<string, unknown> | null;
    const rows = rowsOf(said?.rows);
    // The link may have ended meanwhile, or the level changed.
    if (said === null || rows === null) return false;
    if (this.#stopped || this.#levelHere(computer) !== level) return false;
    const now = this.#now();
    const taken = takeRows(db, rows, { now });
    const after = { got: place(said.to), sent: place(said.have) };
    if (after.got !== before.got || after.sent !== before.sent) {
      setPlace(db, computer, after, level);
    }
    if (taken > 0 || place(said.took) > 0) this.#record(computer, 'out', res.status);
    if (taken > 0) this.#took(computer);
    const moved = after.got !== before.got || after.sent !== before.sent;
    return moved && (said.more === true || after.sent < topSeq(db));
  }

  /** The link is over. */
  forget(computer: string): void {
    forgetPlace(this.#options.db, computer);
    this.#ended.delete(computer);
  }

  #record(computerId: string, direction: 'in' | 'out', status: number): void {
    const at = this.#now();
    const said = { computerId, at, direction, method: 'POST', path: SHARED_PATH, status };
    recordComputerAction(this.#options.db, said);
  }
}
