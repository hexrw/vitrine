// The plan's limits of every account, from the cache file an account switcher keeps (docs/usage.md,
// "Plan limits", "The accounts file"): the one the planLimitsAccountsFile setting names, else, with
// planLimitsFindAccounts on, the one at the place the switcher below keeps it by default, and no
// other. The file is only read: at most once per FILE_EVERY_MS, and only when its modification time
// changed; it is size-capped and every field is checked, and a file that cannot be read or is not
// one Vitrine knows gives no accounts and one plain reason, never an error.
//
// One adapter: claude-swap (`cswap`). Its cache file is JSON: `schemaVersion` and `accounts`, per
// account an `email`, an `organizationUuid`, `fetchedAt` (seconds) and `lastGood` with
// `five_hour`, `seven_day` and `scoped[]` (each `pct`, 0 to 100, and `resets_at`, ISO; a scoped
// row also its `name`). Only those fields are read; the file holds no credential, and any other
// field (its claims, back-off and fingerprint bookkeeping) is never looked at. An account with no
// reading yet is told of by its e-mail alone.
import { open, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { accountKey, accountLabel } from '../../shared/plan-accounts.ts';
import type { PlanAccountsFrom, PlanLimits, PlanLimitWindow } from '../../shared/types.ts';
import { timeOf, windowName } from './limits.ts';

/** The least time between two looks at the file. */
export const FILE_EVERY_MS = 60_000;
/** A larger file is not read. */
export const FILE_MAX_BYTES = 2 * 1024 * 1024;
const MAX_ACCOUNTS = 50;
const MAX_SCOPED = 20;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}$/;
const ORG_ID = /^[0-9A-Za-z-]{8,64}$/;

/** One account's reading from the file. */
export interface FileAccount {
  key: string;
  label: string | null;
  limits: PlanLimits;
}

/** An account the file knows and holds no reading of. */
export type FileUnread = Pick<FileAccount, 'key' | 'label'>;

export type FileRead =
  | { ok: true; accounts: FileAccount[]; unread: FileUnread[] }
  | { ok: false; why: string };

type Fields = Record<string, unknown>;
const fieldsOf = (v: unknown): Fields | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Fields) : null;
const textOf = (v: unknown, max = 200): string | null =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : null;

/** A share used: a finite number, read as 0 to 100. */
function percentOf(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1000) return null;
  return Math.min(100, v);
}

const FOREIGN = 'it is not an account switcher’s cache file Vitrine knows';

/** A path as the setting gives it: `~` is the home folder; a relative path is none. */
export function expandPath(path: string, home: string): string | null {
  const p = path.trim();
  if (p === '') return null;
  if (p === '~') return home;
  if (p.startsWith('~/')) return join(home, p.slice(2));
  return isAbsolute(p) ? p : null;
}

/** Where a known switcher keeps its file by default: the path to read and how it is said. */
export interface KnownPlace {
  path: string;
  said: string;
}

/**
 * claude-swap's own default places: `~/.claude-swap-backup`, on Linux its folder in the data home
 * (XDG_DATA_HOME, else `~/.local/share`) and then the older one.
 */
export function knownPlaces(
  home: string,
  platform: string = process.platform,
  dataHome?: string,
): KnownPlace[] {
  const file = (folder: string): KnownPlace => {
    const path = join(folder, 'cache', 'usage.json');
    return { path, said: path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path };
  };
  const old = file(join(home, '.claude-swap-backup'));
  if (platform !== 'linux') return [old];
  const data = dataHome ? expandPath(dataHome, home) : null;
  return [file(join(data ?? join(home, '.local', 'share'), 'claude-swap')), old];
}

/**
 * The home folder the files are looked for under: the person's, or VITRINE_SWITCHER_HOME, which the
 * tests set so that none of them reads the files of whoever runs them.
 */
const switcherHome = (): string =>
  process.env.VITRINE_SWITCHER_HOME || process.env.HOME || homedir();

function swapWindow(
  key: string,
  name: { kind: PlanLimitWindow['kind']; label: string },
  value: unknown,
  readAt: number,
): PlanLimitWindow | null {
  const w = fieldsOf(value);
  const used = percentOf(w?.pct);
  if (!w || used === null) return null;
  return {
    key,
    kind: name.kind,
    label: name.label,
    usedPercent: used,
    resetsAt: timeOf(w.resets_at),
    severity: null,
    readAt,
  };
}

