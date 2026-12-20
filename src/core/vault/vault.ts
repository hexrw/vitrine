// The vault's unlocked state (docs/vault.md, "Unlock and lock"), held only in this process's
// memory: first-time setup, unlock with the master password or the recovery key, lock (by the
// owner, after idle time, after the machine slept, when the setting goes off, when the server
// stops), changing the master password. A server that starts finds it locked.
//
// While unlocked it holds the data key and the file as last written, never a decrypted entry:
// contents.ts opens what one act needs and lets it go. Setup, unlock and a password change derive
// a key off the main thread, so they run one at a time; every other change is synchronous and
// writes the file before memory changes.
//
// The file on disk is the truth. The open vault keeps a stamp of the file it last read or wrote
// (inode, size, modification and change times) and compares it before every use, every save, every
// status and every idle check: a file changed by anything else (a restore, a copy from another Mac)
// locks the vault, and nothing is written over it. Wrong master passwords and recovery keys in a
// row make the next try wait (waitAfter), kept in memory: a success or a restart starts again.
import { existsSync, statSync } from 'node:fs';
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

export type LockCause = 'owner' | 'idle' | 'sleep' | 'off' | 'stop' | 'changed';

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

export const KEY_AD = {
  password: `key|password|${VAULT_VERSION}`,
  recovery: `key|recovery|${VAULT_VERSION}`,
} as const;

/** The additional data each record is sealed with: its id and version (and kind, for vaults). */
export const entryAd = (r: { id: string; v: number }): string => `${r.id}|${r.v}`;
export const vaultAd = (r: { id: string; v: number }): string => `vault|${r.id}|${r.v}`;
/** A Vaultwarden access (warden.ts): its own kind, so it cannot be swapped for an entry or a vault. */
export const accessAd = (r: { id: string; v: number }): string => `access|${r.id}|${r.v}`;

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

/** Wrong tries in a row taken without a wait; then 1 s, doubling, up to MAX_WAIT_MS. */
export const FREE_TRIES = 3;
export const MAX_WAIT_MS = 60_000;

/** How long the next try waits after `failures` wrong master passwords or recovery keys in a row. */
export const waitAfter = (failures: number): number =>
  failures < FREE_TRIES ? 0 : Math.min(MAX_WAIT_MS, 1000 * 2 ** (failures - FREE_TRIES));

