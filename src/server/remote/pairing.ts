// Pairing a device by a code typed on it (docs/remote.md, "Pairing"). The Mac shows the code; the
// device, which reaches the pairing screen through the way in without a cookie (the gate's check
// 7 lets it reach POST /api/remote/pair and nothing else of the API), types it. The rules, and
// where each is kept:
//
//   8 characters from CODE_ALPHABET (no 0/O, 1/I/L, 2/Z, 5/S, 8/B, U)   makeCode
//   kept in memory only, as its SHA-256; one live code, a new one replaces it   Pairing
//   5 minutes, usable once, 5 wrong tries burn it                         Pairing.redeem
//   every answer does the same work: the given code is hashed whole and    Pairing.redeem
//   compared in constant time with the live hash (or a stand-in when none),
//   so neither a prefix nor the code's state changes the time taken
//   RATE_TRIES tries per caller in RATE_WINDOW_MS, right or wrong          Pairing.allowed
//   each answer of the route takes at least ANSWER_MS                      routes.ts
//
// Turning remote access off forgets the code.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export const CODE_ALPHABET = 'ACDEFGHJKMNPQRTVWXY34679';
export const CODE_LENGTH = 8;
export const CODE_MS = 5 * 60_000;
export const WRONG_TRIES = 5;
export const RATE_TRIES = 10;
export const RATE_WINDOW_MS = 10 * 60_000;
/** The least time an answer to POST /api/remote/pair takes, right or wrong. */
export const ANSWER_MS = 400;
/** Callers whose tries are remembered for the rate limit; the oldest go past it. */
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
  wrong: number;
}

export type Redeemed = 'ok' | 'wrong';

export class Pairing {
  readonly #now: () => number;
  #live: Live | null = null;
  /** What a code is compared with while none is live: a hash no typed code has. */
  readonly #standIn = hash(randomBytes(32).toString('hex'));
  readonly #tries = new Map<string, number[]>();

  constructor({ now = Date.now }: { now?: () => number } = {}) {
    this.#now = now;
  }

  /** A new code for CODE_MS; the one before it no longer works. */
  issue(code: string = makeCode()): { code: string; expiresAt: number } {
    const expiresAt = this.#now() + CODE_MS;
    this.#live = { hash: hash(code), expiresAt, wrong: 0 };
    return { code, expiresAt };
  }

  /** No code works any more (remote access went off). */
  forget(): void {
    this.#live = null;
  }

  /** Whether a code is live now. */
  get live(): boolean {
    return this.#live !== null && this.#now() < this.#live.expiresAt;
  }

  /**
   * A typed code: 'ok' once for the live code, which is then used up; 'wrong' for anything else,
   * a wrong try counted against the live code. The same work whatever the answer.
   */
  redeem(given: string): Redeemed {
    const typed = hash(normalCode(given));
    const live = this.#live;
    const current = live !== null && this.#now() < live.expiresAt;
    const same = timingSafeEqual(typed, live?.hash ?? this.#standIn);
    if (current && same) {
      this.#live = null;
      return 'ok';
    }
    if (live && current) {
      live.wrong++;
      if (live.wrong >= WRONG_TRIES) this.#live = null;
    } else this.#live = null;
    return 'wrong';
  }

  /** Counts a try of one caller; false when it made RATE_TRIES in the last RATE_WINDOW_MS. */
  allowed(caller: string): boolean {
    const now = this.#now();
    const recent = (this.#tries.get(caller) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
    this.#tries.delete(caller);
    if (recent.length >= RATE_TRIES) {
      this.#tries.set(caller, recent);
      return false;
    }
    recent.push(now);
    this.#tries.set(caller, recent);
    while (this.#tries.size > CALLERS_KEPT) {
      const oldest = this.#tries.keys().next().value;
      if (oldest === undefined) break;
      this.#tries.delete(oldest);
    }
    return true;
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
export const COOKIE_DAYS = 90;
export function deviceCookie(name: string, token: string): string {
  return `${name}=${token}; Path=/; Max-Age=${COOKIE_DAYS * 86_400}; Secure; HttpOnly; SameSite=Strict`;
}
/** The same cookie, removed (Forget this device). */
export const clearedCookie = (name: string): string =>
  `${name}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict`;