/**
 * claude-swap's cache file, parsed, as every account's reading. Accounts without an e-mail are left
 * out, those without a time read or a window are `unread`; a file without `accounts` is foreign.
 * `now` caps a time read in the future.
 */
export function accountsOfClaudeSwap(data: unknown, now: number): FileRead {
  const d = fieldsOf(data);
  const accounts = fieldsOf(d?.accounts);
  if (!d || !accounts) return { ok: false, why: FOREIGN };
  if (d.schemaVersion !== undefined && typeof d.schemaVersion !== 'number') {
    return { ok: false, why: FOREIGN };
  }
  const found: { email: string; org: string | null; limits: PlanLimits | null }[] = [];
  for (const value of Object.values(accounts).slice(0, MAX_ACCOUNTS)) {
    const a = fieldsOf(value);
    const email = textOf(a?.email, 320);
    if (!a || !email || !EMAIL.test(email)) continue;
    const good = fieldsOf(a.lastGood) ?? {};
    const fetched = timeOf(a.fetchedAt);
    const readAt = Math.round(Math.min(fetched ?? now, now));
    const windows: PlanLimitWindow[] = [];
    for (const key of ['five_hour', 'seven_day']) {
      const w = swapWindow(key, windowName(key), good[key], readAt);
      if (w) windows.push(w);
    }
    if (Array.isArray(good.scoped)) {
      for (const row of good.scoped.slice(0, MAX_SCOPED)) {
        const label = textOf(fieldsOf(row)?.name, 64);
        if (!label) continue;
        const w = swapWindow(`model:${label}`, { kind: 'weekly-model', label }, row, readAt);
        if (w) windows.push(w);
      }
    }
    const org = textOf(a.organizationUuid, 64);
    found.push({
      email,
      org: org && ORG_ID.test(org) ? org : null,
      limits: fetched === null || windows.length === 0 ? null : { readAt, plan: null, windows },
    });
  }
  // One e-mail in two organizations: each is its own account, told apart by its organization.
  const count = new Map<string, number>();
  for (const f of found) {
    const email = f.email.toLowerCase();
    // One without a reading changes no key of one that has one.
    if (f.limits) count.set(email, (count.get(email) ?? 0) + 1);
  }
  const read: FileAccount[] = [];
  const unread: FileUnread[] = [];
  for (const f of found) {
    const key = accountKey({ email: f.email }) ?? f.email.toLowerCase();
    const label = accountLabel({ email: f.email });
    const twice = (count.get(f.email.toLowerCase()) ?? 0) > 1 && f.org !== null;
    const named = {
      key: twice ? `${key}#${f.org?.slice(0, 8)}` : key,
      label: twice && label ? `${label} (${f.org?.slice(0, 4)})` : label,
    };
    if (f.limits) read.push({ ...named, limits: f.limits });
    else if (!count.has(f.email.toLowerCase()) && !unread.some((u) => u.key === key)) {
      unread.push(named);
    }
  }
  return { ok: true, accounts: read, unread };
}

/** Reads at most `max` bytes of a file; throws when it holds more. */
async function readCapped(path: string, max: number): Promise<string> {
  const file = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(max + 1);
    let size = 0;
    while (size <= max) {
      const { bytesRead } = await file.read(buffer, size, max + 1 - size, size);
      if (bytesRead === 0) break;
      size += bytesRead;
    }
    if (size > max) throw new Error('too large');
    return buffer.subarray(0, size).toString('utf8');
  } finally {
    await file.close();
  }
}

export interface AccountsFileOptions {
  /** The home folder `~` and the known places stand under (tests hand a temporary one). */
  home?: () => string;
  /** The system, for the known places. */
  platform?: string;
  /** Reads the file's text, at most `max` bytes (tests count the reads). */
  read?: (path: string, max: number) => Promise<string>;
}

/** The setting's two halves: the file named, and whether to look at the known places without one. */
export interface AccountsAsk {
  file?: string | null;
  find?: boolean;
}

