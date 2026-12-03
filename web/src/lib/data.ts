// The Data page's logic: how a cell reads, the row endpoint's query and where a row leads in
// the app. What the address holds is in data-search.ts. The page itself is in features/database.
import type { DataColumn, DataRelated, DataRow, DataTable, DataValue } from '@shared/types';
import { type DataFilter, takesValue } from './data-search';
import { bytes } from './format';
import { duration } from './timeline';

/** How a cell reads in the grid: its kind decides its look; `text` is one line. */
export type CellView =
  | { kind: 'null'; text: string }
  | { kind: 'blob'; text: string }
  | { kind: 'masked'; text: string }
  | { kind: 'time'; text: string; ms: number }
  | { kind: 'number'; text: string; hint?: string }
  | { kind: 'json'; text: string }
  | { kind: 'long'; text: string }
  | { kind: 'text'; text: string };

/** Longer than this, a text cell shows its start and the rest opens in the row's sheet. */
export const CELL_CHARS = 120;

// Epoch milliseconds between 2001 and 2100: a time, not a count.
const MS_FROM = 978_307_200_000;
const MS_TO = 4_102_444_800_000;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** A moment as "2026-12-03 09:05:07", in this browser's time zone. */
export function formatStamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

const isTimeColumn = (name: string) => /(^|_)(at|time|date)$/i.test(name);
const isDurationColumn = (name: string) => /_ms$/i.test(name);

function parseJson(text: string): unknown {
  const t = text.trim();
  if (!(t.startsWith('{') || t.startsWith('['))) return undefined;
  try {
    return JSON.parse(t) as unknown;
  } catch {
    return undefined;
  }
}

/** How one value of a column reads in the grid. */
export function cellView(column: DataColumn, value: DataValue): CellView {
  if (value === null) return { kind: 'null', text: 'NULL' };
  if (typeof value === 'object') return { kind: 'blob', text: `Blob, ${bytes(value.blob)}` };
  if (column.masked) return { kind: 'masked', text: String(value) };
  if (typeof value === 'number') {
    if (isTimeColumn(column.name) && value >= MS_FROM && value < MS_TO) {
      return { kind: 'time', text: formatStamp(value), ms: value };
    }
    if (isDurationColumn(column.name) && value > 0) {
      return { kind: 'number', text: String(value), hint: duration(value) };
    }
    return { kind: 'number', text: String(value) };
  }
  const json = parseJson(value);
  if (json !== undefined) return { kind: 'json', text: JSON.stringify(json) };
  if (value.length > CELL_CHARS || value.includes('\n')) {
    const firstLine = value.split('\n', 1)[0] ?? '';
    const start =
      firstLine.length > CELL_CHARS ? firstLine.slice(0, CELL_CHARS).trimEnd() : firstLine;
    return { kind: 'long', text: start.length < CELL_CHARS ? `${start} …` : `${start}…` };
  }
  return { kind: 'text', text: value };
}

/** A value formatted for reading in full: JSON indented, the rest as stored. */
export function cellFull(value: DataValue): string {
  if (value === null) return 'NULL';
  if (typeof value === 'object') return `Blob, ${bytes(value.blob)}`;
  if (typeof value === 'number') return String(value);
  const json = parseJson(value);
  return json === undefined ? value : JSON.stringify(json, null, 2);
}

/** What "Copy" puts on the clipboard for one cell. */
export function cellCopyText(value: DataValue): string {
  if (value === null) return '';
  if (typeof value === 'object') return `[blob, ${value.blob} bytes]`;
  return String(value);
}

/** A row as indented JSON, for "Copy row". */
export const rowJson = (row: DataRow): string => JSON.stringify(row, null, 2);

const RANK = (v: DataValue) =>
  v === null ? 3 : typeof v === 'object' ? 2 : typeof v === 'number' ? 0 : 1;

/** Orders values as a query result sorts on the page: numbers, then text, then blobs, then empty. */
export function compareValues(a: DataValue, b: DataValue): number {
  const rank = RANK(a) - RANK(b);
  if (rank !== 0) return rank;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') {
    return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  }
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    return a.blob - b.blob;
  }
  return 0;
}

// -------------------------------------------------------------------- filters

export function filterParam(filter: DataFilter): string {
  return takesValue(filter.op)
    ? `${filter.column}:${filter.op}:${filter.value}`
    : `${filter.column}:${filter.op}`;
}

export interface RowsRequest {
  /** 0-based. */
  page: number;
  size: number;
  sort: string | null;
  dir: 'asc' | 'desc';
  q: string;
  filters: readonly DataFilter[];
}

/** The query string of GET /api/data/tables/:table/rows for one page. */
export function rowsSearch(request: RowsRequest): string {
  const params = new URLSearchParams({
    limit: String(request.size),
    offset: String(request.page * request.size),
  });
  if (request.sort) {
    params.set('sort', request.sort);
    params.set('dir', request.dir);
  }
  if (request.q.trim()) params.set('q', request.q.trim());
  for (const filter of request.filters) params.append('filter', filterParam(filter));
  return params.toString();
}

const count = (n: number) => n.toLocaleString('en-US');

