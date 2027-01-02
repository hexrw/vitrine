// The database browser behind the Data page: what the API asks for, checked
// here; how a dialect answers, in data-sqlite.ts. Free SQL is held to one
// SELECT, WITH or EXPLAIN statement, run on a read-only connection in a child
// process (`vitrine sql --json`) that is stopped at the time limit, with a row
// cap and a response size cap. No value in the database is a secret: tokens
// live in data/secrets.env. A column named like a secret would be masked all
// the same, and tests/data.test.ts fails when one appears.
import { join } from 'node:path';
import type { DataDialect, DataRelated, DataRow, DataTable, DataValue } from '../shared/types.ts';
import { rootDir } from './paths.ts';

export const MASK = '[redacted]';
/** Column names whose values would be secrets. */
const SECRET = /secret|token|passw(or)?d|api[_-]?key|credential|private[_-]?key|session[_-]?key/i;
/** Token counts (input_tokens) are not tokens. */
export const isSecretColumn = (name: string) => SECRET.test(name) && !/(^|_)tokens$/i.test(name);

/**
 * What is the owner's alone: what they write in a chat and have not sent (src/core/kept-drafts.ts),
 * and what they asked about a session with its answer (src/core/asks.ts). `vitrine sql`, which a
 * session may run, refuses a statement that names such a table, and the Data page masks these
 * columns and neither filters nor sorts by them, which would tell what they hold guess by guess. A
 * table cannot be read without its name in the statement, quoted or not.
 */
const PRIVATE: readonly { table: string; columns: readonly string[]; why: string }[] = [
  {
    table: 'chat_drafts',
    columns: ['text', 'files', 'prepared', 'picks'],
    why: 'a draft is its writer’s until it is sent',
  },
  {
    table: 'session_asks',
    columns: ['question', 'answer'],
    why: 'what the owner asked about a session and the answer are theirs; Ask on the session’s page shows them',
  },
  {
    table: 'review_comments',
    columns: ['text', 'lines'],
    why: 'a comment on a session’s changes is its writer’s, and the session gets it once it is sent',
  },
];
export const isPrivateColumn = (table: string, column: string) =>
  PRIVATE.some((p) => p.table === table && p.columns.includes(column));
/**
 * The owner's conversations with the helper and the master, what the master keeps of them and does
 * on their word. Theirs to read on the Data page and with `vitrine sql` in their own shell; inside
 * a session `vitrine sql` refuses a statement that names one. The Data page's own reads are refused
 * a session by their routes (src/server/owner-table.ts).
 */
export const OWNERS_CHATS: readonly string[] = [
  'helper_conversations',
  'helper_messages',
  'master_conversations',
  'master_messages',
  'master_cards',
  'master_actions',
  'master_digests',
  'master_memories',
  'master_memory_versions',
];
/** The owner's saved actions: a session hears their names, never a text (src/core/saved-actions.ts). */
const OWNERS_ACTIONS = 'system_actions';
/**
 * What the owner told each long-living session, with every one's handoffs (src/core/long/memory.ts),
 * and what was recorded of its work, the owner's corrections in their words among it (facts.ts).
 */
const LONG_TABLES = ['long_texts', 'long_events'] as const;
/** What was written to the sessions of every team: a session gets its own with a prompt. */
const TEAM_MESSAGES = 'team_messages';
/** SQLite's own table of the file's raw pages, where it is built in: every row, under no table's name. */
const RAW_PAGES = /sqlite_dbpage/i;

export const ROWS_DEFAULT = 50;
export const ROWS_MAX = 500;
export const QUERY_ROWS_DEFAULT = 1000;
export const QUERY_ROWS_MAX = 5000;
export const QUERY_SIZE_CAP = 2_000_000;
export const QUERY_TIMEOUT_MS = 5000;

export const FILTER_OPS = [
  'eq',
  'ne',
  'lt',
  'lte',
  'gt',
  'gte',
  'like',
  'null',
  'notnull',
] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export interface Filter {
  column: string;
  op: FilterOp;
  value: string;
}

export interface RowsQuery {
  limit: number;
  /** Where the page starts; past the last row, the last page is answered (see pageOf). */
  offset: number;
  sort: string | null;
  dir: 'asc' | 'desc';
  q: string;
  filters: Filter[];
}

export interface QueryAnswer {
  columns: string[];
  rows: DataValue[][];
  truncated: 'rows' | 'size' | null;
  ms: number;
}

/** The database's files on disk, in bytes: `total` is what every endpoint reports. */
export interface DatabaseFiles {
  main: number;
  /** The write-ahead log: grows with writes until a checkpoint moves them into `main`. */
  wal: number;
  /** The log's shared-memory index. */
  shm: number;
  total: number;
}