/** The accounts file as last read: looked at at most once a minute, read when it changed. */
export class AccountsFile {
  #places: KnownPlace[] = [];
  #setting: string | null = null;
  #from: PlanAccountsFrom | null = null;
  #mtime: number | null = null;
  #lookedAt: number | null = null;
  #accounts: FileAccount[] = [];
  #unread: FileUnread[] = [];
  #problem: string | null = null;

  constructor(readonly o: AccountsFileOptions = {}) {}

  /** Every account the file gave at its last read; none when it is off or could not be read. */
  get accounts(): readonly FileAccount[] {
    return this.#accounts;
  }

  /** The accounts it knows and has no reading of. */
  get unread(): readonly FileUnread[] {
    return this.#unread;
  }

  /** Why the file gave nothing, in plain words; null when it is off, not there to find, or read. */
  get problem(): string | null {
    return this.#problem;
  }

  /** The file as the setting names it, or the one found; null with neither. */
  get from(): PlanAccountsFrom | null {
    return this.#from;
  }

  #clear(why: string | null): void {
    this.#accounts = [];
    this.#unread = [];
    this.#problem = why;
    this.#mtime = null;
  }

  #state(): string {
    return JSON.stringify([this.#accounts, this.#unread, this.#problem, this.#from]);
  }

  /**
   * Looks at the file the setting names, or without one at the known places (`find`), when a minute
   * has passed since the last look (or the setting changed), and reads it only when its
   * modification time changed. Never throws. Returns whether what it gives changed.
   */
  async poll(ask: AccountsAsk, now: number): Promise<boolean> {
    const before = this.#state();
    const said = (ask.file ?? '').trim();
    const setting = said !== '' ? said : ask.find ? null : '';
    if (this.#lookedAt === null || setting !== this.#setting) {
      this.#setting = setting;
      this.#lookedAt = null;
      this.#from = null;
      this.#clear(null);
      const home = this.o.home?.() ?? switcherHome();
      if (setting === null) {
        // Another home than the person's own has no data folder of theirs.
        const own = this.o.home === undefined && !process.env.VITRINE_SWITCHER_HOME;
        const dataHome = own ? process.env.XDG_DATA_HOME : undefined;
        this.#places = knownPlaces(home, this.o.platform, dataHome);
      } else {
        const path = setting === '' ? null : expandPath(setting, home);
        this.#places = path ? [{ path, said: setting }] : [];
        if (setting !== '') this.#from = { path: setting, found: false };
        if (setting !== '' && !path) this.#problem = 'its path is not absolute';
      }
    }
    const looked = this.#lookedAt;
    if (looked === null || now - looked >= FILE_EVERY_MS || now < looked) {
      this.#lookedAt = now;
      if (setting === null) await this.#find(now);
      else if (this.#places[0]) await this.#look(this.#places[0].path, now);
    }
    return this.#state() !== before;
  }

  /** The first known place with a file; nothing there is nothing wrong: no switcher is used. */
  async #find(now: number): Promise<void> {
    for (const { path, said } of this.#places) {
      const there = await stat(path).then(
        (info) => info.isFile(),
        () => false,
      );
      if (!there) continue;
      if (this.#from?.path !== said) this.#mtime = null;
      this.#from = { path: said, found: true };
      return this.#look(path, now);
    }
    this.#from = null;
    this.#clear(null);
  }

  async #look(path: string, now: number): Promise<void> {
    let mtime: number;
    try {
      const info = await stat(path);
      if (!info.isFile()) return this.#clear('it is not a file');
      if (info.size > FILE_MAX_BYTES) return this.#clear('it is larger than 2 MB');
      mtime = info.mtimeMs;
    } catch {
      return this.#clear('it cannot be read (missing, or not allowed)');
    }
    if (mtime === this.#mtime) return;
    let text: string;
    try {
      text = await (this.o.read ?? readCapped)(path, FILE_MAX_BYTES);
    } catch {
      return this.#clear('it cannot be read (missing, too large, or not allowed)');
    }
    let data: unknown = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    const read = accountsOfClaudeSwap(data, now);
    if (read.ok) {
      this.#accounts = read.accounts;
      this.#unread = read.unread;
      this.#problem = null;
    } else {
      this.#clear(read.why);
    }
    // The same file is not read again until it changes, whatever it gave.
    this.#mtime = mtime;
  }
}
