// The database browser's SQLite side: everything that knows the dialect
// (introspection pragmas, identifier quoting, LIKE escapes, rowid). It reads
// through its own read-only connection with query_only on, so nothing it runs
// can write. A Postgres version would be another module with the same shape
// (DataSource in data.ts).
import { Database, type SQLQueryBindings } from 'bun:sqlite';
import { statSync } from 'node:fs';
import type {
  DataColumn,
  DataForeignKey,
  DataReference,
  DataRelated,
  DataRow,
  DataTable,
  DataValue,
} from '../shared/types.ts';
import {
  type DatabaseFiles,
  type DataSource,
  isPrivateColumn,
  isSecretColumn,
  MASK,
  QUERY_SIZE_CAP,
  type QueryAnswer,
  type RowsQuery,
} from './data.ts';

const RELATED_ROWS = 50;

/** "name" with inner quotes doubled. */
export const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

type Raw = string | number | bigint | boolean | Uint8Array | null;

/** A value as the API sends it: blobs by their size, big integers as numbers. */
export function toValue(raw: Raw | undefined): DataValue {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Uint8Array) return { blob: raw.byteLength };
  if (typeof raw === 'bigint') return Number(raw);
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  return raw;
}

const isText = (type: string) => type === '' || /CHAR|CLOB|TEXT/i.test(type);

interface Info {
  table: DataTable;
  /** Views and tables without a declared key are read by rowid where there is one. */
  rowid: boolean;
}

export class SqliteData implements DataSource {
  readonly dialect = 'sqlite' as const;
  readonly #path: string;
  #db: Database | null = null;

  constructor(path: string) {
    this.#path = path;
  }

  get #conn(): Database {
    if (!this.#db) {
      const db = new Database(this.#path, { readonly: true });
      db.exec('PRAGMA query_only = ON; PRAGMA busy_timeout = 5000;');
      this.#db = db;
    }
    return this.#db;
  }

  close(): void {
    this.#db?.close();
    this.#db = null;
  }

  files(): DatabaseFiles {
    return databaseFiles(this.#path);
  }

  syntaxError(sql: string): string | null {
    return sqliteSyntaxError(sql);
  }

  #names(): { name: string; type: string }[] {
    const rows = this.#conn.query('PRAGMA table_list').all() as {
      schema: string;
      name: string;
      type: string;
    }[];
    return rows
      .filter(
        (r) =>
          r.schema === 'main' &&
          (r.type === 'table' || r.type === 'view' || r.type === 'virtual') &&
          !r.name.startsWith('sqlite_'),
      )
      .map((r) => ({ name: r.name, type: r.type }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  #columns(table: string): DataColumn[] {
    const rows = this.#conn.query(`PRAGMA table_info(${quote(table)})`).all() as {
      name: string;
      type: string;
      notnull: number;
      dflt_value: string | null;
      pk: number;
    }[];
    return rows.map((r) => ({
      name: r.name,
      type: r.type,
      notNull: r.notnull === 1,
      primaryKey: r.pk,
      defaultValue: r.dflt_value,
      masked: isSecretColumn(r.name) || isPrivateColumn(table, r.name),
    }));
  }

