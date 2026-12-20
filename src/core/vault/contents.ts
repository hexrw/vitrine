// What the open vault holds (docs/vault.md, "Vaults and entries"): vaults, Global and any number
// scoped to a project, and entries (a name, a site, a user name, a password, a 2FA secret, notes,
// custom fields; a mailbox entry adds its server, docs/mail.md). Each act opens only the records it needs from the file the vault holds, and a
// change writes the whole file before it answers. Summaries never carry a password, notes, a
// custom field's value or a 2FA secret; reveal and code are the only ways to a value, and each is
// recorded before it answers.
import type {
  VaultCodeResponse,
  VaultEntryInput,
  VaultEntryKind,
  VaultEntrySummary,
  VaultField,
  VaultInfo,
  VaultMailbox,
  VaultMailboxComposio,
  VaultRevealField,
} from '../../shared/types.ts';
import { isMailToolkit } from '../mail/composio.ts';
import { presetFor } from '../mail/providers.ts';
import { VaultError } from './errors.ts';
import type { SealedRecord, VaultFile } from './file.ts';
import { parseTotp, type Totp, totpCode } from './totp.ts';
import {
  entryAd,
  newVaultId,
  openRecord,
  PAGE,
  sealRecord,
  type Vault,
  type VaultCaller,
  type VaultData,
  vaultAd,
} from './vault.ts';

