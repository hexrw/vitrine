// Time-based 2FA codes (docs/vault.md, "Codes"): RFC 6238 over RFC 4226's HMAC truncation, with
// SHA-1 (the default), SHA-256 or SHA-512, 6 or 8 digits and a period of 30 s by default. A secret
// comes as base32 or inside an `otpauth://totp/...` address; it is kept as canonical base32.
// Refusals name what is wrong, never the secret.
import { createHmac } from 'node:crypto';
import type { VaultTotpAlgorithm } from '../../shared/types.ts';
import { base32Decode, base32Encode } from './crypto.ts';
import { VaultError } from './errors.ts';

export interface Totp {
  secret: string;
  algorithm: VaultTotpAlgorithm;
  digits: 6 | 8;
  period: number;
}

const ALGORITHMS: readonly VaultTotpAlgorithm[] = ['SHA1', 'SHA256', 'SHA512'];

/** The code for the step holding `at` (epoch ms), and the seconds left in that step. */
export function totpCode(totp: Totp, at: number): { code: string; secondsLeft: number } {
  const key = base32Decode(totp.secret);
  if (!key) throw new VaultError('damaged');
  const seconds = Math.floor(at / 1000);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(seconds / totp.period)));
  const mac = createHmac(totp.algorithm.toLowerCase(), key).update(counter).digest();
  key.fill(0);
  const offset = mac.readUInt8(mac.length - 1) & 0x0f;
  const value = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** totp.digits;
  return {
    code: String(value).padStart(totp.digits, '0'),
    secondsLeft: totp.period - (seconds % totp.period),
  };
}

const bad = (message: string) => new VaultError('bad-input', message);
/** The longest secret or otpauth:// address taken: far above any real one. */
const MAX_INPUT = 4000;
const absent = (v: unknown) => v === undefined || v === null || v === '';

function algorithmOf(v: unknown): VaultTotpAlgorithm {
  if (absent(v)) return 'SHA1';
  const name = String(v).toUpperCase().replace('-', '');
  const found = ALGORITHMS.find((a) => a === name);
  if (!found) throw bad('The 2FA algorithm is SHA1, SHA256 or SHA512.');
  return found;
}

function digitsOf(v: unknown): 6 | 8 {
  if (absent(v)) return 6;
  const n = Number(v);
  if (n === 6 || n === 8) return n as 6 | 8;
  throw bad('A 2FA code has 6 or 8 digits.');
}

function periodOf(v: unknown): number {
  if (absent(v)) return 30;
  const n = Number(v);
  if (Number.isInteger(n) && n >= 1 && n <= 300) return n;
  throw bad('A 2FA period is 1 to 300 seconds.');
}

function secretOf(text: string): string {
  const bytes = base32Decode(text);
  if (!bytes) throw bad('The 2FA secret is not base32 (the letters A to Z and the digits 2 to 7).');
  const canonical = base32Encode(bytes);
  bytes.fill(0);
  return canonical;
}

export interface TotpOptions {
  algorithm?: unknown;
  digits?: unknown;
  period?: unknown;
}

/**
 * A 2FA secret from base32 (with `options` or the defaults) or from an otpauth://totp/ address
 * (its own parameters), and the address's issuer and account when it names them.
 */
export function parseTotp(
  input: string,
  options: TotpOptions = {},
): { totp: Totp; issuer: string | null; account: string | null } {
  if (input.length > MAX_INPUT) {
    throw bad(`The 2FA secret or address is longer than ${MAX_INPUT} characters.`);
  }
  const text = input.trim();
  if (!/^otpauth:/i.test(text)) {
    return {
      totp: {
        secret: secretOf(text),
        algorithm: algorithmOf(options.algorithm),
        digits: digitsOf(options.digits),
        period: periodOf(options.period),
      },
      issuer: null,
      account: null,
    };
  }
  const unreadable = 'That otpauth:// address cannot be read.';
  const match = /^otpauth:\/\/([^/?#]+)\/?([^?#]*)(?:\?([^#]*))?/i.exec(text);
  if (!match) throw bad(unreadable);
  if (match[1]?.toLowerCase() !== 'totp') {
    throw bad('Only time-based codes (otpauth://totp/) are supported.');
  }
  let label: string;
  try {
    label = decodeURIComponent(match[2] ?? '');
  } catch {
    throw bad(unreadable);
  }
  const params = new URLSearchParams(match[3] ?? '');
  const secret = params.get('secret');
  if (!secret) throw bad('The otpauth:// address has no secret.');
  const colon = label.indexOf(':');
  const issuer = params.get('issuer')?.trim() || (colon > 0 ? label.slice(0, colon).trim() : '');
  const account = (colon >= 0 ? label.slice(colon + 1) : label).trim();
  return {
    totp: {
      secret: secretOf(secret),
      algorithm: algorithmOf(params.get('algorithm')),
      digits: digitsOf(params.get('digits')),
      period: periodOf(params.get('period')),
    },
    issuer: issuer || null,
    account: account || null,
  };
}
