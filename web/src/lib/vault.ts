// The Vault page's logic (docs/vault.md, "The page"), without DOM types so bun can test it: what
// an entry's row shows (never a value: the summaries hold none), the vaults' order and names,
// search, a 2FA code's countdown, the entry form's checks and what it sends, the strength hint for
// a new master password, a generated password, how long a revealed value stays, the record's
// lines and an entry's menu.
import type {
  VaultEntryInput,
  VaultEntrySummary,
  VaultInfo,
  VaultTotpAlgorithm,
  VaultUse,
} from '@shared/types';
import {
  ENTRY_ACTIONS,
  VAULT,
  VAULT_ACTS,
  VAULT_DETAIL,
  VAULT_WHO,
  type VaultEntryAction,
} from './glossary-vault';
import type { MenuEntry } from './row-menu';

// ------------------------------------------------------------------ vaults

/** A project's name by its id, or null when the store no longer knows it. */
export type ProjectName = (projectId: string) => string | null;

/** What a vault is called on the page: Global by its name, a project's vault by the project's. */
export function vaultLabel(
  v: Pick<VaultInfo, 'name' | 'global' | 'projectId'>,
  project: ProjectName,
): string {
  if (v.global || !v.projectId) return v.name;
  const of = project(v.projectId) ?? VAULT.vaults.unknownProject;
  return v.name.trim().toLowerCase() === of.trim().toLowerCase() ? of : `${of} · ${v.name}`;
}

/** Who may use a vault's entries, under its name. */
export function vaultScope(
  v: Pick<VaultInfo, 'global' | 'projectId'>,
  project: ProjectName,
): string {
  if (v.global || !v.projectId) return VAULT.vaults.global;
  return VAULT.vaults.project(project(v.projectId) ?? VAULT.vaults.unknownProject);
}

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });

/** Global first, then the project vaults by what they are called. */
export function sortVaults<V extends Pick<VaultInfo, 'name' | 'global' | 'projectId'>>(
  vaults: readonly V[],
  project: ProjectName,
): V[] {
  return [...vaults].sort((a, b) =>
    a.global !== b.global
      ? a.global
        ? -1
        : 1
      : byText(vaultLabel(a, project), vaultLabel(b, project)),
  );
}

// ------------------------------------------------------------------ entries

export interface VaultRow {
  id: string;
  name: string;
  site: string | null;
  username: string | null;
  /** What the vault holding it is called. */
  vault: string;
  hasPassword: boolean;
  has2fa: boolean;
  /** A mailbox entry (docs/mail.md): shown with its icon and word, its address for a site. */
  mailbox: boolean;
}

/** An entry's row: its name, site, user name, its vault and whether it has a 2FA secret. */
export function vaultRow(
  e: VaultEntrySummary,
  vaults: readonly Pick<VaultInfo, 'id' | 'name' | 'global' | 'projectId'>[],
  project: ProjectName,
): VaultRow {
  const vault = vaults.find((v) => v.id === e.vaultId);
  return {
    id: e.id,
    name: e.name,
    site: (e.kind === 'mailbox' ? e.mailbox?.address : e.site)?.trim() || null,
    username: e.username?.trim() || null,
    vault: vault ? vaultLabel(vault, project) : '',
    hasPassword: e.hasPassword === true,
    has2fa: e.totp != null,
    mailbox: e.kind === 'mailbox',
  };
}

/** By name, then site, any case. */
export function sortEntries<E extends Pick<VaultEntrySummary, 'name' | 'site'>>(
  entries: readonly E[],
): E[] {
  return [...entries].sort((a, b) => byText(a.name, b.name) || byText(a.site ?? '', b.site ?? ''));
}

/** The entries whose name or site holds `q`, any case: the server's rule for its `q`. */
export function searchEntries<E extends Pick<VaultEntrySummary, 'name' | 'site'>>(
  entries: readonly E[],
  q: string,
): E[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [...entries];
  return entries.filter(
    (e) => e.name.toLowerCase().includes(needle) || (e.site ?? '').toLowerCase().includes(needle),
  );
}

/** A site as a link the page can open: as typed when it has a scheme, else https. */
export function siteHref(site: string | null | undefined): string | null {
  const text = site?.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return null;
  return `https://${text}`;
}

// ------------------------------------------------------------------ codes

export interface CodeClock {
  /** Whole seconds left in the code's step, never below 0. */
  left: number;
  /** How much of the step is left, 0 to 1: the ring's arc. */
  fraction: number;
  /** The last few seconds: the ring warns. */
  ending: boolean;
  /** The step is over: ask the code route again. */
  over: boolean;
}