/** An entry as sealed in the file. */
export interface EntryData {
  vaultId: string;
  name: string;
  site: string | null;
  username: string | null;
  password: string | null;
  totp: Totp | null;
  notes: string | null;
  fields: VaultField[];
  /** Absent: a login (every entry an older Vitrine wrote). */
  kind?: VaultEntryKind;
  /** A mailbox entry's server; absent for a login. */
  mailbox?: VaultMailbox;
  /** page, vitrine or the session id that added it. */
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

/** A request's fields, unchecked. */
export type EntryInput = { [K in keyof VaultEntryInput]?: unknown };

interface Opened<T> {
  record: SealedRecord;
  data: T;
}

const MAX = {
  vaultName: 100,
  name: 200,
  site: 2000,
  username: 500,
  password: 10_000,
  notes: 100_000,
  fieldName: 200,
  fieldValue: 10_000,
  fields: 50,
  address: 320,
  host: 253,
};

const bad = (message: string) => new VaultError('bad-input', message);

/** Text from a request: null when absent or empty; trimmed unless it is a secret. */
function text(
  value: unknown,
  label: string,
  max: number,
  required = false,
  trim = true,
): string | null {
  if (value === undefined || value === null) {
    if (required) throw bad(`${label} is required.`);
    return null;
  }
  if (typeof value !== 'string') throw bad(`${label} must be text.`);
  const clean = trim ? value.trim() : value;
  if (clean === '') {
    if (required) throw bad(`${label} is required.`);
    return null;
  }
  if (clean.length > max) throw bad(`${label} is longer than ${max} characters.`);
  return clean;
}

function fieldsOf(value: unknown): VaultField[] {
  if (value === null) return [];
  if (!Array.isArray(value) || value.length > MAX.fields) {
    throw bad(`Custom fields are a list of at most ${MAX.fields} { name, value }.`);
  }
  const fields = value.map((f: unknown) => {
    const o = (typeof f === 'object' && f !== null ? f : {}) as Record<string, unknown>;
    const name = text(o.name, 'A custom field’s name', MAX.fieldName, true) as string;
    const v = text(o.value, 'A custom field’s value', MAX.fieldValue, false, false) ?? '';
    return { name, value: v };
  });
  if (new Set(fields.map((f) => f.name)).size !== fields.length) {
    throw bad('Two custom fields share a name.');
  }
  return fields;
}

const openVaults = (key: Buffer, file: VaultFile): Opened<VaultData>[] =>
  file.vaults.map((record) => ({ record, data: openRecord<VaultData>(key, record, vaultAd) }));

const openEntries = (key: Buffer, file: VaultFile): Opened<EntryData>[] =>
  file.entries.map((record) => ({ record, data: openRecord<EntryData>(key, record, entryAd) }));

function findEntry(key: Buffer, file: VaultFile, id: string): Opened<EntryData> {
  const record = file.entries.find((r) => r.id === id);
  if (!record) throw new VaultError('not-found');
  return { record, data: openRecord<EntryData>(key, record, entryAd) };
}

function findVault(key: Buffer, file: VaultFile, id: string): Opened<VaultData> {
  const record = file.vaults.find((r) => r.id === id);
  if (!record) throw new VaultError('not-found');
  return { record, data: openRecord<VaultData>(key, record, vaultAd) };
}

const vaultInfo = ({ record, data }: Opened<VaultData>, entries: number): VaultInfo => ({
  id: record.id,
  name: data.name,
  projectId: data.projectId,
  global: data.global,
  askFirst: data.askFirst,
  entries,
  createdAt: data.createdAt,
  updatedAt: data.updatedAt,
});

/** An entry without a single secret value. */
const summary = ({ record, data }: Opened<EntryData>): VaultEntrySummary => ({
  id: record.id,
  vaultId: data.vaultId,
  name: data.name,
  site: data.site,
  username: data.username,
  hasPassword: data.password !== null,
  totp: data.totp
    ? { algorithm: data.totp.algorithm, digits: data.totp.digits, period: data.totp.period }
    : null,
  hasNotes: data.notes !== null,
  fieldNames: data.fields.map((f) => f.name),
  createdBy: data.createdBy,
  createdAt: data.createdAt,
  updatedAt: data.updatedAt,
  kind: data.kind ?? 'login',
  mailbox: data.kind === 'mailbox' ? (data.mailbox ?? null) : null,
});

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

// ------------------------------------------------------------------------------------ vaults

/** Every vault, Global first, with how many entries each holds. */
export function listVaults(vault: Vault): VaultInfo[] {
  const { key, file } = vault.use();
  const counts = new Map<string, number>();
  for (const { data } of openEntries(key, file)) {
    counts.set(data.vaultId, (counts.get(data.vaultId) ?? 0) + 1);
  }
  return openVaults(key, file)
    .map((v) => vaultInfo(v, counts.get(v.record.id) ?? 0))
    .sort((a, b) => Number(b.global) - Number(a.global) || byName(a, b));
}

/**
 * The vaults a caller may use: Global, plus the project's own when it works in one. The page's
 * routes see every vault (listVaults); the agents' commands (a later stage) see these.
 */
export function vaultsFor(vault: Vault, projectId: string | null): VaultInfo[] {
  return listVaults(vault).filter((v) => withinReach(v, projectId));
}

/**
 * The one scope rule of every store a session uses (the vault's own vaults and the Vaultwarden
 * accesses, src/core/vault/warden.ts): Global's for every caller, a project's for that project's.
 */
export function withinReach(
  store: { global: boolean; projectId?: string | null },
  projectId: string | null,
): boolean {
  return store.global || (projectId !== null && store.projectId === projectId);
}

function uniqueName(vaults: Opened<VaultData>[], name: string, except?: string): void {
  const taken = vaults.some(
    (v) => v.record.id !== except && v.data.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken) throw bad('A vault with that name exists.');
}

function askFirstOf(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw bad('askFirst is true or false.');
  return value;
}

/** A vault for one project's sessions (the caller checks that the project exists). */
export function createVault(
  vault: Vault,
  input: { name?: unknown; projectId?: unknown; askFirst?: unknown },
  by: VaultCaller = PAGE,
): VaultInfo {
  const { key, file } = vault.use();
  const name = text(input.name, 'The vault’s name', MAX.vaultName, true) as string;
  const projectId = text(input.projectId, 'The project', 200, true) as string;
  uniqueName(openVaults(key, file), name);
  const at = vault.now();
  const data: VaultData = {
    name,
    projectId,
    global: false,
    askFirst: askFirstOf(input.askFirst),
    createdAt: at,
    updatedAt: at,
  };
  const record = sealRecord(key, vaultAd, newVaultId(), 1, data);
  vault.save({ ...file, vaults: [...file.vaults, record] });
  vault.record(by, { act: 'vault-add', vaultId: record.id });
  return vaultInfo({ record, data }, 0);
}

/** A new name (not Global's) or askFirst. */
export function updateVault(
  vault: Vault,
  id: string,
  patch: { name?: unknown; askFirst?: unknown },
  by: VaultCaller = PAGE,
): VaultInfo {
  const { key, file } = vault.use();
  const current = findVault(key, file, id);
  const data: VaultData = { ...current.data, updatedAt: vault.now() };
  if (patch.name !== undefined) {
    if (current.data.global) throw bad('Global keeps its name.');
    data.name = text(patch.name, 'The vault’s name', MAX.vaultName, true) as string;
    uniqueName(openVaults(key, file), data.name, id);
  }
  if (patch.askFirst !== undefined) data.askFirst = askFirstOf(patch.askFirst);
  const record = sealRecord(key, vaultAd, id, current.record.v + 1, data);
  vault.save({ ...file, vaults: file.vaults.map((r) => (r.id === id ? record : r)) });
  vault.record(by, { act: 'vault-change', vaultId: id });
  const count = openEntries(key, file).filter((e) => e.data.vaultId === id).length;
  return vaultInfo({ record, data }, count);
}

/** Deletes an empty vault; Global stays. */
export function deleteVault(vault: Vault, id: string, by: VaultCaller = PAGE): void {
  const { key, file } = vault.use();
  const current = findVault(key, file, id);
  if (current.data.global) throw bad('Global cannot be deleted.');
  if (openEntries(key, file).some((e) => e.data.vaultId === id)) throw new VaultError('in-use');
  vault.save({ ...file, vaults: file.vaults.filter((r) => r.id !== id) });
  vault.record(by, { act: 'vault-delete', vaultId: id });
}

// ----------------------------------------------------------------------------------- entries

/** Entries whose name or site holds `q` (any case), in one vault, in some, or in all. */
export function listEntries(
  vault: Vault,
  query: { q?: string | null; vaultId?: string | null; vaultIds?: readonly string[] } = {},
): VaultEntrySummary[] {
  const { key, file } = vault.use();
  const q = query.q?.trim().toLowerCase() ?? '';
  return openEntries(key, file)
    .filter(({ data }) => !query.vaultId || data.vaultId === query.vaultId)
    .filter(({ data }) => !query.vaultIds || query.vaultIds.includes(data.vaultId))
    .filter(
      ({ data }) =>
        q === '' ||
        data.name.toLowerCase().includes(q) ||
        (data.site ?? '').toLowerCase().includes(q),
    )
    .map(summary)
    .sort(byName);
}

export function getEntry(vault: Vault, id: string): VaultEntrySummary {
  const { key, file } = vault.use();
  return summary(findEntry(key, file, id));
}

const ENTRY_FIELDS = [
  'vaultId',
  'name',
  'site',
  'username',
  'password',
  'totp',
  'notes',
  'fields',
  'kind',
  'mailbox',
] as const;

const HOST_NAME =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IP_ADDRESS = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]*:[0-9a-f:.]+)$/;

