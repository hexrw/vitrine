// The vault's one file, `<data>/vault/vault.json` (docs/vault.md, "The file and its crypto"): read,
// checked and written. The folder is 0700 and the file 0600; a write goes to a temporary file in
// the same folder, synced, then renamed over the old one, so a crash leaves the old file or the
// new one, never half of either. Nothing here sees a password or a key.
//
// Refusals, each its own code: not JSON or cut short (truncated), a version other than this one
// (unknown-version), a checksum or shape that does not hold (damaged). A wrong password is found
// later, when the key does not unseal (vault.ts).

import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { homeDir } from '../paths.ts';
import { checksum, type Kdf, kdfInBounds, type Sealed } from './crypto.ts';
import { VaultError } from './errors.ts';

export const VAULT_VERSION = 1;

/** One sealed vault or entry: its id and version are the seal's additional data. */
export interface SealedRecord extends Sealed {
  id: string;
  v: number;
}

export interface VaultFile {
  version: typeof VAULT_VERSION;
  kdf: Kdf;
  /** The data key, sealed once with the password's key and once with the recovery key's. */
  keys: { password: Sealed; recovery: Sealed };
  vaults: SealedRecord[];
  entries: SealedRecord[];
  /**
   * Vaultwarden accesses (warden.ts), each sealed as `access|<id>|<v>`. Absent in a file an older
   * Vitrine wrote, and left out of the text while there are none, so such a file and its checksum
   * stay exactly as they were: the format's version does not change.
   */
  accesses?: SealedRecord[];
}

export const defaultVaultDir = (): string => join(homeDir(), 'vault');
export const vaultPath = (dir: string): string => join(dir, 'vault.json');

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isSealed = (v: unknown): v is Sealed => isObject(v) && isText(v.nonce) && isText(v.data);
const isRecord = (v: unknown): v is SealedRecord =>
  isSealed(v) &&
  isText((v as unknown as Record<string, unknown>).id) &&
  Number.isInteger((v as unknown as Record<string, unknown>).v);

function isKdf(v: unknown): v is Kdf {
  if (!isObject(v) || v.alg !== 'scrypt' || !isText(v.salt)) return false;
  const { N, r, p } = v;
  if (typeof N !== 'number' || typeof r !== 'number' || typeof p !== 'number') return false;
  return kdfInBounds({ N, r, p }) && Buffer.from(v.salt, 'base64').length === 16;
}

/** The file's fields in the order they are written; `accesses` only when there are any. */
const fieldsOf = (file: VaultFile) => {
  const { version, kdf, keys, vaults, entries } = file;
  const accesses = file.accesses ?? [];
  return accesses.length > 0
    ? { version, kdf, keys, vaults, entries, accesses }
    : { version, kdf, keys, vaults, entries };
};

/** The text the checksum covers: the file without its `sum`, in the order it was written. */
const body = (file: VaultFile): string => JSON.stringify(fieldsOf(file));

/** A file's text checked and parsed; throws a VaultError saying what is wrong with it. */
export function parseVaultFile(text: string): VaultFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new VaultError('truncated');
  }
  if (!isObject(parsed) || !('version' in parsed)) throw new VaultError('truncated');
  if (parsed.version !== VAULT_VERSION) {
    throw new VaultError(
      typeof parsed.version === 'number' && parsed.version > VAULT_VERSION
        ? 'unknown-version'
        : 'damaged',
    );
  }
  const { sum, ...rest } = parsed;
  if (typeof sum !== 'string' || checksum(JSON.stringify(rest)) !== sum)
    throw new VaultError('damaged');
  const { kdf, keys, vaults, entries, accesses } = rest;
  const shaped =
    isKdf(kdf) &&
    isObject(keys) &&
    isSealed(keys.password) &&
    isSealed(keys.recovery) &&
    Array.isArray(vaults) &&
    vaults.every(isRecord) &&
    Array.isArray(entries) &&
    entries.every(isRecord) &&
    (accesses === undefined || (Array.isArray(accesses) && accesses.every(isRecord)));
  if (!shaped) throw new VaultError('damaged');
  return {
    version: VAULT_VERSION,
    kdf,
    keys: { password: keys.password, recovery: keys.recovery },
    vaults,
    entries,
    ...(Array.isArray(accesses) && accesses.length > 0 ? { accesses } : {}),
  } as VaultFile;
}

export function formatVaultFile(file: VaultFile): string {
  const sum = checksum(body(file));
  return `${JSON.stringify({ ...fieldsOf(file), sum }, null, 2)}\n`;
}

/** The file, or null when there is none yet (the vault is not set up). */
export function readVaultFile(dir: string): VaultFile | null {
  const path = vaultPath(dir);
  if (!existsSync(path)) return null;
  return parseVaultFile(readFileSync(path, 'utf8'));
}

export function writeVaultFile(dir: string, file: VaultFile): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const temporary = join(dir, `.vault-${randomBytes(6).toString('hex')}.tmp`);
  let fd: number | null = null;
  try {
    fd = openSync(temporary, 'wx', 0o600);
    writeSync(fd, formatVaultFile(file));
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(temporary, vaultPath(dir));
  } catch (error) {
    if (fd !== null) closeSync(fd);
    rmSync(temporary, { force: true });
    throw error;
  }
}