  #foreignKeys(table: string, primaryKeyOf: (t: string) => string[]): DataForeignKey[] {
    const rows = this.#conn.query(`PRAGMA foreign_key_list(${quote(table)})`).all() as {
      id: number;
      seq: number;
      table: string;
      from: string;
      to: string | null;
      on_delete: string;
    }[];
    const byId = new Map<number, DataForeignKey>();
    for (const r of rows.sort((a, b) => a.id - b.id || a.seq - b.seq)) {
      let fk = byId.get(r.id);
      if (!fk) {
        fk = { columns: [], table: r.table, references: [], onDelete: r.on_delete.toLowerCase() };
        byId.set(r.id, fk);
      }
      fk.columns.push(r.from);
      // A key naming no columns points at the other table's primary key.
      fk.references.push(r.to ?? primaryKeyOf(r.table)[r.seq] ?? 'rowid');
    }
    return [...byId.values()];
  }

  #info(): Map<string, Info> {
    const names = this.#names();
    const columns = new Map(names.map((n) => [n.name, this.#columns(n.name)]));
    const primaryKeyOf = (name: string) =>
      (columns.get(name) ?? [])
        .filter((c) => c.primaryKey > 0)
        .sort((a, b) => a.primaryKey - b.primaryKey)
        .map((c) => c.name);
    const infos = new Map<string, Info>();
    for (const { name, type } of names) {
      const cols = columns.get(name) ?? [];
      infos.set(name, {
        rowid: type === 'table' && primaryKeyOf(name).length === 0,
        table: {
          name,
          rows: 0,
          columns: cols,
          primaryKey: primaryKeyOf(name),
          foreignKeys: type === 'table' ? this.#foreignKeys(name, primaryKeyOf) : [],
          referencedBy: [],
        },
      });
    }
    for (const info of infos.values()) {
      for (const fk of info.table.foreignKeys) {
        const target = infos.get(fk.table);
        const ref: DataReference = {
          table: info.table.name,
          columns: fk.columns,
          references: fk.references,
        };
        target?.table.referencedBy.push(ref);
      }
    }
    return infos;
  }

  tables(): DataTable[] {
    return [...this.#info().values()].map(({ table }) => ({
      ...table,
      rows: this.#count(table.name, '', []),
    }));
  }

  table(name: string): DataTable | null {
    return this.#info().get(name)?.table ?? null;
  }

  #count(table: string, where: string, params: SQLQueryBindings[]): number {
    const row = this.#conn
      .query(`SELECT count(*) AS n FROM ${quote(table)}${where}`)
      .get(...params) as { n: number } | null;
    return row?.n ?? 0;
  }

  /** A row object; masked columns hidden; a rowid table's rowid kept as `rowid`. */
  #toRow(raw: Record<string, Raw>, columns: DataColumn[]): DataRow {
    const row: DataRow = {};
    for (const [key, value] of Object.entries(raw)) {
      const column = columns.find((c) => c.name === key);
      row[key] = column?.masked && value !== null ? MASK : toValue(value);
    }
    return row;
  }

  #select(info: Info): string {
    return info.rowid ? 'SELECT rowid AS rowid, *' : 'SELECT *';
  }

  rows(name: string, query: RowsQuery): { rows: DataRow[]; total: number } | null {
    const info = this.#info().get(name);
    if (!info) return null;
    const { table } = info;
    const clauses: string[] = [];
    const params: SQLQueryBindings[] = [];
    if (query.q) {
      const text = table.columns.filter((c) => isText(c.type) && !c.masked);
      if (text.length > 0) {
        clauses.push(`(${text.map((c) => `${quote(c.name)} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
        params.push(...text.map(() => `%${escapeLike(query.q)}%`));
      } else clauses.push('0');
    }
    for (const f of query.filters) {
      const col = quote(f.column);
      switch (f.op) {
        case 'null':
          clauses.push(`${col} IS NULL`);
          break;
        case 'notnull':
          clauses.push(`${col} IS NOT NULL`);
          break;
        case 'like':
          clauses.push(`${col} LIKE ? ESCAPE '\\'`);
          params.push(`%${escapeLike(f.value)}%`);
          break;
        default: {
          const ops = { eq: '=', ne: '!=', lt: '<', lte: '<=', gt: '>', gte: '>=' } as const;
          clauses.push(`${col} ${ops[f.op]} ?`);
          params.push(f.value);
        }
      }
    }
    const where = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
    const dir = query.dir === 'desc' ? 'DESC' : 'ASC';
    const keys = info.rowid ? ['rowid'] : table.primaryKey;
    const order = [
      ...(query.sort ? [`${quote(query.sort)} ${dir}`] : []),
      ...keys.filter((k) => k !== query.sort).map((k) => `${quote(k)} ${query.sort ? 'ASC' : dir}`),
    ];
    const sql =
      `${this.#select(info)} FROM ${quote(name)}${where}` +
      `${order.length > 0 ? ` ORDER BY ${order.join(', ')}` : ''} LIMIT ? OFFSET ?`;
    const rows = this.#conn.query(sql).all(...params, query.limit, query.offset) as Record<
      string,
      Raw
    >[];
    return {
      rows: rows.map((r) => this.#toRow(r, table.columns)),
      total: this.#count(name, where, params),
    };
  }

  /** The row a key names: the primary key's columns, or rowid. */
  row(name: string, key: Record<string, string>): { row: DataRow; related: DataRelated[] } | null {
    const infos = this.#info();
    const info = infos.get(name);
    if (!info) return null;
    const keys = info.rowid ? ['rowid'] : info.table.primaryKey;
    if (keys.length === 0 || keys.some((k) => key[k] === undefined)) return null;
    const raw = this.#conn
      .query(
        `${this.#select(info)} FROM ${quote(name)} WHERE ${keys.map((k) => `${quote(k)} = ?`).join(' AND ')}`,
      )
      .get(...keys.map((k) => key[k] ?? null)) as Record<string, Raw> | null;
    if (!raw) return null;
    const related: DataRelated[] = [];
    const lookup = (
      direction: DataRelated['direction'],
      table: string,
      columns: string[],
      match: string[],
      values: SQLQueryBindings[],
    ) => {
      const other = infos.get(table);
      if (!other || values.some((v) => v === null || v === undefined)) return;
      const where = ` WHERE ${match.map((c) => `${quote(c)} = ?`).join(' AND ')}`;
      const rows = this.#conn
        .query(`${this.#select(other)} FROM ${quote(table)}${where} LIMIT ${RELATED_ROWS}`)
        .all(...values) as Record<string, Raw>[];
      related.push({
        direction,
        table,
        columns,
        rows: rows.map((r) => this.#toRow(r, other.table.columns)),
        total: this.#count(table, where, values),
      });
    };
    for (const fk of info.table.foreignKeys) {
      const values = fk.columns.map((c) => raw[c] ?? null);
      lookup('outgoing', fk.table, fk.columns, fk.references, values);
    }
    for (const ref of info.table.referencedBy) {
      const values = ref.references.map((c) => raw[c] ?? null);
      lookup('incoming', ref.table, ref.columns, ref.columns, values);
    }
    return { row: this.#toRow(raw, info.table.columns), related };
  }

  /**
   * Runs a statement data.ts has checked: a SELECT or WITH wrapped so at most
   * `limit` + 1 rows come back, an EXPLAIN as it is. Synchronous: the caller
   * runs it in a child process it can stop.
   */
  query(body: string, kind: 'select' | 'explain', limit: number): QueryAnswer {
    const started = performance.now();
    const sql = kind === 'select' ? `SELECT * FROM (\n${body}\n) LIMIT ${limit + 1}` : body;
    const stmt = this.#conn.query(sql);
    const columns = stmt.columnNames;
    const masked = columns.map((c) => isSecretColumn(c.replace(/:\d+$/, '')));
    const all = stmt.values() as Raw[][];
    const rows: DataValue[][] = [];
    let size = 0;
    let truncated: QueryAnswer['truncated'] = all.length > limit ? 'rows' : null;
    for (const raw of all.slice(0, limit)) {
      const row = raw.map((v, i) => (masked[i] && v !== null ? MASK : toValue(v)));
      size += JSON.stringify(row).length + 1;
      if (size > QUERY_SIZE_CAP) {
        truncated = 'size';
        break;
      }
      rows.push(row);
    }
    return { columns, rows, truncated, ms: Math.round(performance.now() - started) };
  }
}

/**
 * The size of a database on disk: the main file, its write-ahead log and the
 * log's shared-memory index, as they are now. Every endpoint that reports the
 * database's size uses this.
 */
export function databaseFiles(path: string): DatabaseFiles {
  const size = (file: string) => {
    try {
      return statSync(file).size;
    } catch {
      return 0; // no such file
    }
  };
  const main = size(path);
  const wal = size(`${path}-wal`);
  const shm = size(`${path}-shm`);
  return { main, wal, shm, total: main + wal + shm };
}

let parser: Database | null = null;

/**
 * SQLite's own error for a statement it cannot parse ('near "SELEKT": syntax
 * error'); null when it parses. Compiled on an empty in-memory database and
 * never run, so unknown tables and columns do not count: only the grammar.
 */
export function sqliteSyntaxError(sql: string): string | null {
  parser ??= new Database(':memory:');
  try {
    parser.prepare(sql).finalize();
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return /syntax error|incomplete input|unrecognized token/i.test(message) ? message : null;
  }
}

/** LIKE wildcards in a search text matched literally (ESCAPE '\'). */
export const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