/**
 * A mailbox's server from a request, over the entry's current one: an absent host or port keeps
 * the current, else the address's preset gives it (src/core/mail/providers.ts); null asks for
 * the preset again. An address at a domain with no preset needs its host.
 */
export function mailboxOf(value: unknown, prior: VaultMailbox | null): VaultMailbox {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw bad('A mailbox is { address, host, port, security }.');
  }
  const o = value as Record<string, unknown>;
  const address =
    o.address === undefined && prior
      ? prior.address
      : (text(o.address, 'The mailbox’s address', MAX.address, true) as string);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    throw bad('The mailbox’s address is not an e-mail address.');
  }
  const transport = o.transport ?? prior?.transport ?? 'imap';
  if (transport !== 'imap' && transport !== 'composio') {
    throw bad('A mailbox is read over imap or through composio.');
  }
  if (transport === 'composio') return throughComposio(address, o, prior);
  // An entry that was read through Composio has no server of its own to keep.
  const current = prior?.transport === 'composio' ? null : prior;
  const preset = presetFor(address);
  let host: string;
  if (o.host !== undefined && o.host !== null) {
    host = (text(o.host, 'The mail server', MAX.host, true) as string).toLowerCase();
    if (!HOST_NAME.test(host) && !IP_ADDRESS.test(host)) {
      throw bad('The mail server is a host name, such as imap.example.com.');
    }
  } else if (o.host === undefined && current) host = current.host;
  else if (preset) host = preset.host;
  else throw bad('No preset for that address’s domain: give the mail server and its port.');
  let port: number;
  if (o.port !== undefined && o.port !== null) {
    if (typeof o.port !== 'number' || !Number.isInteger(o.port) || o.port < 1 || o.port > 65535) {
      throw bad('The port is a whole number from 1 to 65535.');
    }
    port = o.port;
  } else if (o.port === undefined && current && host === current.host) port = current.port;
  else port = preset && host === preset.host ? preset.port : 993;
  if (o.security !== undefined && o.security !== 'tls') {
    throw bad('A mailbox is reached over TLS (security tls).');
  }
  return { address, host, port, security: 'tls' };
}

