// Vaultwarden accesses (docs/vault.md, "Vaultwarden"): a Vaultwarden (or Bitwarden) account the
// owner lets sessions read through the `bw` command the person installed, for every session or one
// project's, as a vault. An access (its server, the account's API key and master password) is
// sealed inside the vault's own file (`accesses`, as `access|<id>|<v>`), so it exists only once the
// vault is set up and is usable only while it is unlocked; locking the vault drops every `bw`
// session and runs `bw lock`.
//
// `bw` is isolated from the person's own Bitwarden CLI: every call sets BITWARDENCLI_APPDATA_DIR to
// `<data>/vaultwarden/<access id>` (0700), and gets a small environment of its own (no BW_* from
// the server's). Secrets reach `bw` only through that environment (BW_CLIENTID, BW_CLIENTSECRET,
// the master password in a variable `--passwordenv` names, BW_SESSION), never as an argument, and
// `bw`'s own words are scrubbed of them before they are shown. Every call goes through runCommand
// with a time limit, one at a time per access.
//
// `bw` is slow (a second or two a call), so each access keeps the NAMES of its items in memory for
// a few minutes (id, name, user name, addresses, which fields it holds, whether it has a one-time
// code): never a password, a note, a field's value, a 2FA secret or a code. A value is fetched for
// the one use that asks (`bw get item`, `bw get totp`) and recorded before it is answered. Vitrine
// never writes to Vaultwarden.
import { accessSync, constants, mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type {
  VaultCodeResponse,
  VaultEntrySummary,
  VaultInfo,
  VaultwardenAccess,
  VaultwardenBw,
  VaultwardenFailure,
} from '../../shared/types.ts';
import { homeDir } from '../paths.ts';
import { runCommand } from '../run.ts';
import { withinReach } from './contents.ts';
import { VaultError } from './errors.ts';
import {
  accessAd,
  newVaultId,
  openRecord,
  PAGE,
  sealRecord,
  type Vault,
  type VaultCaller,
} from './vault.ts';

/** An access as sealed in the vault's file. */
export interface AccessData {
  name: string;
  url: string;
  clientId: string;
  clientSecret: string;
  password: string;
  projectId: string | null;
  createdAt: number;
  updatedAt: number;
}

/** One item as the name cache keeps it: never a password, a note, a field's value or a code. */
export interface CachedItem {
  id: string;
  name: string;
  username: string | null;
  uris: string[];
  hasPassword: boolean;
  hasNotes: boolean;
  fieldNames: string[];
  hasCode: boolean;
  digits: number;
  period: number;
}

export interface WardenOptions {
  /** The folder holding one `bw` app-data folder per access; `<data>/vaultwarden` by default. */
  dir?: string;
  /** The `vaultBw` setting: a path, or '' to look on PATH and in Homebrew's folders. */
  bw?: () => string;
  /** The PATH looked in; the server's by default. */
  path?: () => string;
  /** One call's time limit; 30 s by default. */
  timeoutMs?: number;
  /** How long an access's names are kept; 5 minutes by default. */
  cacheMs?: number;
  /** The least time between two syncs an access makes by itself; 5 minutes by default. */
  syncEveryMs?: number;
}

/** The oldest `bw` taken: API-key login, --passwordenv and Argon2id accounts all work from here. */
export const MIN_BW = '2023.2.0';
export const BW_INSTALL =
  'Install the Bitwarden command (bw): brew install bitwarden-cli, or npm install -g @bitwarden/cli; then set its path in Settings, Vault, if it is not on PATH.';
const HOMEBREW_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];
const TIMEOUT_MS = 30_000;
const CACHE_MS = 5 * 60_000;
const SYNC_EVERY_MS = 5 * 60_000;
/** How long a `bw --version` answer is believed. */
const VERSION_MS = 10 * 60_000;
/** The variable `--passwordenv` names: the master password itself goes only in the environment. */
export const PASSWORD_VAR = 'VITRINE_BW_PASSWORD';
/** What a Vaultwarden entry's id starts with: `vaultwarden:<access id>:<item id>`. */
export const ENTRY_PREFIX = 'vaultwarden:';
/** The server's variables `bw` may need (proxies, extra certificate authorities); nothing else. */
const KEPT_ENV = [
  'PATH',
  'HOME',
  'TMPDIR',
  'LANG',
  'NODE_EXTRA_CA_CERTS',
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NO_PROXY',
  'https_proxy',
  'http_proxy',
  'no_proxy',
] as const;
const MAX = { name: 100, url: 2000, key: 500, password: 1024 };
const DOTS = '••••';

