// Pairing a device by a code typed on it (docs/remote.md, "Pairing"). The Mac shows the code; the
// device, which reaches the pairing screen through the way in without a cookie (the gate's check
// 7 lets it reach POST /api/remote/pair and nothing else of the API), types it. The rules, and
// where each is kept:
//
//   8 characters from CODE_ALPHABET (no 0/O, 1/I/L, 2/Z, 5/S, 8/B, U)   makeCode
//   kept in memory only, as its SHA-256; one live code, a new one replaces it   Pairing
//   5 minutes, usable once                                                Pairing.redeem
//   every answer does the same work: the given code is hashed whole and    Pairing.redeem
//   compared in constant time with the live hash (or a stand-in when none),
//   so neither a prefix nor the code's state changes the time taken
//   each caller's tries are its own: after FREE_TRIES it waits between      Pairing.waitFor
//   tries, longer each time, whether a code is live or not; no try of one
//   caller costs another anything
//   after WRONG_TRIES wrong ones at one code no try of that caller is      Pairing.redeem
//   right for it any more; the code goes on for every other caller
//   each answer of the route takes at least ANSWER_MS                      routes.ts
//
// Turning remote access off forgets the code.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { DEVICE_DAYS } from '../../core/devices.ts';
import type { RemoteCodeState } from '../../shared/types.ts';

export const CODE_ALPHABET = 'ACDEFGHJKMNPQRTVWXY34679';
export const CODE_LENGTH = 8;
export const CODE_MS = 5 * 60_000;
/** One caller's tries that need no wait: a person's mistakes. */
export const FREE_TRIES = 5;
/** The wait after the last free try; it doubles with each further one, up to WAIT_MOST_MS. */
export const WAIT_FIRST_MS = 5_000;
export const WAIT_MOST_MS = 60_000;
/** How long a caller's try counts towards its wait. */
export const TRIES_KEPT_MS = 10 * 60_000;
/** Wrong tries at one code after which it no longer works for that caller: with the waits, over 4 minutes. */
export const WRONG_TRIES = 12;
/** The least time an answer to POST /api/remote/pair takes, right or wrong. */
export const ANSWER_MS = 400;
/** Pairing requests answered at once: of one caller, and in all. */
export const AT_ONCE = 8;
export const AT_ONCE_IN_ALL = 200;
/** Callers whose tries are remembered; the oldest go past it. */
const CALLERS_KEPT = 1000;

/** A new code: CODE_LENGTH characters of CODE_ALPHABET, each drawn uniformly. */
export function makeCode(pick: (n: number) => number = randomInt): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[pick(CODE_ALPHABET.length)];
  return code;
}

/** A typed code as compared: upper case, without spaces and dashes, at most 64 characters. */
export const normalCode = (given: string): string =>
  given
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .slice(0, 64);

const hash = (text: string): Buffer => createHash('sha256').update(text, 'utf8').digest();

interface Live {
  hash: Buffer;
  expiresAt: number;
  /** Wrong tries at this code, by caller. */
  wrong: Map<string, number>;
}

export type Redeemed = 'ok' | 'wrong';

/** Sets a caller's entry as the newest and lets the oldest go past CALLERS_KEPT. */
function keep<T>(map: Map<string, T>, caller: string, value: T): void {
  map.delete(caller);
  map.set(caller, value);
  for (const oldest of map.keys()) {
    if (map.size <= CALLERS_KEPT) break;
    map.delete(oldest);
  }
}

export class Pairing {
  readonly #now: () => number;
  #live: Live | null = null;
  /** The last code issued, live or not, as Settings tells it; gone when remote access goes off. */
  #last: Omit<RemoteCodeState, 'live'> | null = null;
  /** What a code is compared with while none is live: a hash no typed code has. */
  readonly #standIn = hash(randomBytes(32).toString('hex'));
  readonly #tries = new Map<string, number[]>();
  /** Requests being answered now, by caller. */
  readonly #inside = new Map<string, number>();
  #insideAll = 0;

  constructor({ now = Date.now }: { now?: () => number } = {}) {
    this.#now = now;
  }