/**
 * A mailbox through Composio (docs/mail.md, "Through Composio"): a mail app (gmail, outlook) and
 * the connected account it reads, no server and no password. Whether the account is connected is
 * checked when it is read, not here: the vault does not know Composio's apps.
 */
function throughComposio(
  address: string,
  o: Record<string, unknown>,
  prior: VaultMailbox | null,
): VaultMailbox {
  const given = o.composio === undefined ? (prior?.composio ?? null) : o.composio;
  if (typeof given !== 'object' || given === null || Array.isArray(given)) {
    throw bad('A mailbox through Composio names its app: { toolkit, accountId }.');
  }
  const c = given as Record<string, unknown>;
  if (!isMailToolkit(c.toolkit)) {
    throw bad('A mailbox through Composio is a gmail or an outlook app.');
  }
  if (typeof c.accountId !== 'string' || !/^[\w.-]{1,200}$/.test(c.accountId)) {
    throw bad('A mailbox through Composio names its connected account by its id.');
  }
  if ((o.host !== undefined && o.host !== null) || (o.port !== undefined && o.port !== null)) {
    throw bad('A mailbox through Composio has no mail server or port.');
  }
  return {
    address,
    host: '',
    port: 0,
    security: 'tls',
    transport: 'composio',
    composio: { toolkit: c.toolkit, accountId: c.accountId },
  };
}

/** The kind and mailbox a request leaves an entry with; a mailbox's user name defaults to its address. */
function withKind(next: EntryData, input: EntryInput): EntryData {
  if (input.kind !== undefined && input.kind !== 'login' && input.kind !== 'mailbox') {
    throw bad('An entry is a login or a mailbox.');
  }
  const giving = input.mailbox !== undefined && input.mailbox !== null;
  const kind = input.kind ?? (giving ? 'mailbox' : (next.kind ?? 'login'));
  if (kind === 'login') {
    if (giving) throw bad('A login has no mailbox: give kind mailbox.');
    const { kind: _kind, mailbox: _mailbox, ...login } = next;
    return login;
  }
  const current = next.kind === 'mailbox' ? (next.mailbox ?? null) : null;
  if (input.mailbox === null || (!giving && !current)) {
    throw bad('A mailbox entry needs its mailbox: at least the address.');
  }
  const mailbox = giving ? mailboxOf(input.mailbox, current) : (current as VaultMailbox);
  return { ...next, kind: 'mailbox', mailbox, username: next.username ?? mailbox.address };
}