/** "1–50 of 1,284". */
export function pageRange(offset: number, shown: number, total: number): string {
  if (total === 0) return 'No rows';
  return `${count(offset + 1)}–${count(Math.min(offset + shown, total))} of ${count(total)}`;
}

// ------------------------------------------------------------------ one row

/** The row endpoint's key: the primary key's columns, else the rowid; null when neither is there. */
export function rowKeyOf(table: DataTable, row: DataRow): Record<string, string> | null {
  const names = table.primaryKey.length > 0 ? table.primaryKey : ['rowid'];
  const key: Record<string, string> = {};
  for (const name of names) {
    const value = row[name];
    if (value === null || value === undefined || typeof value === 'object') return null;
    key[name] = String(value);
  }
  return key;
}

/** Where a row leads in the app. */
export type AppLink =
  | { kind: 'session'; id: string; hash?: string }
  | { kind: 'project'; id: string }
  | { kind: 'workItem'; id: string }
  | { kind: 'external'; url: string };

const text = (row: DataRow, column: string): string | null => {
  const value = row[column];
  return typeof value === 'string' && value !== '' ? value : null;
};

/** The app's own page for a row (a session, an item on its session's page, a project, a work item). */
export function appLinkOf(tableName: string, row: DataRow): AppLink | null {
  switch (tableName) {
    case 'sessions': {
      const id = text(row, 'id');
      return id ? { kind: 'session', id } : null;
    }
    case 'items': {
      const session = text(row, 'session_id');
      const id = row.id;
      if (!session) return null;
      return typeof id === 'number' ? { kind: 'session', id: session, hash: `item-${id}` } : null;
    }
    case 'projects': {
      const id = text(row, 'id');
      return id ? { kind: 'project', id } : null;
    }
    case 'work_items': {
      const id = text(row, 'id');
      return id ? { kind: 'workItem', id } : null;
    }
    case 'pull_requests': {
      const url = text(row, 'url');
      return url && /^https?:\/\//i.test(url) ? { kind: 'external', url } : null;
    }
  }
  const session = text(row, 'session_id');
  if (session) return { kind: 'session', id: session };
  const project = text(row, 'project_id');
  if (project) return { kind: 'project', id: project };
  return null;
}

const LABEL_COLUMNS = ['name', 'title', 'key', 'subject', 'text', 'path', 'url', 'command'];

/** A row in a few words: its key, and the first column that reads like a name. */
export function rowLabel(table: DataTable | undefined, row: DataRow): string {
  const key = table ? rowKeyOf(table, row) : null;
  const label = LABEL_COLUMNS.map((c) => row[c]).find(
    (v): v is string => typeof v === 'string' && v.trim() !== '',
  );
  const parts = [key ? Object.values(key).join(', ') : null, label ?? null].filter(
    (p): p is string => p !== null,
  );
  return parts.length > 0 ? parts.join(' · ') : 'A row';
}

/** "Its sessions row (session_id)", "items pointing here (session_id)". */
export function relatedTitle(related: Pick<DataRelated, 'direction' | 'table' | 'columns'>) {
  const via = related.columns.join(', ');
  return related.direction === 'outgoing'
    ? `Its ${related.table} row (${via})`
    : `${related.table} pointing here (${via})`;
}

// --------------------------------------------------------------------- query

/** A query's columns with ids of their own: names may repeat. */
export function resultColumns(names: readonly string[]): { id: string; name: string }[] {
  return names.map((name, i) => ({ id: `c${i}`, name }));
}

export interface ExampleQuery {
  title: string;
  sql: string;
}

export const EXAMPLE_QUERIES: readonly ExampleQuery[] = [
  {
    title: 'Sessions with the most evidence',
    sql: `SELECT s.name, s.project, count(i.id) AS items
FROM sessions s JOIN items i ON i.session_id = s.id
WHERE i.trashed_at IS NULL
GROUP BY s.id ORDER BY items DESC LIMIT 20`,
  },
  {
    title: 'Items by kind',
    sql: `SELECT kind, count(*) AS items
FROM items WHERE trashed_at IS NULL
GROUP BY kind ORDER BY items DESC`,
  },
  {
    title: 'Open pull requests',
    sql: `SELECT repo_path, number, title, ci_state, review_state
FROM pull_requests WHERE state = 'open'
ORDER BY updated_at DESC`,
  },
  {
    title: 'Records whose sync failed',
    sql: `SELECT 'pull request' AS kind, url, sync_error FROM pull_requests WHERE sync_error IS NOT NULL
UNION ALL
SELECT 'work item', coalesce(url, key), sync_error FROM work_items WHERE sync_error IS NOT NULL`,
  },
  {
    title: 'Working time per day',
    sql: `SELECT day, round(sum(work_ms) / 3600000.0, 1) AS hours, sum(prompts) AS prompts
FROM activity_days GROUP BY day ORDER BY day DESC LIMIT 31`,
  },
];

export {
  type DataFilter,
  type DataSearch,
  type DataTab,
  FILTER_LABEL,
  FILTER_OPS,
  type FilterOp,
  isFilterOp,
  PAGE_SIZES,
  parseDataSearch,
  parseFilter,
  takesValue,
} from './data-search';