/** The file as the open vault last saw it: null when there is none. */
function stampOf(dir: string): string | null {
  try {
    const s = statSync(vaultPath(dir));
    return `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
  } catch {
    return null;
  }
}

export function checkPassword(password: string): void {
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
  /** The file on disk as last read or written (stampOf). */
  stamp: string | null;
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
  /** Wrong master passwords or recovery keys in a row, and when the next try is taken. */
  #failures = 0;
  #retryAt = 0;
  /** It locked because its file changed on disk; until the next unlock. */
  #changedOnDisk = false;
  /** Called on every lock (the Vaultwarden accesses drop their sessions: warden.ts). */
  readonly #onLock: (() => void)[] = [];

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

  /** scrypt's cost for a new key (an export's too); undefined for the default. */
  get cost(): { N: number; r: number; p: number } | undefined {
    return this.#cost;
  }

  status(): VaultStatus {
    this.#expire();
    this.#checkDisk();
    const open = this.#open;
    const idle = this.#idleMs();
    return {
      setUp: this.isSetUp(),
      unlocked: open !== null,
      unlockedBy: open?.by ?? null,
      lockAt: open ? open.lastUse + idle : null,
      lockMinutes: Math.round(idle / 60_000),
      changedOnDisk: open === null && this.#changedOnDisk,
      retryAt: this.#retryAt > this.now() ? this.#retryAt : null,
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
      this.#opened(data, file, 'password', this.#write(file));
      this.record(by, { act: 'setup' });
      return recovery.text;
    });
  }

  unlock(proof: VaultProof, by: VaultCaller = PAGE): Promise<VaultStatus> {
    return this.#serial(async () => {
      const opened = await this.#dataKey(proof, by, 'unlock');
      this.#opened(opened.key, opened.file, opened.by, opened.stamp);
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
      this.#opened(opened.key, file, opened.by, this.#write(file));
      this.record(by, { act: 'password', detail: opened.by });
      return this.status();
    });
  }

  /**
   * A new recovery key for the open vault, proven by the master password again: the data key is
   * sealed with it in place of the old one, which stops opening the vault. Answers its text once.
   */
  newRecoveryKey(password: string, by: VaultCaller = PAGE): Promise<string> {
    return this.#serial(async () => {
      this.use();
      const opened = await this.#dataKey({ password }, by, 'recovery-key');
      const recovery = newRecovery();
      const rescue = recoveryKey(recovery.bytes);
      const file: VaultFile = {
        ...opened.file,
        keys: {
          password: opened.file.keys.password,
          recovery: seal(rescue, opened.key, KEY_AD.recovery),
        },
      };
      rescue.fill(0);
      recovery.bytes.fill(0);
      try {
        this.save(file);
      } finally {
        opened.key.fill(0);
      }
      this.record(by, { act: 'recovery-key' });
      return recovery.text;
    });
  }

  /**
   * The master password proven again for one act on the open vault (an export): the data key and
   * the file as they are on disk, the key a copy the caller zeroes when done. Wrong ones count
   * toward the wait as an unlock's do.
   */
  prove(
    password: string,
    by: VaultCaller,
    act: 'export',
  ): Promise<{ key: Buffer; file: VaultFile }> {
    return this.#serial(async () => {
      this.use();
      const opened = await this.#dataKey({ password }, by, act);
      return { key: opened.key, file: opened.file };
    });
  }

  /** `listener` runs on every lock, whatever its cause; it must not throw or wait. */
  onLock(listener: () => void): void {
    this.#onLock.push(listener);
  }

  /** Forgets the data key (overwritten, as far as JavaScript allows). Never fails. */
  lock(cause: LockCause = 'owner', by: VaultCaller = PAGE): void {
    const open = this.#open;
    if (!open) return;
    open.key.fill(0);
    this.#open = null;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    for (const listener of this.#onLock) {
      try {
        listener();
      } catch {
        // a lock never fails for what follows it
      }
    }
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
    this.#checkDisk();
  }

  /**
   * The open vault for one act: the data key and the file as last written. `touch` false for an
   * act the page repeats by itself (a 2FA code asked again as its step ends): no use, so an open
   * page never keeps the vault from locking when idle.
   */
  use(touch = true): { key: Buffer; file: VaultFile } {
    this.#expire();
    this.#checkDisk();
    const open = this.#open;
    if (!open) {
      if (!this.isSetUp()) throw new VaultError('not-set-up');
      throw new VaultError(this.#changedOnDisk ? 'changed' : 'locked');
    }
    if (touch) open.lastUse = this.now();
    return { key: open.key, file: open.file };
  }

  /**
   * Writes a changed file, then holds it as the open one. A file on disk that is no longer the one
   * the vault last read or wrote is never written over: the vault locks and refuses.
   */
  save(file: VaultFile): void {
    this.#checkDisk();
    const open = this.#open;
    if (!open) throw new VaultError(this.#changedOnDisk ? 'changed' : 'locked');
    open.stamp = this.#write(file);
    open.file = file;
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

  /** Writes the file and answers its stamp. */
  #write(file: VaultFile): string | null {
    writeVaultFile(this.dir, file);
    return stampOf(this.dir);
  }

  /** The open vault's file is still the one on disk; otherwise it locks, keys dropped. */
  #checkDisk(): void {
    const open = this.#open;
    if (!open || stampOf(this.dir) === open.stamp) return;
    this.lock('changed');
    this.#changedOnDisk = true;
  }

  /**
   * The data key a proof unseals, with the file as it is now; a refusal is recorded and counts
   * toward the wait before the next try, a success ends it. A try before the wait ends is refused
   * unread (not counted, not recorded): a wait never grows by itself, so nothing can keep the owner
   * out for long.
   */
  async #dataKey(
    proof: VaultProof,
    by: VaultCaller,
    act: 'unlock' | 'password' | 'recovery-key' | 'export',
  ): Promise<{
    key: Buffer;
    file: VaultFile;
    by: 'password' | 'recovery';
    stamp: string | null;
  }> {
    const kind = 'password' in proof ? 'password' : 'recovery';
    const wait = this.#retryAt - this.now();
    if (wait > 0) {
      throw new VaultError(
        'too-soon',
        `Too many wrong tries in a row: wait ${Math.ceil(wait / 1000)} s before the next one.`,
      );
    }
    const refused = () => {
      this.#failures += 1;
      this.#retryAt = this.now() + waitAfter(this.#failures);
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
    // Read again: a change may have been written while the key was derived. The stamp is taken
    // first, so a change between the two can only make the vault lock, never go unseen.
    const stamp = stampOf(this.dir);
    const file = this.#read();
    const key = unseal(wrap, file.keys[kind], KEY_AD[kind]);
    wrap.fill(0);
    if (!key || key.length !== KEY_BYTES) throw refused();
    this.#failures = 0;
    this.#retryAt = 0;
    try {
      const vaults = file.vaults.map((r) => openRecord<VaultData>(key, r, vaultAd));
      for (const r of file.entries) openRecord<unknown>(key, r, entryAd);
      for (const r of file.accesses ?? []) openRecord<unknown>(key, r, accessAd);
      if (vaults.filter((v) => v.global).length !== 1) throw new VaultError('damaged');
    } catch (error) {
      key.fill(0);
      throw error;
    }
    return { key, file, by: kind, stamp };
  }

  #opened(key: Buffer, file: VaultFile, by: 'password' | 'recovery', stamp: string | null): void {
    if (this.#open && this.#open.key !== key) this.#open.key.fill(0);
    this.#open = { key, file, by, lastUse: this.now(), stamp };
    this.#changedOnDisk = false;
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