/** The entry with a request's fields applied: absent stays, null (or empty) clears. */
function applyInput(data: EntryData, input: EntryInput, vaultIds: Set<string>): EntryData {
  const next: EntryData = { ...data, fields: [...data.fields] };
  if (input.vaultId !== undefined) {
    if (typeof input.vaultId !== 'string' || !vaultIds.has(input.vaultId)) {
      throw new VaultError('not-found', 'No such vault.');
    }
    next.vaultId = input.vaultId;
  }
  if (input.name !== undefined) next.name = text(input.name, 'The name', MAX.name, true) as string;
  if (input.site !== undefined) next.site = text(input.site, 'The site', MAX.site);
  if (input.username !== undefined)
    next.username = text(input.username, 'The user name', MAX.username);
  if (input.password !== undefined) {
    next.password = text(input.password, 'The password', MAX.password, false, false);
  }
  if (input.notes !== undefined)
    next.notes = text(input.notes, 'The notes', MAX.notes, false, false);
  if (input.fields !== undefined) next.fields = fieldsOf(input.fields);
  if (input.totp !== undefined) {
    if (input.totp === null || input.totp === '') next.totp = null;
    else if (typeof input.totp !== 'string') throw bad('The 2FA secret must be text.');
    else {
      next.totp = parseTotp(input.totp, {
        algorithm: input.totpAlgorithm,
        digits: input.totpDigits,
        period: input.totpPeriod,
      }).totp;
    }
  }
  return withKind(next, input);
}

/** Which fields a change named, for the record: names only. */
const named = (input: EntryInput): string | null =>
  ENTRY_FIELDS.filter((k) => input[k] !== undefined).join(', ') || null;

const creator = (by: VaultCaller): string =>
  by.who === 'session' ? (by.sessionId ?? 'session') : by.who;

/** The most entries one request adds (an import's batch). */
export const MAX_BATCH = 500;

/** New entries sealed, none written yet: each in Global unless `vaultId` names another vault. */
function newEntries(
  vault: Vault,
  key: Buffer,
  file: VaultFile,
  inputs: readonly EntryInput[],
  by: VaultCaller,
): Opened<EntryData>[] {
  const vaults = openVaults(key, file);
  const global = vaults.find((v) => v.data.global);
  if (!global) throw new VaultError('damaged');
  const ids = new Set(vaults.map((v) => v.record.id));
  const at = vault.now();
  return inputs.map((input, i) => {
    const where = inputs.length > 1 ? `Entry ${i + 1}: ` : '';
    try {
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        throw bad('An entry is a JSON object.');
      }
      if (input.name === undefined) throw bad('The name is required.');
      const empty: EntryData = {
        vaultId: global.record.id,
        name: '',
        site: null,
        username: null,
        password: null,
        totp: null,
        notes: null,
        fields: [],
        createdBy: creator(by),
        createdAt: at,
        updatedAt: at,
      };
      const data = applyInput(empty, input, ids);
      return { record: sealRecord(key, entryAd, newVaultId(), 1, data), data };
    } catch (error) {
      if (error instanceof VaultError && where) {
        throw new VaultError(error.code, `${where}${error.message}`);
      }
      throw error;
    }
  });
}

/** Writes new entries in one save and records each; `note` joins the record's detail. */
function addEntries(
  vault: Vault,
  inputs: readonly EntryInput[],
  by: VaultCaller,
  note: string | null,
): VaultEntrySummary[] {
  const { key, file } = vault.use();
  const made = newEntries(vault, key, file, inputs, by);
  vault.save({ ...file, entries: [...file.entries, ...made.map((m) => m.record)] });
  made.forEach(({ record, data }, i) => {
    vault.record(by, {
      act: 'add',
      vaultId: data.vaultId,
      entryId: record.id,
      entryName: data.name,
      detail: [named(inputs[i] ?? {}), note].filter(Boolean).join('; ') || null,
    });
  });
  return made.map(summary);
}

