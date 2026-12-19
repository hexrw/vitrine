// Moving entries in and out of the vault from its page (docs/vault.md, "Import and export"), without
// DOM types so bun can test it: CSV read as RFC 4180 (quotes, commas and line breaks inside quoted
// fields, a byte-order mark, empty lines), the export formats told apart by their header row
// (Bitwarden's, which Vaultwarden shares; 1Password's; a generic one), rows turned into entries
// with the reason a row cannot be read, duplicates of existing entries by name and site, the
// batches sent to the entries route, and the plain CSV an export writes. Nothing here keeps or logs
// a value: the page holds what it parsed in memory until Import.
import type { VaultEntryInput, VaultExportEntry, VaultField } from '@shared/types';
import { VAULT } from './glossary-vault';
import { totpProblem } from './vault';

export type ImportFormat = 'bitwarden' | '1password' | 'generic' | 'vitrine';

/** One CSV record and the line it starts on (a quoted field may span lines). */
export interface CsvRecord {
  line: number;
  cells: string[];
}

/**
 * CSV as RFC 4180 reads it: `"` quotes a field, `""` inside one is a quote, commas and line breaks
 * inside quotes are the field's. A byte-order mark is dropped, CRLF and LF both end a record, and a
 * record with every cell empty (an empty line) is left out. `unclosedAt`: the line where a quoted
 * field opened that the file never closed (its record is left out).
 */
export function parseCsv(text: string): { records: CsvRecord[]; unclosedAt: number | null } {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const end = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim() !== '')) records.push({ line: start, cells });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] ?? '';
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else if (ch === '\r' && src[i + 1] === '\n') {
        // CRLF inside a field is one line break
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else if (ch === '\r' && src[i + 1] === '\n') {
      // the LF ends it
    } else if (ch === '\n' || ch === '\r') {
      end();
      line++;
      start = line;
    } else cell += ch;
  }
  if (quoted) return { records, unclosedAt: start };
  if (cell !== '' || cells.length > 0) end();
  return { records, unclosedAt: null };
}

/** A header cell as compared: any case, spaces, dashes and underscores alike. */
const column = (h: string): string =>
  h
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');

type Field = 'name' | 'site' | 'username' | 'password' | 'totp' | 'notes' | 'fields' | 'type';

/** Each format's columns for each field, the first found wins. */
const COLUMNS: Record<Exclude<ImportFormat, 'vitrine'>, Partial<Record<Field, string[]>>> = {
  bitwarden: {
    name: ['name'],
    site: ['login uri'],
    username: ['login username'],
    password: ['login password'],
    totp: ['login totp'],
    notes: ['notes'],
    fields: ['fields'],
    type: ['type'],
  },
  '1password': {
    name: ['title'],
    site: ['url', 'website', 'login url', 'urls', 'location'],
    username: ['username', 'login username', 'user name', 'email'],
    password: ['password', 'login password'],
    totp: ['otpauth', 'one time password', 'otp', 'totp'],
    notes: ['notes', 'notesplain', 'note'],
  },
  generic: {
    name: ['name', 'title'],
    site: ['url', 'site', 'uri', 'website', 'login uri'],
    username: ['username', 'user name', 'user', 'login', 'email', 'login username'],
    password: ['password', 'login password'],
    totp: ['totp', 'otp', 'otpauth', '2fa', 'login totp'],
    notes: ['notes', 'note'],
    fields: ['fields'],
  },
};

type Columns = Partial<Record<Field, number>>;

function columnsOf(header: readonly string[], format: Exclude<ImportFormat, 'vitrine'>): Columns {
  const names = header.map(column);
  const out: Columns = {};
  for (const [field, candidates] of Object.entries(COLUMNS[format]) as [Field, string[]][]) {
    for (const c of candidates) {
      const at = names.indexOf(c);
      if (at >= 0) {
        out[field] = at;
        break;
      }
    }
  }
  return out;
}