  /** A new code for CODE_MS; the one before it no longer works. */
  issue(code: string = makeCode()): { code: string; expiresAt: number } {
    const expiresAt = this.#now() + CODE_MS;
    this.#live = { hash: hash(code), expiresAt, wrong: new Map() };
    this.#last = { expiresAt, wrongTries: 0 };
    return { code, expiresAt };
  }

  /** No code works any more (remote access went off). */
  forget(): void {
    this.#live = null;
    this.#last = null;
  }

  /** Whether a code is live now. */
  get live(): boolean {
    return this.#live !== null && this.#now() < this.#live.expiresAt;
  }

  /** The last code's state for Settings, without the code: whether it is live, and its wrong tries. */
  get state(): RemoteCodeState | null {
    return this.#last && { ...this.#last, live: this.live };
  }

  /**
   * A typed code: 'ok' once for the live code, which is then used up; 'wrong' for anything else,
   * a wrong try counted for that caller alone, and for the live code from one that had WRONG_TRIES
   * at it. The same work whatever the answer.
   */
  redeem(given: string, caller: string): Redeemed {
    const typed = hash(normalCode(given));
    const live = this.#live;
    const current = live !== null && this.#now() < live.expiresAt;
    const same = timingSafeEqual(typed, live?.hash ?? this.#standIn);
    const wrong = live?.wrong.get(caller) ?? 0;
    if (current && same && wrong < WRONG_TRIES) {
      this.#live = null;
      return 'ok';
    }
    if (live && current) {
      keep(live.wrong, caller, wrong + 1);
      if (this.#last) this.#last.wrongTries++;
    } else this.#live = null;
    return 'wrong';
  }

  /** Lets a caller's request in to be answered; what it gets back lets it out. Null: too many now. */
  enter(caller: string): (() => void) | null {
    const inside = this.#inside.get(caller) ?? 0;
    if (inside >= AT_ONCE || this.#insideAll >= AT_ONCE_IN_ALL) return null;
    this.#inside.set(caller, inside + 1);
    this.#insideAll++;
    return () => {
      this.#insideAll--;
      const left = (this.#inside.get(caller) ?? 1) - 1;
      if (left > 0) this.#inside.set(caller, left);
      else this.#inside.delete(caller);
    };
  }

  /**
   * How long one caller must wait before its next try (ms); 0 when it may try now, and the try is
   * counted. Its tries of the last TRIES_KEPT_MS count, right or wrong, at any code or none, so
   * the wait never says whether a code is live. A try refused here is not counted.
   */
  waitFor(caller: string): number {
    const now = this.#now();
    const recent = (this.#tries.get(caller) ?? []).filter((at) => now - at < TRIES_KEPT_MS);
    const over = recent.length - FREE_TRIES;
    const wait = over < 0 ? 0 : Math.min(WAIT_MOST_MS, WAIT_FIRST_MS * 2 ** over);
    const left = (recent.at(-1) ?? now - wait) + wait - now;
    if (left > 0) return left;
    keep(this.#tries, caller, [...recent, now]);
    return 0;
  }
}

/** A device's name from its browser when none is typed: "iPhone, Safari". */
export function deviceName(userAgent: string | null | undefined): string {
  const ua = userAgent ?? '';
  const system = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Macintosh/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'Device';
  const browser = /EdgiOS|Edg\//.test(ua)
    ? 'Edge'
    : /FxiOS|Firefox\//.test(ua)
      ? 'Firefox'
      : /CriOS|Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : null;
  return browser ? `${system}, ${browser}` : system;
}

/** The device's cookie as pairing sets it: 90 days, HttpOnly, Secure, SameSite=Strict, `__Host-`. */
export const COOKIE_DAYS = DEVICE_DAYS;
export function deviceCookie(name: string, token: string): string {
  return `${name}=${token}; Path=/; Max-Age=${COOKIE_DAYS * 86_400}; Secure; HttpOnly; SameSite=Strict`;
}
/** The same cookie, removed (Forget this device). */
export const clearedCookie = (name: string): string =>
  `${name}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict`;