const MESSAGES: Record<VaultwardenFailure, string> = {
  missing: `No bw command was found. ${BW_INSTALL}`,
  'too-old': `This bw is older than ${MIN_BW}: update it (brew upgrade bitwarden-cli, or npm install -g @bitwarden/cli).`,
  'wrong-key':
    'The server refused the API key: check the client id and client secret (the account’s settings, Security, Keys, View API key).',
  'wrong-password': 'The server refused the master password.',
  unreachable:
    'The server could not be reached: check its address, the network, and its certificate.',
  'two-step':
    'The server asked for a second login step. Vitrine logs in with the API key, which needs none: check the client id and secret are the account’s personal API key.',
  timeout: 'bw did not answer in time.',
  'not-found': 'No such item in that Vaultwarden account.',
  other: 'bw failed.',
};

/** A Vaultwarden failure, in plain words; `message` never holds a secret (scrub). */
export class WardenError extends Error {
  constructor(
    readonly failure: VaultwardenFailure,
    detail: string | null = null,
  ) {
    super(detail ? `${MESSAGES[failure]} bw said: ${detail}` : MESSAGES[failure]);
    this.name = 'WardenError';
  }
}

/**
 * `bw`'s words with every secret given, and anything shaped like a key or a token (24 characters
 * or more of letters, digits and -_+/=), replaced by dots; on one line, at most 200 characters.
 */
export function scrub(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of [...secrets]
    .filter((s) => s.length >= 4)
    .sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join(DOTS);
  }
  out = out.replace(/[A-Za-z0-9+/_=-]{24,}/g, DOTS);
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > 200 ? `${out.slice(0, 199)}…` : out;
}

/** What `bw`'s words (scrubbed) mean, as far as they can be read. */
export function classify(words: string): VaultwardenFailure {
  const w = words.toLowerCase();
  if (/master password/.test(w)) return 'wrong-password';
  if (/two-step|two step|two-factor|2fa|new device|verification code/.test(w)) return 'two-step';
  if (/client_id|client_secret|invalid_client|api ?key|client id|client secret/.test(w)) {
    return 'wrong-key';
  }
  if (
    /enotfound|econnrefused|etimedout|econnreset|eai_again|fetch failed|failed to fetch|network|getaddrinfo|socket hang up|certificate|self[- ]signed|unable to verify|unreachable/.test(
      w,
    )
  ) {
    return 'unreachable';
  }
  if (/not found/.test(w)) return 'not-found';
  return 'other';
}

/** A version's numbers; [] when it has none. */
const numbers = (version: string): number[] =>
  (version.match(/\d+(?:\.\d+)*/)?.[0] ?? '').split('.').filter(Boolean).map(Number);