/** A code's countdown, from the seconds left the code route answered at `fetchedAt`. */
export function codeClock(
  answer: { secondsLeft: number; period: number },
  fetchedAt: number,
  now: number,
): CodeClock {
  const gone = Math.max(0, Math.floor((now - fetchedAt) / 1000));
  const left = Math.max(0, answer.secondsLeft - gone);
  const period = answer.period > 0 ? answer.period : 30;
  return {
    left,
    fraction: Math.min(1, left / period),
    ending: left <= 5,
    over: left <= 0,
  };
}

/** A code in two halves for reading: 123 456, 1234 5678. */
export const codeText = (code: string): string =>
  code.length >= 6 ? `${code.slice(0, code.length / 2)} ${code.slice(code.length / 2)}` : code;

// ------------------------------------------------------------------ revealing

/** How long a revealed value shows before it hides itself again. */
export const REVEAL_MS = 30_000;

/** Seconds until a value revealed at `at` hides again; 0 when it should be hidden now. */
export const revealLeft = (at: number, now: number): number =>
  Math.max(0, Math.ceil((at + REVEAL_MS - now) / 1000));

/** Which value of an entry a Reveal shows: the password, the notes, or a custom field by name. */
export type RevealKey = 'password' | 'notes' | `field:${string}`;

export const revealRequest = (
  key: RevealKey,
): { field: 'password' | 'notes' | 'field'; name?: string } =>
  key.startsWith('field:')
    ? { field: 'field', name: key.slice('field:'.length) }
    : { field: key === 'notes' ? 'notes' : 'password' };

// ------------------------------------------------------------------ the 2FA secret

/**
 * Why a 2FA secret would be refused, or null when the server takes it. Mirrors `parseTotp` and
 * `base32Decode` in src/core/vault (they use node:crypto's Buffer, so the page cannot import
 * them): base32 after dropping spaces, dashes and trailing `=`, any case, at least one byte; or an
 * `otpauth://totp/` address with a secret and, when given, SHA1/SHA256/SHA512, 6 or 8 digits and a
 * period of 1 to 300 seconds. The words are the server's (glossary-vault.ts, check).
 */
