// The vault's unlocked state (docs/vault.md, "Unlock and lock"), held only in this process's
// memory: first-time setup, unlock with the master password or the recovery key, lock (by the
// owner, after idle time, after the machine slept, when the setting goes off, when the server
// stops), changing the master password. A server that starts finds it locked.
//
// While unlocked it holds the data key and the file as last written, never a decrypted entry:
// contents.ts opens what one act needs and lets it go. Setup, unlock and a password change derive
// a key off the main thread, so they run one at a time; every other change is synchronous and
// writes the file before memory changes.
import { existsSync } from 'node:fs';
import type { VaultAct, VaultStatus, VaultWho } from '../../shared/types.ts';
import {
  KEY_BYTES,
  newKdf,
  newRecovery,
  passwordKey,
  randomKey,
  recoveryBytes,
  recoveryKey,
  seal,
  unseal,
} from './crypto.ts';
import { VaultError } from './errors.ts';
import {
  defaultVaultDir,
  readVaultFile,
  type SealedRecord,
  VAULT_VERSION,
  type VaultFile,
  vaultPath,
  writeVaultFile,
} from './file.ts';

/** Who acts: the page, a session (its Claude session id, its hosted id) or Vitrine. */
export interface VaultCaller {
  who: VaultWho;
  sessionId?: string | null;
  hostedId?: string | null;
}

export const PAGE: VaultCaller = { who: 'page' };
const VITRINE: VaultCaller = { who: 'vitrine' };

/** One line of the record as the vault hands it to the store (uses.ts). */
export interface VaultUseInput extends VaultCaller {
  at: number;
  act: VaultAct;
  outcome: 'ok' | 'refused';
  vaultId?: string | null;
  entryId?: string | null;
  entryName?: string | null;
  detail?: string | null;
}

export type VaultUseFields = Omit<VaultUseInput, keyof VaultCaller | 'at' | 'outcome'> & {
  outcome?: 'ok' | 'refused';
};

export type VaultProof = { password: string } | { recoveryKey: string };

export type LockCause = 'owner' | 'idle' | 'sleep' | 'off' | 'stop';

/** A vault (a group of entries) as sealed in the file. */
export interface VaultData {
  name: string;
  projectId: string | null;
  global: boolean;
  askFirst: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface VaultOptions {
  /** The folder holding vault.json; `<data>/vault` when not given. */
  dir?: string;
  now?: () => number;
  /** How long it stays unlocked without use (the `vaultLockMinutes` setting). */
  idleMs?: () => number;
  /** Where each line of the record goes (uses.ts); nowhere when not given. */
  record?: (use: VaultUseInput) => void;
  /** scrypt's cost for setup and a password change; tests pass a cheap one. */
  cost?: { N: number; r: number; p: number };
  /** How often the idle and sleep checks run while unlocked; 0 for none (tests call tick). */
  tickMs?: number;
}

export const MIN_PASSWORD = 10;
const MAX_PASSWORD = 1024;
export const DEFAULT_IDLE_MS = 60 * 60_000;
const TICK_MS = 30_000;
/** A tick this late means the machine slept: lock. */
const SLEEP_GAP_MS = 5 * 60_000;

const KEY_AD = {
  password: `key|password|${VAULT_VERSION}`,
  recovery: `key|recovery|${VAULT_VERSION}`,
} as const;

/** The additional data each record is sealed with: its id and version (and kind, for vaults). */
export const entryAd = (r: { id: string; v: number }): string => `${r.id}|${r.v}`;
export const vaultAd = (r: { id: string; v: number }): string => `vault|${r.id}|${r.v}`;

export function sealRecord(
  key: Buffer,
  ad: (r: { id: string; v: number }) => string,
  id: string,
  v: number,
  value: unknown,
): SealedRecord {
  const plain = Buffer.from(JSON.stringify(value), 'utf8');
  const sealed = seal(key, plain, ad({ id, v }));
  plain.fill(0);
  return { id, v, nonce: sealed.nonce, data: sealed.data };
}

/** A record's JSON; a seal that does not open means the file was changed (damaged). */
export function openRecord<T>(
  key: Buffer,
  record: SealedRecord,
  ad: (r: { id: string; v: number }) => string,
): T {
  const plain = unseal(key, record, ad(record));
  if (!plain) throw new VaultError('damaged');
  try {
    return JSON.parse(plain.toString('utf8')) as T;
  } catch {
    throw new VaultError('damaged');
  } finally {
    plain.fill(0);
  }
}

export const newVaultId = (): string => Bun.randomUUIDv7();

function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
    throw new VaultError(
      'bad-input',
      `The master password needs ${MIN_PASSWORD} to ${MAX_PASSWORD} characters.`,
    );
  }
}