/** The format a header row is: Bitwarden's, 1Password's, the generic one, or none known. */
export function formatOf(header: readonly string[]): Exclude<ImportFormat, 'vitrine'> | null {
  const names = new Set(header.map(column));
  const login = ['login uri', 'login username', 'login password'].some((c) => names.has(c));
  if (names.has('name') && login) return 'bitwarden';
  if (names.has('title') && (names.has('password') || names.has('username'))) return '1password';
  const generic = columnsOf(header, 'generic');
  const others = [generic.site, generic.username, generic.password, generic.totp];
  if (generic.name !== undefined && others.some((c) => c !== undefined)) return 'generic';
  return null;
}

/** One entry read from a file, its values only in memory. */
export interface ImportRow {
  /** The line it starts on (CSV), or its place in the file (an exported vault file). */
  line: number;
  name: string;
  site: string | null;
  username: string | null;
  password: string | null;
  totp: string | null;
  notes: string | null;
  fields: VaultField[];
}

export interface ImportProblem {
  line: number;
  reason: string;
}

export interface ParsedImport {
  format: ImportFormat | null;
  rows: ImportRow[];
  problems: ImportProblem[];
  /** Bitwarden secure notes: not logins, left out and counted. */
  notesSkipped: number;
}

/** The vault's own limits (src/core/vault/contents.ts), checked before anything is sent. */
const MAX = {
  name: 200,
  site: 2000,
  username: 500,
  password: 10_000,
  notes: 100_000,
  totp: 4000,
  fieldName: 200,
  fieldValue: 10_000,
  fields: 50,
};

/** `name: value` lines (Bitwarden's custom fields, and the export's): a name taken twice is numbered. */
export function fieldsFrom(text: string): VaultField[] {
  const out: VaultField[] = [];
  const taken = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '') continue;
    const at = raw.indexOf(': ');
    const base = (at > 0 ? raw.slice(0, at) : raw).trim();
    const value = at > 0 ? raw.slice(at + 2) : '';
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    taken.add(name.toLowerCase());
    out.push({ name, value });
  }
  return out;
}

export const fieldsText = (fields: readonly VaultField[]): string =>
  fields.map((f) => `${f.name}: ${f.value}`).join('\n');