/** What a dialect module answers. */
export interface DataSource {
  readonly dialect: DataDialect;
  files(): DatabaseFiles;
  /** The parser's error for a statement it cannot parse; null when it parses. */
  syntaxError(sql: string): string | null;
  tables(): DataTable[];
  table(name: string): DataTable | null;
  rows(table: string, query: RowsQuery): { rows: DataRow[]; total: number } | null;
  row(table: string, key: Record<string, string>): { row: DataRow; related: DataRelated[] } | null;
  query(body: string, kind: 'select' | 'explain', limit: number): QueryAnswer;
  close(): void;
}

/** Bad input: the message says what to fix. */
export class DataError extends Error {}

/** ?limit&offset&sort&dir&q&filter=COLUMN:OP:VALUE for a table's rows; throws DataError. */
export function parseRowsQuery(params: URLSearchParams, table: DataTable): RowsQuery {
  const names = new Set(table.columns.map((c) => c.name));
  const masked = new Set(table.columns.filter((c) => c.masked).map((c) => c.name));
  /** A masked column's values must not show in which rows come back, or in what order. */
  const shown = (what: string, column: string) => {
    if (masked.has(column)) {
      throw new DataError(
        `${what}: ${column} is hidden here, so rows are not chosen or ordered by it`,
      );
    }
  };
  const int = (key: string, fallback: number, max: number) => {
    const raw = params.get(key);
    if (raw === null || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > max) {
      throw new DataError(`${key}: a whole number from 0 to ${max}`);
    }
    return n;
  };
  const limit = int('limit', ROWS_DEFAULT, ROWS_MAX) || ROWS_DEFAULT;
  // A 1-based page, when given, says where the page starts instead of offset.
  const page = int('page', 0, Math.floor(Number.MAX_SAFE_INTEGER / ROWS_MAX));
  if (params.get('page') && page < 1) throw new DataError('page: a whole number from 1');
  const offset = params.get('page')
    ? (page - 1) * limit
    : int('offset', 0, Number.MAX_SAFE_INTEGER);
  const sort = params.get('sort') || null;
  if (sort !== null && !names.has(sort)) throw new DataError(`sort: no column ${sort}`);
  if (sort !== null) shown('sort', sort);
  const dir = params.get('dir') ?? 'asc';
  if (dir !== 'asc' && dir !== 'desc') throw new DataError('dir: asc or desc');
  const filters = params.getAll('filter').map((text): Filter => {
    const first = text.indexOf(':');
    const second = first < 0 ? -1 : text.indexOf(':', first + 1);
    const column = first < 0 ? text : text.slice(0, first);
    const op = FILTER_OPS.find(
      (o) => o === (second < 0 ? text.slice(first + 1) : text.slice(first + 1, second)),
    );
    if (!names.has(column)) throw new DataError(`filter: no column ${column}`);
    shown('filter', column);
    if (!op) throw new DataError(`filter: COLUMN:OP:VALUE, OP one of ${FILTER_OPS.join(', ')}`);
    return { column, op, value: second < 0 ? '' : text.slice(second + 1) };
  });
  return { limit, offset, sort, dir, q: (params.get('q') ?? '').slice(0, 200), filters };
}

/**
 * Where a page of `limit` rows out of `total` really starts: an offset past the
 * last row moves back to the start of the last page (0 when there are none).
 * Returns that offset, its 1-based page and the number of pages (at least 1).
 */
export function pageOf(
  offset: number,
  limit: number,
  total: number,
): { offset: number; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(total / limit));
  const start = offset < total ? offset : (pages - 1) * limit;
  return { offset: start, page: Math.floor(start / limit) + 1, pages };
}

// --------------------------------------------------------------- free SQL

export type Checked = { body: string; kind: 'select' | 'explain' } | { error: string };

/**
 * Holds free SQL to one SELECT, WITH or EXPLAIN statement: comments and
 * quoted text are skipped while looking, a trailing semicolon is dropped, and
 * writes hidden in a WITH are refused. A statement `syntaxError` cannot parse
 * gets that error instead. The read-only connection is what enforces it; this
 * says why early. `inSession`: a Claude Code session asks (OWNERS_CHATS).
 */