/** Whether `version` is at least `min` (numbers compared in order). */
export function atLeast(version: string, min: string): boolean {
  const a = numbers(version);
  const b = numbers(min);
  if (a.length === 0) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The `bw` to run: the setting's path when given (null if it is not a program), else PATH's. */
export function findBw(setting: string, path: string): string | null {
  const given = setting.trim();
  if (given) return executable(given) ? given : null;
  const dirs = [...path.split(':'), ...HOMEBREW_DIRS].filter(Boolean).join(':');
  return Bun.which('bw', { PATH: dirs }) ?? null;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** How a one-time code is made, from an item's `login.totp` without keeping it: digits and period. */
function codeShape(totp: string): { digits: number; period: number } {
  if (totp.startsWith('steam://')) return { digits: 5, period: 30 };
  if (!totp.startsWith('otpauth://')) return { digits: 6, period: 30 };
  try {
    const params = new URL(totp).searchParams;
    const digits = Number(params.get('digits') ?? 6);
    const period = Number(params.get('period') ?? 30);
    return {
      digits: Number.isInteger(digits) && digits >= 4 && digits <= 10 ? digits : 6,
      period: Number.isInteger(period) && period >= 1 && period <= 300 ? period : 30,
    };
  } catch {
    return { digits: 6, period: 30 };
  }
}

/**
 * An item of `bw list items` as the cache keeps it; null for kinds Vitrine does not use (cards,
 * identities, SSH keys: types 3, 4, 5) and for anything not shaped like an item. Logins (type 1)
 * and secure notes (type 2) are kept.
 */
export function cachedItem(raw: unknown): CachedItem | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id);
  const name = str(raw.name);
  if (!id || !name || (raw.type !== 1 && raw.type !== 2)) return null;
  if (raw.deletedDate) return null;
  const login = isObject(raw.login) ? raw.login : {};
  const uris = Array.isArray(login.uris)
    ? login.uris.flatMap((u) => (isObject(u) && str(u.uri) ? [str(u.uri) as string] : []))
    : [];
  const fields = Array.isArray(raw.fields)
    ? raw.fields.flatMap((f) => (isObject(f) && str(f.name) ? [str(f.name) as string] : []))
    : [];
  const totp = str(login.totp);
  const shape = totp ? codeShape(totp) : { digits: 6, period: 30 };
  return {
    id,
    name: name.slice(0, 200),
    username: str(login.username)?.slice(0, 500) ?? null,
    uris: uris.slice(0, 20).map((u) => u.slice(0, 2000)),
    hasPassword: str(login.password) !== null,
    hasNotes: str(raw.notes) !== null,
    fieldNames: [...new Set(fields)].slice(0, 50),
    hasCode: totp !== null,
    digits: shape.digits,
    period: shape.period,
  };
}

/** One value of an item (`bw get item`): password, username, notes or a custom field's name. */
export function itemValue(raw: unknown, field: string): string | null {
  if (!isObject(raw)) return null;
  const login = isObject(raw.login) ? raw.login : {};
  if (field === 'password') return str(login.password);
  if (field === 'username') return str(login.username);
  if (field === 'notes') return str(raw.notes);
  const fields = Array.isArray(raw.fields) ? raw.fields : [];
  const found = fields.find((f) => isObject(f) && f.name === field);
  return isObject(found) ? str(found.value) : null;
}

/** An entry id of this store: its access and item; null for any other id. */
export function parseEntryId(id: string): { accessId: string; itemId: string } | null {
  if (!id.startsWith(ENTRY_PREFIX)) return null;
  const rest = id.slice(ENTRY_PREFIX.length);
  const at = rest.indexOf(':');
  if (at <= 0 || at === rest.length - 1) return null;
  return { accessId: rest.slice(0, at), itemId: rest.slice(at + 1) };
}

/** A cached item as the vault's lists show an entry: names only, read-only, store vaultwarden. */
export function itemSummary(accessId: string, item: CachedItem): VaultEntrySummary {
  return {
    id: `${ENTRY_PREFIX}${accessId}:${item.id}`,
    vaultId: accessId,
    name: item.name,
    site: item.uris[0] ?? null,
    username: item.username,
    hasPassword: item.hasPassword,
    totp: item.hasCode ? { algorithm: 'SHA1', digits: item.digits, period: item.period } : null,
    hasNotes: item.hasNotes,
    fieldNames: item.fieldNames,
    createdBy: null,
    createdAt: null,
    updatedAt: null,
    kind: 'login',
    mailbox: null,
    store: 'vaultwarden',
  };
}