/** A site's host, for a name when a row has none: `https://www.example.com/x` -> `example.com`. */
export function siteHost(site: string | null | undefined): string {
  if (!site) return '';
  return (
    site
      .trim()
      .toLowerCase()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
      .replace(/^www\./, '')
      .split(/[/?#]/)[0] ?? ''
  );
}

const value = (s: string | undefined): string | null => {
  const v = (s ?? '').trim();
  return v === '' ? null : v;
};

/** A row's values checked: the row, or why it cannot be read. */
function checked(
  line: number,
  raw: {
    name: string | null;
    site: string | null;
    username: string | null;
    password: string | null;
    totp: string | null;
    notes: string | null;
    fields: VaultField[];
  },
): ImportRow | ImportProblem {
  const P = VAULT.importProblem;
  const name = raw.name ?? (siteHost(raw.site) || null);
  if (!name) return { line, reason: P.noName };
  const long: [string | null, number, string][] = [
    [name, MAX.name, VAULT.form.name.toLowerCase()],
    [raw.site, MAX.site, VAULT.form.site.toLowerCase()],
    [raw.username, MAX.username, VAULT.form.username.toLowerCase()],
    [raw.password, MAX.password, VAULT.form.password.toLowerCase()],
    [raw.totp, MAX.totp, VAULT.form.totp],
    [raw.notes, MAX.notes, VAULT.form.notes.toLowerCase()],
  ];
  for (const [v, max, what] of long) {
    if (v !== null && v.length > max) return { line, reason: P.tooLong(what) };
  }
  if (raw.fields.length > MAX.fields) return { line, reason: P.tooManyFields };
  for (const f of raw.fields) {
    if (f.name.length > MAX.fieldName || f.value.length > MAX.fieldValue) {
      return { line, reason: P.tooLong(VAULT.entry.fields.toLowerCase()) };
    }
  }
  if (raw.totp !== null) {
    const problem = totpProblem(raw.totp);
    if (problem) return { line, reason: problem };
  }
  return { line, ...raw, name };
}

const isProblem = (r: ImportRow | ImportProblem): r is ImportProblem => 'reason' in r;

/** A CSV export read: its format, the entries, the rows that cannot be read and why. */
export function parseImportCsv(text: string): ParsedImport {
  const { records, unclosedAt } = parseCsv(text);
  const problems: ImportProblem[] = [];
  const header = records[0];
  if (!header) {
    return {
      format: null,
      rows: [],
      problems: [{ line: unclosedAt ?? 1, reason: VAULT.importProblem.empty }],
      notesSkipped: 0,
    };
  }
  const format = formatOf(header.cells);
  if (!format) {
    return {
      format: null,
      rows: [],
      problems: [{ line: header.line, reason: VAULT.importProblem.header }],
      notesSkipped: 0,
    };
  }
  const cols = columnsOf(header.cells, format);
  const cellOf = (r: CsvRecord, f: Field) => {
    const at = cols[f];
    return at === undefined ? null : value(r.cells[at]);
  };
  // A password and notes are kept as written, spaces and all (the vault does not trim them).
  const secretOf = (r: CsvRecord, f: Field) => {
    const at = cols[f];
    const v = at === undefined ? '' : (r.cells[at] ?? '');
    return v.trim() === '' ? null : v;
  };
  const rows: ImportRow[] = [];
  let notesSkipped = 0;
  for (const r of records.slice(1)) {
    if (format === 'bitwarden') {
      const type = (cellOf(r, 'type') ?? 'login').toLowerCase();
      if (type === 'note' || type === 'securenote') {
        notesSkipped++;
        continue;
      }
      if (type !== 'login') {
        problems.push({ line: r.line, reason: VAULT.importProblem.notLogin(type) });
        continue;
      }
    }
    // Bitwarden and 1Password put every address of a login in one cell: the first is the site.
    const site = cellOf(r, 'site');
    const out = checked(r.line, {
      name: cellOf(r, 'name'),
      site: site ? (value(site.split(/[\n,]/)[0]) ?? null) : null,
      username: cellOf(r, 'username'),
      password: secretOf(r, 'password'),
      totp: cellOf(r, 'totp'),
      notes: secretOf(r, 'notes'),
      fields: fieldsFrom(cellOf(r, 'fields') ?? ''),
    });
    if (isProblem(out)) problems.push(out);
    else rows.push(out);
  }
  if (unclosedAt !== null)
    problems.push({ line: unclosedAt, reason: VAULT.importProblem.unclosed });
  return { format, rows, problems, notesSkipped };
}

/** True when a file's text is a vault file (this vault's export) rather than a CSV. */
export function isVaultFile(text: string): boolean {
  const t = text.trim();
  if (!t.startsWith('{')) return false;
  try {
    const parsed: unknown = JSON.parse(t);
    return typeof parsed === 'object' && parsed !== null && 'kdf' in parsed && 'keys' in parsed;
  } catch {
    return false;
  }
}

/** The entries an exported vault file held (opened by the server with its password), checked. */
export function parseExportEntries(entries: readonly VaultExportEntry[]): ParsedImport {
  const rows: ImportRow[] = [];
  const problems: ImportProblem[] = [];
  entries.forEach((e, i) => {
    const out = checked(i + 1, {
      name: value(e.name),
      site: value(e.site ?? undefined),
      username: value(e.username ?? undefined),
      password: e.password || null,
      totp: value(e.totp ?? undefined),
      notes: e.notes || null,
      fields: [...(e.fields ?? [])],
    });
    if (isProblem(out)) problems.push(out);
    else rows.push(out);
  });
  return { format: 'vitrine', rows, problems, notesSkipped: 0 };
}

// ------------------------------------------------------------------ the preview

/** What a duplicate is compared by: the name in any case and the site's host. */
export const entryKey = (name: string, site: string | null | undefined): string =>
  `${name.trim().toLowerCase()}\n${siteHost(site)}`;

export interface ImportPreview {
  /** What Import sends. */
  add: ImportRow[];
  /** Rows whose name and site an entry of the target vault (or an earlier row) has already. */
  duplicates: ImportRow[];
  /** Of `add`, how many have a 2FA secret. */
  withTotp: number;
}

/** The preview for one target vault: duplicates skipped unless `addDuplicates`. */
export function importPreview(
  rows: readonly ImportRow[],
  existing: readonly { name: string; site?: string | null }[],
  addDuplicates: boolean,
): ImportPreview {
  const seen = new Set(existing.map((e) => entryKey(e.name, e.site)));
  const add: ImportRow[] = [];
  const duplicates: ImportRow[] = [];
  for (const row of rows) {
    const key = entryKey(row.name, row.site);
    if (seen.has(key)) {
      duplicates.push(row);
      if (addDuplicates) add.push(row);
    } else {
      seen.add(key);
      add.push(row);
    }
  }
  return { add, duplicates, withTotp: add.filter((r) => r.totp !== null).length };
}

/** One entry Import would add, as the preview lists it: its name and site, never a value. */
export interface ImportListItem {
  /** Its row's line (or place in the file): unique in one file. */
  line: number;
  name: string;
  /** The site's host, without a user name or password a URL may carry; '' for none. */
  site: string;
  /** An entry of the target vault (or an earlier row) has its name and site: imported too. */
  duplicate: boolean;
}

/**
 * The entries the preview would add, in the file's order, as the dialog lists them: the name and
 * the site's host only. The user name, password, 2FA secret, notes and fields are never in it.
 */
export function importList(preview: ImportPreview): ImportListItem[] {
  const duplicates = new Set(preview.duplicates);
  return preview.add.map((row) => {
    const host = siteHost(row.site);
    return {
      line: row.line,
      name: row.name,
      site: host.slice(host.lastIndexOf('@') + 1).replace(/^www\./, ''),
      duplicate: duplicates.has(row),
    };
  });
}

/** What the entries route is sent for a row. */
export const importInput = (row: ImportRow, vaultId: string): VaultEntryInput => ({
  vaultId,
  name: row.name,
  site: row.site,
  username: row.username,
  password: row.password,
  totp: row.totp,
  notes: row.notes,
  fields: row.fields.length > 0 ? row.fields : null,
});

/** One request's share: well inside the route's 4 MiB and 500 entries. */
export const BATCH_BYTES = 3 * 1024 * 1024;
export const BATCH_COUNT = 200;

/** A text's size in UTF-8, as the request body counts it. */
export function utf8Bytes(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/** The inputs split into requests of at most `maxCount` entries and about `maxBytes`. */
export function importBatches(
  inputs: readonly VaultEntryInput[],
  maxBytes = BATCH_BYTES,
  maxCount = BATCH_COUNT,
): VaultEntryInput[][] {
  const out: VaultEntryInput[][] = [];
  let batch: VaultEntryInput[] = [];
  let size = 0;
  for (const input of inputs) {
    const n = utf8Bytes(JSON.stringify(input)) + 1;
    if (batch.length > 0 && (size + n > maxBytes || batch.length >= maxCount)) {
      out.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(input);
    size += n;
  }
  if (batch.length > 0) out.push(batch);
  return out;
}

// ------------------------------------------------------------------ the plain export

/** The generic format's columns, as the export writes them and the import reads them back. */
export const EXPORT_COLUMNS = [
  'name',
  'url',
  'username',
  'password',
  'totp',
  'notes',
  'fields',
  'vault',
] as const;

/** A CSV cell: quoted when it holds a quote, a comma, a line break or spaces at either end. */
export const csvCell = (v: string): string =>
  /[",\r\n]/.test(v) || v !== v.trim() ? `"${v.replace(/"/g, '""')}"` : v;

/** Every entry in the generic format: every value in the clear. */
export function exportCsv(entries: readonly VaultExportEntry[]): string {
  const lines = [EXPORT_COLUMNS.join(',')];
  for (const e of entries) {
    lines.push(
      [
        e.name,
        e.site ?? '',
        e.username ?? '',
        e.password ?? '',
        e.totp ?? '',
        e.notes ?? '',
        fieldsText(e.fields ?? []),
        e.vault,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** The downloaded file's name: `vitrine-vault-2026-12-18.csv` or `….vault.json`. */
export function exportFileName(kind: 'vitrine' | 'csv', at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `vitrine-vault-${day}.${kind === 'csv' ? 'csv' : 'vault.json'}`;
}
