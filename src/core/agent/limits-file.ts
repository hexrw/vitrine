// The plan's limits of every account, from the cache file an account switcher keeps (docs/usage.md,
// "Plan limits", "The accounts file"). Off unless the planLimitsAccountsFile setting names a file.
// The file is only read: at most once per FILE_EVERY_MS, and only when its modification time
// changed; it is size-capped and every field is checked, and a file that cannot be read or is not
// one Vitrine knows gives no accounts and one plain reason, never an error.
//
// One adapter: claude-swap (`cswap`). Its cache file is JSON: `schemaVersion` and `accounts`, per
// account an `email`, an `organizationUuid`, `fetchedAt` (seconds) and `lastGood` with
// `five_hour`, `seven_day` and `scoped[]` (each `pct`, 0 to 100, and `resets_at`, ISO; a scoped
// row also its `name`). Only those fields are read; the file holds no credential, and any other
// field (its claims, back-off and fingerprint bookkeeping) is never looked at.
import { open, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { accountKey, accountLabel } from '../../shared/plan-accounts.ts';
import type { PlanLimits, PlanLimitWindow } from '../../shared/types.ts';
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

export type FileRead = { ok: true; accounts: FileAccount[] } | { ok: false; why: string };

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
 * claude-swap's cache file, parsed, as every account's reading. Accounts without an e-mail, a
 * time read or a window are left out; a file without `accounts` is foreign. `now` caps a time
 * read in the future.
 */
export function accountsOfClaudeSwap(data: unknown, now: number): FileRead {
  const d = fieldsOf(data);
  const accounts = fieldsOf(d?.accounts);
  if (!d || !accounts) return { ok: false, why: FOREIGN };
  if (d.schemaVersion !== undefined && typeof d.schemaVersion !== 'number') {
    return { ok: false, why: FOREIGN };
  }
  const found: { email: string; org: string | null; limits: PlanLimits }[] = [];
  for (const value of Object.values(accounts).slice(0, MAX_ACCOUNTS)) {
    const a = fieldsOf(value);
    const email = textOf(a?.email, 320);
    const good = fieldsOf(a?.lastGood);
    const fetched = timeOf(a?.fetchedAt);
    if (!a || !email || !EMAIL.test(email) || !good || fetched === null) continue;
    const readAt = Math.round(Math.min(fetched, now));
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
    if (windows.length === 0) continue;
    const org = textOf(a.organizationUuid, 64);
    found.push({
      email,
      org: org && ORG_ID.test(org) ? org : null,
      limits: { readAt, plan: null, windows },
    });
  }
  // One e-mail in two organizations: each is its own account, told apart by its organization.
  const count = new Map<string, number>();
  for (const f of found)
    count.set(f.email.toLowerCase(), (count.get(f.email.toLowerCase()) ?? 0) + 1);
  return {
    ok: true,
    accounts: found.map((f) => {
      const key = accountKey({ email: f.email }) ?? f.email.toLowerCase();
      const label = accountLabel({ email: f.email });
      const twice = (count.get(f.email.toLowerCase()) ?? 0) > 1 && f.org !== null;
      return {
        key: twice ? `${key}#${f.org?.slice(0, 8)}` : key,
        label: twice && label ? `${label} (${f.org?.slice(0, 4)})` : label,
        limits: f.limits,
      };
    }),
  };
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
  /** The home folder `~` stands for (tests hand a temporary one). */
  home?: () => string;
  /** Reads the file's text, at most `max` bytes (tests count the reads). */
  read?: (path: string, max: number) => Promise<string>;
}

/** The accounts file as last read: looked at at most once a minute, read when it changed. */
export class AccountsFile {
  #path: string | null = null;
  #setting = '';
  #mtime: number | null = null;
  #lookedAt: number | null = null;
  #accounts: FileAccount[] = [];
  #problem: string | null = null;

  constructor(readonly o: AccountsFileOptions = {}) {}

  /** Every account the file gave at its last read; none when it is off or could not be read. */
  get accounts(): readonly FileAccount[] {
    return this.#accounts;
  }

  /** Why the file gave nothing, in plain words; null when it is off or was read. */
  get problem(): string | null {
    return this.#problem;
  }

  #fail(why: string): void {
    this.#accounts = [];
    this.#problem = why;
    this.#mtime = null;
  }

  /**
   * Looks at the file the setting names when a minute has passed since the last look (or the
   * setting changed), and reads it only when its modification time changed. Never throws.
   * Returns whether what it gives changed.
   */
  async poll(setting: string | null | undefined, now: number): Promise<boolean> {
    const before = JSON.stringify([this.#accounts, this.#problem]);
    const said = (setting ?? '').trim();
    if (said !== this.#setting) {
      this.#setting = said;
      this.#path = said === '' ? null : expandPath(said, (this.o.home ?? homedir)());
      this.#mtime = null;
      this.#lookedAt = null;
      this.#accounts = [];
      this.#problem = said !== '' && this.#path === null ? 'its path is not absolute' : null;
    }
    const path = this.#path;
    const looked = this.#lookedAt;
    if (path && (looked === null || now - looked >= FILE_EVERY_MS || now < looked)) {
      this.#lookedAt = now;
      await this.#look(path, now);
    }
    return JSON.stringify([this.#accounts, this.#problem]) !== before;
  }

  async #look(path: string, now: number): Promise<void> {
    let mtime: number;
    try {
      const info = await stat(path);
      if (!info.isFile()) return this.#fail('it is not a file');
      if (info.size > FILE_MAX_BYTES) return this.#fail('it is larger than 2 MB');
      mtime = info.mtimeMs;
    } catch {
      return this.#fail('it cannot be read (missing, or not allowed)');
    }
    if (mtime === this.#mtime) return;
    let text: string;
    try {
      text = await (this.o.read ?? readCapped)(path, FILE_MAX_BYTES);
    } catch {
      return this.#fail('it cannot be read (missing, too large, or not allowed)');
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
      this.#problem = null;
    } else {
      this.#fail(read.why);
    }
    // The same file is not read again until it changes, whatever it gave.
    this.#mtime = mtime;
  }
}