interface Open {
  key: Buffer;
  file: VaultFile;
  by: 'password' | 'recovery';
  lastUse: number;
}

export class Vault {
  readonly dir: string;
  readonly now: () => number;
  readonly #idleMs: () => number;
  readonly #sink: ((use: VaultUseInput) => void) | undefined;
  readonly #cost: { N: number; r: number; p: number } | undefined;
  readonly #tickMs: number;
  #open: Open | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #lastTick = 0;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: VaultOptions = {}) {
    this.dir = options.dir ?? defaultVaultDir();
    this.now = options.now ?? Date.now;
    this.#idleMs = options.idleMs ?? (() => DEFAULT_IDLE_MS);
    this.#sink = options.record;
    this.#cost = options.cost;
    this.#tickMs = options.tickMs ?? TICK_MS;
  }

  isSetUp(): boolean {
    return existsSync(vaultPath(this.dir));
  }

  status(): VaultStatus {
    this.#expire();
    const open = this.#open;
    const idle = this.#idleMs();
    return {
      setUp: this.isSetUp(),
      unlocked: open !== null,
      unlockedBy: open?.by ?? null,
      lockAt: open ? open.lastUse + idle : null,
      lockMinutes: Math.round(idle / 60_000),
    };
  }

  /** Makes the file with the Global vault, leaves it unlocked, and answers the recovery key's text once. */
  setup(password: string, by: VaultCaller = PAGE): Promise<string> {
    return this.#serial(async () => {
      checkPassword(password);
      if (this.isSetUp()) throw new VaultError('set-up');
      const kdf = newKdf(this.#cost);
      const wrap = await passwordKey(password, kdf);
      if (this.isSetUp()) throw new VaultError('set-up');
      const data = randomKey();
      const recovery = newRecovery();
      const rescue = recoveryKey(recovery.bytes);
      const at = this.now();
      const global: VaultData = {
        name: 'Global',
        projectId: null,
        global: true,
        askFirst: false,
        createdAt: at,
        updatedAt: at,
      };
      const file: VaultFile = {
        version: VAULT_VERSION,
        kdf,
        keys: {
          password: seal(wrap, data, KEY_AD.password),
          recovery: seal(rescue, data, KEY_AD.recovery),
        },
        vaults: [sealRecord(data, vaultAd, newVaultId(), 1, global)],
        entries: [],
      };
      wrap.fill(0);
      rescue.fill(0);
      recovery.bytes.fill(0);
      writeVaultFile(this.dir, file);
      this.#opened(data, file, 'password');
      this.record(by, { act: 'setup' });
      return recovery.text;
    });
  }

  unlock(proof: VaultProof, by: VaultCaller = PAGE): Promise<VaultStatus> {
    return this.#serial(async () => {
      const opened = await this.#dataKey(proof, by, 'unlock');
      this.#opened(opened.key, opened.file, opened.by);
      this.record(by, { act: 'unlock', detail: opened.by });
      return this.status();
    });
  }

  /** A new master password, proven by the current one or the recovery key; leaves it unlocked. */
  changePassword(
    proof: VaultProof,
    newPassword: string,
    by: VaultCaller = PAGE,
  ): Promise<VaultStatus> {
    return this.#serial(async () => {
      checkPassword(newPassword);
      const opened = await this.#dataKey(proof, by, 'password');
      const kdf = newKdf(this.#cost);
      const wrap = await passwordKey(newPassword, kdf);
      const current = this.#read();
      const file: VaultFile = {
        ...current,
        kdf,
        keys: {
          password: seal(wrap, opened.key, KEY_AD.password),
          recovery: current.keys.recovery,
        },
      };
      wrap.fill(0);
      writeVaultFile(this.dir, file);
      this.#opened(opened.key, file, opened.by);
      this.record(by, { act: 'password', detail: opened.by });
      return this.status();
    });
  }

  /** Forgets the data key (overwritten, as far as JavaScript allows). Never fails. */
  lock(cause: LockCause = 'owner', by: VaultCaller = PAGE): void {
    const open = this.#open;
    if (!open) return;
    open.key.fill(0);
    this.#open = null;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    if (cause === 'stop') return;
    try {
      this.record(cause === 'owner' ? by : VITRINE, { act: 'lock', detail: cause });
    } catch {
      // locking never waits for the record
    }
  }

  /** The idle and sleep checks: every tickMs while unlocked, or by hand in tests. */
  tick(): void {
    const at = this.now();
    const gap = this.#lastTick > 0 ? at - this.#lastTick : 0;
    this.#lastTick = at;
    if (gap > SLEEP_GAP_MS) this.lock('sleep');
    else this.#expire();
  }

  /**
   * The open vault for one act: the data key and the file as last written. `touch` false for an
   * act the page repeats by itself (a 2FA code asked again as its step ends): no use, so an open
   * page never keeps the vault from locking when idle.
   */
  use(touch = true): { key: Buffer; file: VaultFile } {
    this.#expire();
    const open = this.#open;
    if (!open) throw new VaultError(this.isSetUp() ? 'locked' : 'not-set-up');
    if (touch) open.lastUse = this.now();
    return { key: open.key, file: open.file };
  }

  /** Writes a changed file, then holds it as the open one. */
  save(file: VaultFile): void {
    if (!this.#open) throw new VaultError('locked');
    writeVaultFile(this.dir, file);
    this.#open.file = file;
  }

  /** One line of the record: what was done, by whom, to which entry; never a value. */
  record(by: VaultCaller, use: VaultUseFields): void {
    this.#sink?.({
      who: by.who,
      sessionId: by.sessionId ?? null,
      hostedId: by.hostedId ?? null,
      at: this.now(),
      outcome: 'ok',
      ...use,
    });
  }

  #read(): VaultFile {
    const file = readVaultFile(this.dir);
    if (!file) throw new VaultError('not-set-up');
    return file;
  }

  /** The data key a proof unseals, with the file as it is now; a refusal is recorded. */
  async #dataKey(
    proof: VaultProof,
    by: VaultCaller,
    act: 'unlock' | 'password',
  ): Promise<{ key: Buffer; file: VaultFile; by: 'password' | 'recovery' }> {
    const kind = 'password' in proof ? 'password' : 'recovery';
    const refused = () => {
      this.record(by, { act, outcome: 'refused', detail: kind });
      return new VaultError(kind === 'password' ? 'wrong-password' : 'wrong-recovery-key');
    };
    const before = this.#read();
    let wrap: Buffer;
    if ('password' in proof) {
      // Longer than any master password can be: refused before scrypt reads it.
      if (proof.password.length > MAX_PASSWORD) {
        throw new VaultError(
          'bad-input',
          `A master password has at most ${MAX_PASSWORD} characters.`,
        );
      }
      wrap = await passwordKey(proof.password, before.kdf);
    } else {
      const bytes = recoveryBytes(proof.recoveryKey);
      if (!bytes) throw refused();
      wrap = recoveryKey(bytes);
      bytes.fill(0);
    }
    // Read again: a change may have been written while the key was derived.
    const file = this.#read();
    const key = unseal(wrap, file.keys[kind], KEY_AD[kind]);
    wrap.fill(0);
    if (!key || key.length !== KEY_BYTES) throw refused();
    try {
      const vaults = file.vaults.map((r) => openRecord<VaultData>(key, r, vaultAd));
      for (const r of file.entries) openRecord<unknown>(key, r, entryAd);
      if (vaults.filter((v) => v.global).length !== 1) throw new VaultError('damaged');
    } catch (error) {
      key.fill(0);
      throw error;
    }
    return { key, file, by: kind };
  }

  #opened(key: Buffer, file: VaultFile, by: 'password' | 'recovery'): void {
    if (this.#open && this.#open.key !== key) this.#open.key.fill(0);
    this.#open = { key, file, by, lastUse: this.now() };
    if (this.#tickMs > 0 && !this.#timer) {
      this.#lastTick = this.now();
      this.#timer = setInterval(() => this.tick(), this.#tickMs);
      this.#timer.unref();
    }
  }

  #expire(): void {
    const open = this.#open;
    if (open && this.now() - open.lastUse >= this.#idleMs()) this.lock('idle');
  }

  #serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(run, run);
    this.#queue = next.catch(() => undefined);
    return next;
  }
}