/** A new entry, in Global unless `vaultId` names another vault; `note` joins the record's detail. */
export function createEntry(
  vault: Vault,
  input: EntryInput,
  by: VaultCaller = PAGE,
  note: string | null = null,
): VaultEntrySummary {
  const [entry] = addEntries(vault, [input], by, note);
  if (!entry) throw new VaultError('damaged');
  return entry;
}

/**
 * Several entries in one write, all or none (an import's batch): a refusal names the entry by its
 * place in the list. At most MAX_BATCH.
 */
export function createEntries(
  vault: Vault,
  inputs: unknown,
  by: VaultCaller = PAGE,
  note: string | null = null,
): VaultEntrySummary[] {
  if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > MAX_BATCH) {
    throw bad(`Entries are a list of 1 to ${MAX_BATCH}.`);
  }
  return addEntries(vault, inputs as EntryInput[], by, note);
}

/** A change to an entry; a new `vaultId` moves it. */
export function updateEntry(
  vault: Vault,
  id: string,
  input: EntryInput,
  by: VaultCaller = PAGE,
): VaultEntrySummary {
  const { key, file } = vault.use();
  const current = findEntry(key, file, id);
  const vaultIds = new Set(openVaults(key, file).map((v) => v.record.id));
  const data: EntryData = { ...applyInput(current.data, input, vaultIds), updatedAt: vault.now() };
  const record = sealRecord(key, entryAd, id, current.record.v + 1, data);
  vault.save({ ...file, entries: file.entries.map((r) => (r.id === id ? record : r)) });
  vault.record(by, {
    act: data.vaultId !== current.data.vaultId ? 'move' : 'change',
    vaultId: data.vaultId,
    entryId: id,
    entryName: data.name,
    detail: named(input),
  });
  return summary({ record, data });
}

export function deleteEntry(vault: Vault, id: string, by: VaultCaller = PAGE): void {
  const { key, file } = vault.use();
  const current = findEntry(key, file, id);
  vault.save({ ...file, entries: file.entries.filter((r) => r.id !== id) });
  vault.record(by, {
    act: 'delete',
    vaultId: current.data.vaultId,
    entryId: id,
    entryName: current.data.name,
  });
}

/** One value of an entry, recorded before it is answered; `name` picks a custom field. */
export function revealValue(
  vault: Vault,
  id: string,
  field: VaultRevealField,
  name: string | null,
  by: VaultCaller = PAGE,
): string {
  const { key, file } = vault.use();
  const { data } = findEntry(key, file, id);
  let value: string | null;
  if (field === 'password') value = data.password;
  else if (field === 'notes') value = data.notes;
  else if (field === 'totp') value = data.totp?.secret ?? null;
  else if (field === 'field') value = data.fields.find((f) => f.name === name)?.value ?? null;
  else throw bad('Reveal takes password, notes, totp or field.');
  if (value === null) throw new VaultError('not-found', 'That entry holds no such value.');
  vault.record(by, {
    act: 'reveal',
    vaultId: data.vaultId,
    entryId: id,
    entryName: data.name,
    detail: field === 'field' ? `field ${name}` : field,
  });
  return value;
}

/**
 * The entry's current 2FA code, recorded before it is answered; `note` is the record's detail.
 * `touch` false: the page asking again by itself, which does not restart the idle time (vault.ts).
 */
export function entryCode(
  vault: Vault,
  id: string,
  by: VaultCaller = PAGE,
  note: string | null = null,
  touch = true,
): VaultCodeResponse {
  const { key, file } = vault.use(touch);
  const { data } = findEntry(key, file, id);
  if (!data.totp) throw new VaultError('not-found', 'That entry has no 2FA secret.');
  const { code, secondsLeft } = totpCode(data.totp, vault.now());
  vault.record(by, {
    act: 'code',
    vaultId: data.vaultId,
    entryId: id,
    entryName: data.name,
    detail: note,
  });
  return { code, secondsLeft, period: data.totp.period, digits: data.totp.digits };
}