export function checkStatement(
  sql: string,
  syntaxError: (statement: string) => string | null = () => null,
  inSession = false,
): Checked {
  if (sql.length > 100_000) return { error: 'the statement is too long' };
  const named = PRIVATE.find((p) => sql.toLowerCase().includes(p.table));
  if (named) return { error: `${named.table} is not read here: ${named.why}` };
  const chat = inSession && OWNERS_CHATS.find((table) => sql.toLowerCase().includes(table));
  if (chat) {
    return {
      error: `${chat} is not read inside a Claude Code session: the owner's conversations with the helper and the master are theirs. Ask them, in your own chat, for what you need to know from there`,
    };
  }
  if (inSession && sql.toLowerCase().includes(OWNERS_ACTIONS)) {
    return {
      error: `${OWNERS_ACTIONS} is not read inside a Claude Code session: what the owner saved there is theirs. vitrine system list names what a session may ask for`,
    };
  }
  const long = inSession && LONG_TABLES.find((table) => sql.toLowerCase().includes(table));
  if (long) {
    return {
      error: `${long} is not read inside a Claude Code session: it holds what the owner told each long-living session. vitrine charter and vitrine lesson look show this one's`,
    };
  }
  if (inSession && sql.toLowerCase().includes(TEAM_MESSAGES)) {
    return {
      error: `${TEAM_MESSAGES} is not read inside a Claude Code session: it holds what was written to every team's sessions. vitrine team shows this one's team`,
    };
  }
  if (RAW_PAGES.test(sql)) {
    return { error: 'sqlite_dbpage is not read here: name the table whose rows you want' };
  }
  let plain = '';
  let end = -1;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const nl = sql.indexOf('\n', i);
      i = nl < 0 ? sql.length : nl;
      plain += ' ';
      continue;
    }
    if (c === '/' && next === '*') {
      const close = sql.indexOf('*/', i + 2);
      i = close < 0 ? sql.length : close + 1;
      plain += ' ';
      continue;
    }
    if (c === "'" || c === '"' || c === '`' || c === '[') {
      const closer = c === '[' ? ']' : c;
      let j = i + 1;
      for (; j < sql.length; j++) {
        if (sql[j] === closer) {
          if (closer !== ']' && sql[j + 1] === closer) j++;
          else break;
        }
      }
      plain += end >= 0 ? '\u0000' : c === "'" ? " '' " : ' x ';
      i = j;
      continue;
    }
    if (c === ';') {
      if (end < 0) end = i;
      plain += ';';
      continue;
    }
    plain += end >= 0 && c?.trim() ? '\u0000' : (c ?? '');
  }
  if (plain.includes('\u0000') || (plain.match(/;/g) ?? []).length > 1) {
    return { error: 'one statement only' };
  }
  const body = (end >= 0 ? sql.slice(0, end) : sql).trim();
  if (!body) return { error: 'an empty statement' };
  // Text the parser cannot read gets the parser's own words: a refusal would not explain it,
  // and run as a read it would fail inside the wrapper that caps its rows.
  const syntax = syntaxError(body);
  if (syntax) return { error: syntax };
  const words = plain.trim().toLowerCase();
  const first = /^[a-z]+/.exec(words)?.[0] ?? '';
  if (first !== 'select' && first !== 'with' && first !== 'explain') {
    return { error: 'only SELECT, WITH or EXPLAIN statements are run' };
  }
  if (
    /\b(insert|replace)\s+into\b|\bupdate\s+\S+\s+set\b|\bdelete\s+from\b|\b(attach|detach|pragma|vacuum|load_extension)\b/.test(
      words,
    )
  ) {
    return { error: 'only reads are run' };
  }
  return { body, kind: first === 'explain' ? 'explain' : 'select' };
}

/** The command that runs this same Vitrine: the binary, or bun with the CLI's source. */
export function vitrineCommand(): string[] {
  const compiled = Bun.main.startsWith('/$bunfs') || Bun.main.startsWith('B:\\~BUN');
  return compiled
    ? [process.execPath]
    : [process.execPath, join(rootDir(), 'src', 'cli', 'main.ts')];
}

export type QueryOutcome =
  | ({ ok: true } & QueryAnswer)
  | { ok: false; status: 400 | 504 | 500; error: string };

/**
 * Runs a checked statement in `vitrine sql --json`, a child process with a
 * read-only connection, stopped after `timeoutMs` (504: "took longer than 5 s"). It asks for the
 * page, whatever this server was started from: in no session's name.
 */
export async function queryInChild(
  sql: string,
  limit: number,
  {
    db,
    timeoutMs = QUERY_TIMEOUT_MS,
    env = process.env,
  }: { db?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<QueryOutcome> {
  const args = ['sql', '--json', '--limit', String(limit), ...(db ? ['--db', db] : []), '-'];
  const proc = Bun.spawn([...vitrineCommand(), ...args], {
    stdin: Buffer.from(sql),
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      ...env,
      VITRINE_CLASSIFIER_MODEL: 'off',
      CLAUDE_CODE_SESSION_ID: undefined,
      VITRINE_TERMINAL: undefined,
    },
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill('SIGKILL');
  }, timeoutMs);
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  await proc.exited;
  clearTimeout(timer);
  if (timedOut) return { ok: false, status: 504, error: `took longer than ${timeoutMs / 1000} s` };
  try {
    const parsed: unknown = JSON.parse(out);
    if (parsed && typeof parsed === 'object' && 'columns' in parsed) {
      return { ok: true, ...(parsed as QueryAnswer) };
    }
    if (parsed && typeof parsed === 'object' && 'error' in parsed) {
      const error = (parsed as { error: unknown }).error;
      return { ok: false, status: 400, error: String(error).slice(0, 500) };
    }
  } catch {
    // not JSON: the child failed before answering
  }
  return { ok: false, status: 500, error: (err || out).trim().slice(0, 300) || 'the query failed' };
}