export function totpProblem(input: string): string | null {
  const text = input.trim();
  if (!/^otpauth:/i.test(text)) return base32Problem(text);
  const match = /^otpauth:\/\/([^/?#]+)\/?([^?#]*)(?:\?([^#]*))?/i.exec(text);
  if (!match) return VAULT.check.unreadable;
  if (match[1]?.toLowerCase() !== 'totp') return VAULT.check.hotp;
  try {
    decodeURIComponent(match[2] ?? '');
  } catch {
    return VAULT.check.unreadable;
  }
  const params = new URLSearchParams(match[3] ?? '');
  const secret = params.get('secret');
  if (!secret) return VAULT.check.noSecret;
  return (
    base32Problem(secret) ??
    algorithmProblem(params.get('algorithm')) ??
    digitsProblem(params.get('digits')) ??
    periodProblem(params.get('period'))
  );
}

function base32Problem(text: string): string | null {
  const clean = text.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
  if (!/^[A-Z2-7]+$/.test(clean) || clean.length * 5 < 8) return VAULT.check.base32;
  return null;
}

const ALGORITHMS: readonly VaultTotpAlgorithm[] = ['SHA1', 'SHA256', 'SHA512'];

function algorithmProblem(v: string | null): string | null {
  if (v === null || v === '') return null;
  const name = v.toUpperCase().replace('-', '');
  return ALGORITHMS.some((a) => a === name) ? null : VAULT.check.algorithm;
}

function digitsProblem(v: string | null): string | null {
  if (v === null || v === '') return null;
  const n = Number(v);
  return n === 6 || n === 8 ? null : VAULT.check.digits;
}

function periodProblem(v: string | null): string | null {
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 300 ? null : VAULT.check.period;
}

/** The issuer and account an otpauth:// address names, to fill an empty name and user name. */
export function otpauthLabel(
  input: string,
): { issuer: string | null; account: string | null } | null {
  const match = /^otpauth:\/\/totp\/?([^?#]*)(?:\?([^#]*))?/i.exec(input.trim());
  if (!match) return null;
  let label: string;
  try {
    label = decodeURIComponent(match[1] ?? '');
  } catch {
    return null;
  }
  const params = new URLSearchParams(match[2] ?? '');
  const colon = label.indexOf(':');
  const issuer = params.get('issuer')?.trim() || (colon > 0 ? label.slice(0, colon).trim() : '');
  const account = (colon >= 0 ? label.slice(colon + 1) : label).trim();
  return { issuer: issuer || null, account: account || null };
}

// ------------------------------------------------------------------ the entry form

export interface EntryForm {
  name: string;
  site: string;
  username: string;
  /** Typed or generated; on an edit, empty keeps the stored one. */
  password: string;
  removePassword: boolean;
  /** Base32 or an otpauth:// address; on an edit, empty keeps the stored one. */
  totp: string;
  removeTotp: boolean;
  /** On an edit, empty keeps the stored ones. */
  notes: string;
  removeNotes: boolean;
  vaultId: string;
}

export const emptyEntryForm = (vaultId: string): EntryForm => ({
  name: '',
  site: '',
  username: '',
  password: '',
  removePassword: false,
  totp: '',
  removeTotp: false,
  notes: '',
  removeNotes: false,
  vaultId,
});

/** An entry's form for Edit: its name, site, user name and vault; never a value. */
export const entryFormOf = (e: VaultEntrySummary): EntryForm => ({
  ...emptyEntryForm(e.vaultId),
  name: e.name,
  site: e.site ?? '',
  username: e.username ?? '',
});

/** The form's problems by field; empty when it can be sent. */
export function entryFormProblems(form: EntryForm): { name?: string; totp?: string } {
  const out: { name?: string; totp?: string } = {};
  if (!form.name.trim()) out.name = VAULT.check.name;
  if (!form.removeTotp && form.totp.trim()) {
    const problem = totpProblem(form.totp);
    if (problem) out.totp = problem;
  }
  return out;
}

/**
 * What the form sends: on add, what is filled in; on an edit, the name, site and user name as
 * they stand, a value only when a new one was typed (or null when its Remove is ticked), and the
 * vault only when it changed (which moves the entry).
 */
export function entryInput(form: EntryForm, editing: VaultEntrySummary | null): VaultEntryInput {
  const text = (v: string) => v.trim() || null;
  if (!editing) {
    const input: VaultEntryInput = { vaultId: form.vaultId, name: form.name.trim() };
    if (text(form.site)) input.site = text(form.site);
    if (text(form.username)) input.username = text(form.username);
    if (form.password) input.password = form.password;
    if (form.totp.trim()) input.totp = form.totp.trim();
    if (form.notes) input.notes = form.notes;
    return input;
  }
  const input: VaultEntryInput = {
    name: form.name.trim(),
    site: text(form.site),
    username: text(form.username),
  };
  if (form.removePassword) input.password = null;
  else if (form.password) input.password = form.password;
  if (form.removeTotp) input.totp = null;
  else if (form.totp.trim()) input.totp = form.totp.trim();
  if (form.removeNotes) input.notes = null;
  else if (form.notes) input.notes = form.notes;
  if (form.vaultId !== editing.vaultId) input.vaultId = form.vaultId;
  return input;
}

// ------------------------------------------------------------------ passwords

export type Strength = 'short' | 'long' | 'weak' | 'fair' | 'strong';

/** The server's bounds for a master password (src/core/vault/vault.ts). */
export const MASTER_MIN = 10;
export const MASTER_MAX = 1024;

/**
 * A rough strength for a new master password: its length against the kinds of characters it
 * uses, less for one character repeated. A hint for the owner, not a check the server makes
 * beyond the length.
 */
export function strength(password: string): Strength {
  const chars = [...password];
  if (chars.length < MASTER_MIN) return 'short';
  if (chars.length > MASTER_MAX) return 'long';
  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/[0-9]/.test(password)) pool += 10;
  if (/[^a-zA-Z0-9\s]/.test(password)) pool += 33;
  if (/\s/.test(password)) pool += 1;
  if (chars.some((c) => (c.codePointAt(0) ?? 0) > 127)) pool += 100;
  const distinct = new Set(chars).size;
  const bits = Math.log2(Math.max(pool, 2)) * Math.min(chars.length, distinct * 2);
  if (bits < 50) return 'weak';
  if (bits < 72) return 'fair';
  return 'strong';
}

export const strengthText = (s: Strength): string => VAULT.strength[s];

/** Why a new master password cannot be set yet, or null: its length, then the two must match. */
export function newPasswordProblem(password: string, again: string): string | null {
  const s = strength(password);
  if (s === 'short' || s === 'long') return VAULT.strength[s];
  if (password !== again) return VAULT.strength.mismatch;
  return null;
}

/** A recovery key as setup shows it: 52 base32 characters, in groups of four or not. */
export function looksLikeRecoveryKey(text: string): boolean {
  const clean = text.replace(/[\s-]/g, '').toUpperCase();
  return clean.length === 52 && /^[A-Z2-7]+$/.test(clean);
}

const GENERATED = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.!@#%+=';

/**
 * A new random password: `length` characters from letters, digits and a few signs (no 0/O, 1/l/I),
 * drawn without modulo bias from `fill` (the browser's crypto.getRandomValues on the page).
 */
export function generatePassword(fill: (bytes: Uint8Array) => void, length = 24): string {
  const limit = 256 - (256 % GENERATED.length);
  let out = '';
  const bytes = new Uint8Array(length * 2);
  while (out.length < length) {
    fill(bytes);
    for (const b of bytes) {
      if (b >= limit) continue;
      out += GENERATED.charAt(b % GENERATED.length);
      if (out.length === length) break;
    }
  }
  bytes.fill(0);
  return out;
}

// ------------------------------------------------------------------ the record

export interface UseFormat {
  when: (ms: number) => string;
}

export interface UseLine {
  id: string;
  when: string;
  who: string;
  /** The session to open, when a session did it. */
  sessionId: string | null;
  act: string;
  entry: string | null;
  detail: string | null;
  refused: boolean;
}

/** A record's detail in words: `password, totp` -> `password, 2FA secret`; `field X` -> `custom field X`. */
export function detailText(detail: string | null | undefined): string | null {
  if (!detail) return null;
  return detail
    .split(', ')
    .map((word) =>
      word.startsWith('field ')
        ? `${VAULT_DETAIL.field} ${word.slice('field '.length)}`
        : (VAULT_DETAIL[word] ?? word),
    )
    .join(', ');
}

/** A mail act's detail: the kind of read in words, then how the caller was found, as it is. */
export function mailDetailText(detail: string | null | undefined): string | null {
  if (!detail) return null;
  const [kind = '', ...rest] = detail.split('; ');
  return [VAULT.mailReads[kind] ?? kind, ...rest].filter((part) => part !== '').join('; ');
}

export function recordLine(u: VaultUse, fmt: UseFormat): UseLine {
  return {
    id: u.id,
    when: fmt.when(u.at),
    who: VAULT_WHO[u.who] ?? u.who,
    sessionId: u.who === 'session' ? (u.sessionId ?? null) : null,
    act: VAULT_ACTS[u.act] ?? u.act,
    entry: u.entryName ?? null,
    detail: u.act === 'mail' ? mailDetailText(u.detail) : detailText(u.detail),
    refused: u.outcome === 'refused',
  };
}

// ------------------------------------------------------------------ an entry's menu

/** The buttons a row shows, besides opening it: copy what it has; a mailbox's Test. */
export function entryButtons(
  e: Pick<VaultEntrySummary, 'hasPassword' | 'totp' | 'kind'>,
): VaultEntryAction[] {
  if (e.kind === 'mailbox') return ['test'];
  const out: VaultEntryAction[] = [];
  if (e.hasPassword) out.push('copyPassword');
  if (e.totp) out.push('copyCode');
  return out;
}

/**
 * An entry's menu, the one definition its row, its sheet and the palette use: Open, the copies
 * (disabled saying why when it lacks that value), Uses, a mailbox's Test, Edit, Move to (a submenu
 * of the other vaults), Delete last.
 */
export function entryMenu(
  e: Pick<VaultEntrySummary, 'vaultId' | 'username' | 'hasPassword' | 'totp' | 'kind'>,
  others: readonly { id: string; label: string }[],
): MenuEntry<VaultEntryAction>[] {
  const entry = (
    id: VaultEntryAction,
    group: MenuEntry['group'],
    extra: Partial<MenuEntry<VaultEntryAction>> = {},
  ): MenuEntry<VaultEntryAction> => ({ id, label: ENTRY_ACTIONS[id], group, ...extra });
  const elsewhere = others.filter((v) => v.id !== e.vaultId);
  return [
    entry('open', 'open', { keys: ['Enter'] }),
    entry('copyUsername', 'copy', { disabled: e.username ? null : VAULT.menu.noUsername }),
    entry('copyPassword', 'copy', { disabled: e.hasPassword ? null : VAULT.menu.noPassword }),
    entry('copyCode', 'copy', { disabled: e.totp ? null : VAULT.menu.noCode }),
    entry('uses', 'open'),
    ...(e.kind === 'mailbox' ? [entry('test', 'open')] : []),
    entry('edit', 'organise'),
    entry('move', 'organise', {
      disabled: elsewhere.length > 0 ? null : VAULT.menu.noOtherVault,
      sub: elsewhere.map((v) => ({ id: 'move', label: v.label, group: 'organise', arg: v.id })),
    }),
    entry('delete', 'danger'),
  ];
}
