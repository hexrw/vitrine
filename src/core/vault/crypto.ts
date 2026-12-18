// The vault's crypto (docs/vault.md, "The file and its crypto"), from the runtime's own
// `node:crypto` only: AES-256-GCM for everything sealed, scrypt for the key from the master
// password, HKDF-SHA-256 for the key from the recovery key, base32 for the recovery key's text and
// 2FA secrets.
//
// Why scrypt: the pinned Bun (1.3.14) has no raw-key Argon2id. `crypto.argon2` is absent from its
// `node:crypto` (later Bun releases add it), and `Bun.password` makes a self-salted hash string, not
// a key. scrypt's parameters are stored in the file, so a later version can move to Argon2id.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  scrypt,
} from 'node:crypto';

/** Something sealed with AES-256-GCM: a 12-byte nonce and the ciphertext with its 16-byte tag, base64. */
export interface Sealed {
  nonce: string;
  data: string;
}

/** scrypt's parameters, as the file stores them; the salt is 16 bytes, base64. */
export interface Kdf {
  alg: 'scrypt';
  N: number;
  r: number;
  p: number;
  salt: string;
}

/** 2^17 × 8 × 128 bytes = 128 MiB and about half a second on a laptop: OWASP's scrypt minimum. */
export const KDF_COST = { N: 2 ** 17, r: 8, p: 1 } as const;

/** What a file may ask for: below is too weak, above could exhaust the machine. */
export function kdfInBounds(k: { N: number; r: number; p: number }): boolean {
  const pow2 = Number.isInteger(Math.log2(k.N));
  return (
    pow2 &&
    k.N >= 2 ** 14 &&
    k.N <= 2 ** 20 &&
    Number.isInteger(k.r) &&
    k.r >= 8 &&
    k.r <= 32 &&
    Number.isInteger(k.p) &&
    k.p >= 1 &&
    k.p <= 16 &&
    128 * k.N * k.r <= 2 ** 30
  );
}

export const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export const randomKey = (): Buffer => randomBytes(KEY_BYTES);

export function seal(key: Buffer, plain: Buffer, ad: string): Sealed {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(ad, 'utf8'));
  const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return { nonce: nonce.toString('base64'), data: body.toString('base64') };
}

/** The plain bytes, or null when the key is wrong, the additional data differs or a byte changed. */
export function unseal(key: Buffer, sealed: Sealed, ad: string): Buffer | null {
  const nonce = Buffer.from(sealed.nonce, 'base64');
  const body = Buffer.from(sealed.data, 'base64');
  if (nonce.length !== NONCE_BYTES || body.length < TAG_BYTES) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(Buffer.from(ad, 'utf8'));
    decipher.setAuthTag(body.subarray(body.length - TAG_BYTES));
    return Buffer.concat([
      decipher.update(body.subarray(0, body.length - TAG_BYTES)),
      decipher.final(),
    ]);
  } catch {
    return null;
  }
}

export function newKdf(cost: { N: number; r: number; p: number } = KDF_COST): Kdf {
  return {
    alg: 'scrypt',
    N: cost.N,
    r: cost.r,
    p: cost.p,
    salt: randomBytes(16).toString('base64'),
  };
}

/** The key the master password gives, off the main thread (scrypt runs in the thread pool). */
export function passwordKey(password: string, kdf: Kdf): Promise<Buffer> {
  const secret = Buffer.from(password.normalize('NFC'), 'utf8');
  const salt = Buffer.from(kdf.salt, 'base64');
  const options = { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 2 * 128 * kdf.N * kdf.r + 2 ** 20 };
  return new Promise((resolve, reject) => {
    scrypt(secret, salt, KEY_BYTES, options, (error, key) => {
      secret.fill(0);
      if (error) reject(new Error('the vault key could not be derived'));
      else resolve(key);
    });
  });
}

/** The key a recovery key gives: it holds 256 random bits, so no slow derivation is needed. */
export function recoveryKey(bytes: Buffer): Buffer {
  return Buffer.from(
    hkdfSync('sha256', bytes, Buffer.alloc(0), 'vitrine vault recovery key', KEY_BYTES),
  );
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32.charAt((value << (5 - bits)) & 31);
  return out;
}

/** RFC 4648 base32, any case, spaces, dashes and padding ignored; null when not base32 or empty. */
export function base32Decode(text: string): Buffer | null {
  const clean = text.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
  if (clean === '') return null;
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    const digit = BASE32.indexOf(char);
    if (digit < 0) return null;
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return out.length > 0 ? Buffer.from(out) : null;
}

/** A new recovery key: 32 random bytes, and their text in groups of four for writing down. */
export function newRecovery(): { bytes: Buffer; text: string } {
  const bytes = randomBytes(KEY_BYTES);
  const text = (base32Encode(bytes).match(/.{1,4}/g) ?? []).join('-');
  return { bytes, text };
}

/** A recovery key's bytes from its text, or null when it cannot be one. */
export function recoveryBytes(text: string): Buffer | null {
  const bytes = base32Decode(text);
  return bytes && bytes.length === KEY_BYTES ? bytes : null;
}

/** The file's checksum: catches a changed byte before any password is tried. Not a secret. */
export const checksum = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');
