// What the Data page keeps in its address, and the server's filter form: read by the router
// on the first load, so kept apart from the rest of the page's logic (data.ts).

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

export const FILTER_LABEL: Record<FilterOp, string> = {
  eq: 'is',
  ne: 'is not',
  lt: 'is less than',
  lte: 'is at most',
  gt: 'is more than',
  gte: 'is at least',
  like: 'contains',
  null: 'is empty',
  notnull: 'is not empty',
};

export const isFilterOp = (value: string): value is FilterOp =>
  (FILTER_OPS as readonly string[]).includes(value);

/** Whether the op takes a value ("is empty" does not). */
export const takesValue = (op: FilterOp) => op !== 'null' && op !== 'notnull';

export interface DataFilter {
  column: string;
  op: FilterOp;
  value: string;
}

/** COLUMN:OP:VALUE (the value may hold colons); null when the server would refuse it. */
export function parseFilter(text: string): DataFilter | null {
  const first = text.indexOf(':');
  if (first <= 0) return null;
  const column = text.slice(0, first);
  const rest = text.slice(first + 1);
  const second = rest.indexOf(':');
  const op = second < 0 ? rest : rest.slice(0, second);
  if (!isFilterOp(op)) return null;
  const value = second < 0 ? '' : rest.slice(second + 1);
  return { column, op, value: takesValue(op) ? value : '' };
}

export type DataTab = 'browse' | 'sql';

export const PAGE_SIZES = [25, 50, 100, 250] as const;

/** What the Data page keeps in its address. */
export interface DataSearch {
  table?: string;
  tab?: DataTab;
  q?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
  /** 0-based. */
  page?: number;
  size?: number;
  /** COLUMN:OP:VALUE each. */
  filter?: string[];
}

const nonEmpty = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v : undefined;

const integer = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) ? n : undefined;
};

export function parseDataSearch(raw: Record<string, unknown>): DataSearch {
  const search: DataSearch = {};
  const table = nonEmpty(raw.table);
  if (table) search.table = table;
  if (raw.tab === 'sql' || raw.tab === 'browse') search.tab = raw.tab;
  const q = nonEmpty(raw.q);
  if (q) search.q = q;
  const sort = nonEmpty(raw.sort);
  if (sort) search.sort = sort;
  if (raw.dir === 'asc' || raw.dir === 'desc') search.dir = raw.dir;
  const page = integer(raw.page);
  if (page !== undefined && page >= 0) search.page = page;
  const size = integer(raw.size);
  if (size !== undefined && (PAGE_SIZES as readonly number[]).includes(size)) search.size = size;
  const list = Array.isArray(raw.filter)
    ? raw.filter
    : raw.filter === undefined
      ? []
      : [raw.filter];
  const filters = list.filter((f): f is string => typeof f === 'string' && parseFilter(f) !== null);
  if (filters.length > 0) search.filter = filters;
  return search;
}