/** What this server holds for one access, in memory only. */
interface State {
  /** The `bw` session key while unlocked; never written anywhere. */
  session: string | null;
  /** Configured and logged in, as far as this server knows. */
  loggedIn: boolean;
  lastSyncAt: number | null;
  cache: { at: number; items: CachedItem[] } | null;
  failure: VaultwardenFailure | null;
  message: string | null;
  queue: Promise<unknown>;
}

const bad = (message: string) => new VaultError('bad-input', message);

function text(value: unknown, label: string, max: number, trim = true): string {
  if (typeof value !== 'string') throw bad(`${label} is required.`);
  const clean = trim ? value.trim() : value;
  if (clean === '') throw bad(`${label} is required.`);
  if (clean.length > max) throw bad(`${label} is longer than ${max} characters.`);
  return clean;
}

/** A server address: http or https, no user name or password in it; trailing slashes dropped. */
export function serverUrl(value: unknown): string {
  const raw = text(value, 'The server’s address', MAX.url);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw bad('The server’s address is a full address, such as https://vault.example.com.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw bad('The server’s address starts with https:// (or http://).');
  }
  if (url.username || url.password) throw bad('The server’s address holds no user name.');
  return raw.replace(/\/+$/, '');
}

export class Warden {
  readonly #vault: Vault;
  readonly #dir: string;
  readonly #bw: () => string;
  readonly #path: () => string;
  readonly #timeoutMs: number;
  readonly #cacheMs: number;
  readonly #syncEveryMs: number;
  readonly #states = new Map<string, State>();
  /** `bw lock` and `bw logout` calls still running; settled() waits for them. */
  readonly #pending = new Set<Promise<unknown>>();
  /** Goes up at every lock: an answer begun before it is dropped. */
  #generation = 0;
  #version: { path: string; version: string | null; at: number } | null = null;

  constructor(vault: Vault, options: WardenOptions = {}) {
    this.#vault = vault;
    this.#dir = options.dir ?? join(homeDir(), 'vaultwarden');
    this.#bw = options.bw ?? (() => '');
    this.#path = options.path ?? (() => process.env.PATH ?? '');
    this.#timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
    this.#cacheMs = options.cacheMs ?? CACHE_MS;
    this.#syncEveryMs = options.syncEveryMs ?? SYNC_EVERY_MS;
    vault.onLock(() => this.lockAll());
  }

  /** The app-data folder of one access, made 0700 (and its parent). */
  folderOf(id: string): string {
    const folder = join(this.#dir, id);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    return folder;
  }

  /** The `bw` that would run, its version and whether it is too old. */
  async bwInfo(): Promise<VaultwardenBw> {
    const path = findBw(this.#bw(), this.#path());
    if (!path)
      return { found: false, path: null, version: null, tooOld: false, minVersion: MIN_BW };
    const version = await this.#versionOf(path);
    return {
      found: true,
      path,
      version,
      tooOld: version !== null && !atLeast(version, MIN_BW),
      minVersion: MIN_BW,
    };
  }

  /** Waits for every `bw lock` and `bw logout` started (tests, and a server that stops). */
  async settled(): Promise<void> {
    while (this.#pending.size > 0) await Promise.allSettled([...this.#pending]);
  }

  // ------------------------------------------------------------------------------ accesses

  #records(): { key: Buffer; data: AccessData; id: string; v: number }[] {
    const { key, file } = this.#vault.use();
    return (file.accesses ?? []).map((r) => ({
      key,
      id: r.id,
      v: r.v,
      data: openRecord<AccessData>(key, r, accessAd),
    }));
  }

  #access(id: string): AccessData {
    const found = this.#records().find((r) => r.id === id);
    if (!found) throw new VaultError('not-found', 'No such Vaultwarden access.');
    return found.data;
  }

  #state(id: string): State {
    let state = this.#states.get(id);
    if (!state) {
      state = {
        session: null,
        loggedIn: false,
        lastSyncAt: null,
        cache: null,
        failure: null,
        message: null,
        queue: Promise.resolve(),
      };
      this.#states.set(id, state);
    }
    return state;
  }

