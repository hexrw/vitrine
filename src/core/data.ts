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

/** What a dialect module answers. */
export interface DataSource {
  readonly dialect: DataDialect;
  bytes(): number;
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
  const offset = int('offset', 0, Number.MAX_SAFE_INTEGER);
  const sort = params.get('sort') || null;
  if (sort !== null && !names.has(sort)) throw new DataError(`sort: no column ${sort}`);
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
    if (!op) throw new DataError(`filter: COLUMN:OP:VALUE, OP one of ${FILTER_OPS.join(', ')}`);
    return { column, op, value: second < 0 ? '' : text.slice(second + 1) };
  });
  return { limit, offset, sort, dir, q: (params.get('q') ?? '').slice(0, 200), filters };
}

// --------------------------------------------------------------- free SQL

export type Checked = { body: string; kind: 'select' | 'explain' } | { error: string };

/**
 * Holds free SQL to one SELECT, WITH or EXPLAIN statement: comments and
 * quoted text are skipped while looking, a trailing semicolon is dropped, and
 * writes hidden in a WITH are refused. The read-only connection is what
 * enforces it; this says why early.
 */
export function checkStatement(sql: string): Checked {
  if (sql.length > 100_000) return { error: 'the statement is too long' };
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
  const body = (end >= 0 ? sql.slice(0, end) : sql).trim();
  if (!body) return { error: 'an empty statement' };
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
 * read-only connection, stopped after `timeoutMs`.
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
    env: { ...env, VITRINE_CLASSIFIER_MODEL: 'off' },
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
  if (timedOut) return { ok: false, status: 504, error: `stopped after ${timeoutMs / 1000} s` };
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