/**
 * One value of an entry for `vitrine vault get` or `run`, by field: password, username, notes or a
 * custom field's name (the three come first). Recorded before it is answered, as a reveal or a run;
 * the record holds the field's name and `note`, never the value.
 */
export function entryValue(
  vault: Vault,
  id: string,
  field: string,
  by: VaultCaller,
  use: { act: 'reveal' | 'run'; note: string },
): string {
  const { key, file } = vault.use();
  const { data } = findEntry(key, file, id);
  if (data.kind === 'mailbox' && field === 'password') {
    // The reader is read-only; the password itself would let a program send, move or delete.
    throw bad('A mailbox’s password stays with Vitrine: its mail is read through Vitrine.');
  }
  let value: string | null;
  if (field === 'password') value = data.password;
  else if (field === 'username') value = data.username;
  else if (field === 'notes') value = data.notes;
  else value = data.fields.find((f) => f.name === field)?.value ?? null;
  if (value === null) throw new VaultError('not-found', 'That entry holds no such field.');
  vault.record(by, {
    act: use.act,
    vaultId: data.vaultId,
    entryId: id,
    entryName: data.name,
    detail: `${field}; ${use.note}`,
  });
  return value;
}

/** The mailbox entries a caller may read: those in the vaults `vaultsFor` gives it, as logins. */
export function mailboxesFor(vault: Vault, projectId: string | null): VaultEntrySummary[] {
  const vaultIds = vaultsFor(vault, projectId).map((v) => v.id);
  return listEntries(vault, { vaultIds }).filter((e) => e.kind === 'mailbox');
}

/** What the reader signs in with: the mailbox's server, its user name and its password. */
export interface MailboxAccount extends VaultMailbox {
  username: string;
  password: string;
}

/**
 * A mailbox entry's sign-in, for Vitrine's server alone (never answered to a session or the page),
 * recorded before it is answered as act `mail`, `note` the detail (what is read, for whom).
 * `record` false: a use the caller folds into one it recorded within the minute.
 */
export function mailboxAccount(
  vault: Vault,
  id: string,
  by: VaultCaller,
  note: string,
  record = true,
): MailboxAccount {
  const { key, file } = vault.use();
  const { data } = findEntry(key, file, id);
  if (data.kind !== 'mailbox' || !data.mailbox) {
    throw new VaultError('not-found', 'That entry is not a mailbox.');
  }
  if (data.mailbox.transport === 'composio') {
    throw new VaultError('not-found', 'That mailbox is read through Composio: it has no sign-in.');
  }
  if (data.password === null) throw new VaultError('not-found', 'That mailbox has no password.');
  if (record) {
    vault.record(by, {
      act: 'mail',
      vaultId: data.vaultId,
      entryId: id,
      entryName: data.name,
      detail: note,
    });
  }
  return {
    ...data.mailbox,
    username: data.username ?? data.mailbox.address,
    password: data.password,
  };
}

/** What a mailbox through Composio reads: its address, its app and the connected account. */
export interface ComposioMailbox {
  address: string;
  toolkit: VaultMailboxComposio['toolkit'];
  accountId: string;
}

/**
 * A mailbox through Composio, for Vitrine's server alone, recorded as `mailboxAccount` records
 * (act `mail`, `note` the detail; `record` false: folded into a use recorded within the minute).
 */
export function composioMailbox(
  vault: Vault,
  id: string,
  by: VaultCaller,
  note: string,
  record = true,
): ComposioMailbox {
  const { key, file } = vault.use();
  const { data } = findEntry(key, file, id);
  const box = data.kind === 'mailbox' ? data.mailbox : null;
  if (box?.transport !== 'composio' || !box.composio) {
    throw new VaultError('not-found', 'That entry is not a mailbox read through Composio.');
  }
  if (record) {
    vault.record(by, {
      act: 'mail',
      vaultId: data.vaultId,
      entryId: id,
      entryName: data.name,
      detail: note,
    });
  }
  return { address: box.address, toolkit: box.composio.toolkit, accountId: box.composio.accountId };
}