  #view(id: string, data: AccessData): VaultwardenAccess {
    const state = this.#states.get(id);
    const items = state?.cache?.items ?? null;
    return {
      id,
      name: data.name,
      url: data.url,
      projectId: data.projectId,
      global: data.projectId === null,
      open: Boolean(state?.session),
      lastSyncAt: state?.lastSyncAt ?? null,
      items: items ? items.length : null,
      withCode: items ? items.filter((i) => i.hasCode).length : null,
      failure: state?.failure ?? null,
      message: state?.message ?? null,
      createdAt: data.createdAt,
    };
  }

  /** Every access, by name; never its API key or master password. */
  listAccesses(): VaultwardenAccess[] {
    return this.#records()
      .map((r) => this.#view(r.id, r.data))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The accesses a caller may use: every session's, plus its project's when it works in one. */
  accessesFor(projectId: string | null): VaultInfo[] {
    return this.listAccesses()
      .filter((a) => withinReach(a, projectId))
      .map((a) => ({
        id: a.id,
        name: a.name,
        projectId: a.projectId ?? null,
        global: a.global,
        entries: a.items ?? null,
        createdAt: a.createdAt ?? null,
        store: 'vaultwarden',
      }));
  }

  /** Stores a new access in the vault's file; nothing is sent to the server until a Test or a use. */
  addAccess(input: Record<string, unknown>, by: VaultCaller = PAGE): VaultwardenAccess {
    const name = text(input.name, 'A name', MAX.name);
    const url = serverUrl(input.url);
    const clientId = text(input.clientId, 'The client id', MAX.key);
    const clientSecret = text(input.clientSecret, 'The client secret', MAX.key);
    const password = text(input.password, 'The master password', MAX.password, false);
    const projectId =
      input.projectId === undefined || input.projectId === null
        ? null
        : text(input.projectId, 'The project', 200);
    const records = this.#records();
    if (records.some((r) => r.data.name.toLowerCase() === name.toLowerCase())) {
      throw bad('A Vaultwarden access by that name exists already.');
    }
    const at = this.#vault.now();
    const data: AccessData = {
      name,
      url,
      clientId,
      clientSecret,
      password,
      projectId,
      createdAt: at,
      updatedAt: at,
    };
    const { key, file } = this.#vault.use();
    const id = newVaultId();
    this.#vault.save({
      ...file,
      accesses: [...(file.accesses ?? []), sealRecord(key, accessAd, id, 1, data)],
    });
    this.#vault.record(by, {
      act: 'vault-add',
      vaultId: id,
      detail: `Vaultwarden access ${name}${projectId ? '; one project' : '; every session'}`,
    });
    return this.#view(id, data);
  }

  /** Drops an access from the file, then logs `bw` out and deletes its folder. */
  async removeAccess(id: string, by: VaultCaller = PAGE): Promise<void> {
    const data = this.#access(id);
    const { file } = this.#vault.use();
    this.#vault.save({ ...file, accesses: (file.accesses ?? []).filter((r) => r.id !== id) });
    this.#vault.record(by, {
      act: 'vault-delete',
      vaultId: id,
      detail: `Vaultwarden access ${data.name}`,
    });
    const state = this.#state(id);
    state.session = null;
    state.cache = null;
    const done = this.#serial(state, async () => {
      await this.#call(id, ['logout'], {}, []).catch(() => undefined);
      rmSync(join(this.#dir, id), { recursive: true, force: true });
    });
    this.#track(done);
    await done;
    this.#states.delete(id);
  }

  // ---------------------------------------------------------------------------- lock

  /** Drops every session and name list, and runs `bw lock` for each that was open. Never throws. */
  lockAll(): void {
    this.#generation += 1;
    for (const [id, state] of this.#states) {
      const wasOpen = state.session !== null;
      state.session = null;
      state.cache = null;
      if (!wasOpen) continue;
      this.#track(
        this.#serial(state, () => this.#call(id, ['lock'], {}, []).catch(() => undefined)),
      );
    }
  }

  #track(work: Promise<unknown>): void {
    const quiet = work.catch(() => undefined);
    this.#pending.add(quiet);
    void quiet.finally(() => this.#pending.delete(quiet));
  }

  // ------------------------------------------------------------------------------- bw

  async #versionOf(path: string): Promise<string | null> {
    const at = this.#vault.now();
    if (this.#version && this.#version.path === path && at - this.#version.at < VERSION_MS) {
      return this.#version.version;
    }
    // Even --version writes its app-data folder: Vitrine's own, never the person's.
    const ran = await runCommand([path, '--version'], {
      timeoutMs: this.#timeoutMs,
      env: this.#env(this.folderOf('.probe'), {}),
    });
    const version = ran.code === 0 ? (ran.out.trim().match(/\d+(?:\.\d+)+/)?.[0] ?? null) : null;
    this.#version = { path, version, at };
    return version;
  }

  /** The small environment every call gets: Vitrine's app-data folder, the secrets given. */
  #env(folder: string, secrets: Record<string, string>): Record<string, string | undefined> {
    const env: Record<string, string | undefined> = {};
    for (const name of KEPT_ENV) if (process.env[name]) env[name] = process.env[name];
    return { ...env, BITWARDENCLI_APPDATA_DIR: folder, ...secrets };
  }

  /**
   * One `bw` call for an access: the arguments hold no secret (the secrets go in the environment);
   * a failure throws a WardenError whose words are scrubbed of `known` and of every secret given.
   */
  async #call(
    id: string,
    args: string[],
    secrets: Record<string, string>,
    known: readonly string[],
  ): Promise<string> {
    const path = findBw(this.#bw(), this.#path());
    if (!path) throw new WardenError('missing');
    const version = await this.#versionOf(path);
    if (version !== null && !atLeast(version, MIN_BW)) throw new WardenError('too-old');
    const ran = await runCommand([path, ...args, '--nointeraction'], {
      timeoutMs: this.#timeoutMs,
      env: this.#env(this.folderOf(id), secrets),
      maxBytes: 64 * 1024 * 1024,
    });
    if (ran.timedOut) throw new WardenError('timeout');
    if (ran.failed !== null) throw new WardenError('missing');
    if (ran.code !== 0) {
      const words = scrub(`${ran.err}\n${ran.out}`, [...known, ...Object.values(secrets)]);
      throw new WardenError(classify(words), words || null);
    }
    return ran.out;
  }

  #serial<T>(state: State, run: () => Promise<T>): Promise<T> {
    const next = state.queue.then(run, run);
    state.queue = next.catch(() => undefined);
    return next;
  }

  /** Remembers a failure for the page, or clears it; answers the error to throw. */
  #failed(id: string, error: unknown): unknown {
    const state = this.#state(id);
    if (error instanceof WardenError) {
      state.failure = error.failure;
      state.message = error.message;
    }
    return error;
  }

  /**
   * The access's `bw` session: configured, logged in with the API key and unlocked with the master
   * password as needed. Run inside the access's queue.
   */
  async #session(id: string, data: AccessData): Promise<string> {
    const state = this.#state(id);
    if (state.session) return state.session;
    const generation = this.#generation;
    const known = [data.clientId, data.clientSecret, data.password];
    if (!state.loggedIn) {
      try {
        await this.#call(id, ['config', 'server', data.url], {}, known);
      } catch (error) {
        // Already logged in (from an earlier start): the server cannot be set again, and is set.
        if (!(error instanceof WardenError && /log ?out|logged in/i.test(error.message)))
          throw error;
      }
      try {
        await this.#call(
          id,
          ['login', '--apikey'],
          { BW_CLIENTID: data.clientId, BW_CLIENTSECRET: data.clientSecret },
          known,
        );
      } catch (error) {
        if (!(error instanceof WardenError && /already logged in/i.test(error.message)))
          throw error;
      }
      state.loggedIn = true;
    }
    let raw: string;
    try {
      raw = await this.#call(
        id,
        ['unlock', '--passwordenv', PASSWORD_VAR, '--raw'],
        { [PASSWORD_VAR]: data.password },
        known,
      );
    } catch (error) {
      if (error instanceof WardenError && /not logged in/i.test(error.message)) {
        state.loggedIn = false;
      }
      throw error;
    }
    const session = raw.trim();
    if (!session) throw new WardenError('other', 'no session key');
    if (generation !== this.#generation) {
      // The vault locked while bw unlocked: lock bw again before saying so.
      await this.#call(id, ['lock'], {}, []).catch(() => undefined);
      throw new VaultError('locked');
    }
    state.session = session;
    return session;
  }

  /** Syncs when asked or when the last sync is older than syncEveryMs, then lists the names. */
  async #refresh(id: string, data: AccessData, force: boolean): Promise<CachedItem[]> {
    const state = this.#state(id);
    const generation = this.#generation;
    const session = await this.#session(id, data);
    const known = [data.clientId, data.clientSecret, data.password, session];
    const now = this.#vault.now();
    if (force || state.lastSyncAt === null || now - state.lastSyncAt >= this.#syncEveryMs) {
      await this.#call(id, ['sync'], { BW_SESSION: session }, known);
      state.lastSyncAt = this.#vault.now();
    }
    const out = await this.#call(id, ['list', 'items'], { BW_SESSION: session }, known);
    let parsed: unknown;
    try {
      parsed = JSON.parse(out);
    } catch {
      throw new WardenError('other', 'its list of items was not JSON');
    }
    if (!Array.isArray(parsed)) throw new WardenError('other', 'its list of items was not a list');
    const items = parsed.flatMap((raw) => cachedItem(raw) ?? []);
    if (generation !== this.#generation) throw new VaultError('locked');
    state.cache = { at: this.#vault.now(), items };
    state.failure = null;
    state.message = null;
    return items;
  }

  /** An access's names: the cache while fresh, else synced (when due) and listed again. */
  async items(id: string, force = false): Promise<CachedItem[]> {
    const data = this.#access(id);
    const state = this.#state(id);
    const cached = state.cache;
    if (!force && cached && this.#vault.now() - cached.at < this.#cacheMs) return cached.items;
    try {
      return await this.#serial(state, () => this.#refresh(id, data, force));
    } catch (error) {
      throw this.#failed(id, error);
    }
  }

  /** What the cache holds for an access now, for tests: names only. */
  cached(id: string): CachedItem[] | null {
    return this.#states.get(id)?.cache?.items ?? null;
  }

  /** Test or Sync now: logs in, unlocks and syncs as needed; how many items and how many codes. */
  async check(
    id: string,
    by: VaultCaller,
    what: 'test' | 'sync',
  ): Promise<{ items: number; withCode: number }> {
    const data = this.#access(id);
    try {
      const items = await this.items(id, true);
      const withCode = items.filter((i) => i.hasCode).length;
      this.#vault.record(by, {
        act: 'listed',
        vaultId: id,
        detail: `Vaultwarden ${what} ${data.name}; ${items.length} items`,
      });
      return { items: items.length, withCode };
    } catch (error) {
      this.#vault.record(by, {
        act: 'listed',
        outcome: 'refused',
        vaultId: id,
        detail: `Vaultwarden ${what} ${data.name}; ${error instanceof WardenError ? error.failure : 'failed'}`,
      });
      throw error;
    }
  }

  /**
   * The entries of the given accesses whose name or address holds `q` (any case), names only; an
   * access that cannot be read now is said in `notes` and left out.
   */
  async entries(
    accesses: readonly VaultInfo[],
    q: string | null = null,
  ): Promise<{ entries: VaultEntrySummary[]; notes: string[] }> {
    const wanted = q?.trim().toLowerCase() ?? '';
    const entries: VaultEntrySummary[] = [];
    const notes: string[] = [];
    for (const access of accesses) {
      try {
        const items = await this.items(access.id);
        for (const item of items) {
          const fits =
            wanted === '' ||
            item.name.toLowerCase().includes(wanted) ||
            item.uris.some((u) => u.toLowerCase().includes(wanted));
          if (fits) entries.push(itemSummary(access.id, item));
        }
      } catch (error) {
        if (error instanceof VaultError) throw error;
        if (!(error instanceof WardenError)) throw error;
        notes.push(`Vaultwarden ${access.name} could not be read: ${error.message}`);
      }
    }
    return { entries, notes };
  }

  /** The cached item an entry id names; it must be in the access's current list. */
  async #item(entryId: string): Promise<{ accessId: string; data: AccessData; item: CachedItem }> {
    const ids = parseEntryId(entryId);
    if (!ids) throw new VaultError('not-found');
    const data = this.#access(ids.accessId);
    const item = (await this.items(ids.accessId)).find((i) => i.id === ids.itemId);
    if (!item) throw new VaultError('not-found', 'No such item in that Vaultwarden access.');
    return { accessId: ids.accessId, data, item };
  }

  /**
   * One value of a Vaultwarden entry for `vitrine vault get` or `run`: password, username, notes or
   * a custom field's name, from `bw get item` for this use alone. Recorded before it is answered.
   */
  async value(
    entryId: string,
    field: string,
    by: VaultCaller,
    use: { act: 'reveal' | 'run'; note: string },
  ): Promise<string> {
    const { accessId, data, item } = await this.#item(entryId);
    const state = this.#state(accessId);
    let value: string | null;
    try {
      value = await this.#serial(state, async () => {
        const session = await this.#session(accessId, data);
        const out = await this.#call(accessId, ['get', 'item', item.id], { BW_SESSION: session }, [
          data.clientId,
          data.clientSecret,
          data.password,
          session,
        ]);
        let raw: unknown;
        try {
          raw = JSON.parse(out);
        } catch {
          throw new WardenError('other', 'its item was not JSON');
        }
        return itemValue(raw, field);
      });
    } catch (error) {
      throw this.#failed(accessId, error);
    }
    if (value === null) throw new VaultError('not-found', 'That entry holds no such field.');
    this.#vault.use();
    this.#vault.record(by, {
      act: use.act,
      vaultId: accessId,
      entryId,
      entryName: item.name,
      detail: `${field}; Vaultwarden ${data.name}; ${use.note}`,
    });
    return value;
  }

  /** The current one-time code of a Vaultwarden entry, from `bw get totp`; recorded first. */
  async code(entryId: string, by: VaultCaller, note: string | null): Promise<VaultCodeResponse> {
    const { accessId, data, item } = await this.#item(entryId);
    if (!item.hasCode) throw new VaultError('not-found', 'That entry has no 2FA secret.');
    const state = this.#state(accessId);
    let code: string;
    try {
      code = await this.#serial(state, async () => {
        const session = await this.#session(accessId, data);
        const out = await this.#call(accessId, ['get', 'totp', item.id], { BW_SESSION: session }, [
          data.clientId,
          data.clientSecret,
          data.password,
          session,
        ]);
        return out.trim();
      });
    } catch (error) {
      throw this.#failed(accessId, error);
    }
    if (!/^[0-9A-Za-z]{4,10}$/.test(code))
      throw new WardenError('other', 'its code was not a code');
    this.#vault.use();
    this.#vault.record(by, {
      act: 'code',
      vaultId: accessId,
      entryId,
      entryName: item.name,
      detail: `Vaultwarden ${data.name}${note ? `; ${note}` : ''}`,
    });
    const seconds = Math.floor(this.#vault.now() / 1000);
    return {
      code,
      secondsLeft: item.period - (seconds % item.period),
      period: item.period,
      digits: item.digits,
    };
  }
}
