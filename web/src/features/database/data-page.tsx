import type { DataRow, DataTable } from '@shared/types';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Columns3, RefreshCw, Search } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { dataRowsQuery } from '@/api/page-queries';
import { dataTablesQuery } from '@/api/queries';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Pager } from '@/components/pager';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { InlineError } from '@/features/errors/error-box';
import { isPairedDevice } from '@/features/remote/caller';
import { OnMac } from '@/features/remote/on-mac';
import { useDocumentTitle } from '@/hooks/use-document-title';
import {
  clampPage,
  type DataFilter,
  type DataSearch,
  type DataTab,
  filterParam,
  PAGE_SIZES,
  pageCount,
  pageRange,
  parseFilter,
  rowKeyOf,
  rowsSearch,
} from '@/lib/data';
import { bytes } from '@/lib/format';
import { ERRORS } from '@/lib/glossary-errors';
import { cn } from '@/lib/utils';
import { ColumnFilter, FilterChips } from './column-filter';
import { DataGrid, type GridColumn, type GridSort } from './data-grid';
import { RowSheet, type RowTarget } from './row-sheet';
import { SqlPanel } from './sql-panel';

const DEFAULT_SIZE = 50;
const DEFAULT_TABLE = 'sessions';

type SetSearch = (patch: Partial<DataSearch>) => void;

/** The tables, each with its rows; the chosen one is tinted like the sidebar's. */
function TableList({
  tables,
  current,
  onPick,
}: {
  tables: readonly DataTable[];
  current: string;
  onPick: (name: string) => void;
}) {
  return (
    <nav aria-label="Tables" className="max-lg:hidden">
      <ul className="grid gap-0.5">
        {tables.map((t) => {
          const active = t.name === current;
          return (
            <li key={t.name}>
              <button
                type="button"
                aria-current={active ? 'true' : undefined}
                onClick={() => onPick(t.name)}
                className={cn(
                  'flex h-8 w-full items-center justify-between gap-3 rounded-full px-3 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  active ? 'bg-tint font-medium text-tint-ink' : 'hover:bg-accent',
                )}
              >
                <span className="min-w-0 truncate">{t.name}</span>
                <span
                  className={cn(
                    'shrink-0 text-xs tabular-nums',
                    !active && 'text-muted-foreground',
                  )}
                >
                  {t.rows.toLocaleString('en-US')}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The search box: it writes the address a moment after typing stops. */
function RowSearch({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text === value) return;
    const timer = window.setTimeout(() => onChange(text), 300);
    return () => window.clearTimeout(timer);
  }, [text, value, onChange]);
  return (
    <div className="relative w-full sm:w-64">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        aria-label="Find rows: any text column contains"
        placeholder="Find in text columns"
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="h-8 bg-card pl-8"
      />
    </div>
  );
}

/** One table: its rows a page at a time, sorted, searched and filtered by the server. */
function TableBrowser({
  table,
  search,
  setSearch,
  onOpenRow,
}: {
  table: DataTable;
  search: DataSearch;
  setSearch: SetSearch;
  onOpenRow: (row: DataRow) => void;
}) {
  const queryClient = useQueryClient();
  const [visibility, setVisibility] = useState<Record<string, boolean>>({});
  const asked = search.page ?? 0;
  const size = search.size ?? DEFAULT_SIZE;
  const filters = (search.filter ?? []).map(parseFilter).filter((f): f is DataFilter => f !== null);
  // A page past the end (an old link, rows deleted since) is the last page, in the address too.
  // Without a search or filters the table's own count says where the end is; with them, the answer.
  const [answered, setAnswered] = useState<number | null>(null);
  const known = !search.q && filters.length === 0 ? table.rows : answered;
  const page = known === null ? asked : clampPage(asked, known, size);
  useEffect(() => {
    if (page !== asked) setSearch({ page: page || undefined });
  }, [page, asked, setSearch]);
  const sort: GridSort | null = search.sort
    ? { id: search.sort, desc: search.dir === 'desc' }
    : null;
  const request = rowsSearch({
    page,
    size,
    sort: sort?.id ?? null,
    dir: sort?.desc ? 'desc' : 'asc',
    q: search.q ?? '',
    filters,
  });
  const { data, error, isFetching, isPlaceholderData, refetch } = useQuery({
    ...dataRowsQuery(table.name, request),
    placeholderData: keepPreviousData,
  });
  const total = data?.total ?? 0;
  if (data && !isPlaceholderData && answered !== data.total) setAnswered(data.total);
  const columns: GridColumn[] = table.columns.map((c) => ({ id: c.name, name: c.name, column: c }));
  const setFilters = (next: DataFilter[]) =>
    setSearch({ filter: next.length > 0 ? next.map(filterParam) : undefined, page: undefined });
  const hidden = table.columns.filter((c) => visibility[c.name] === false).length;
  const pages = pageCount(total, size);

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <RowSearch
          value={search.q ?? ''}
          onChange={(q) => setSearch({ q: q.trim() || undefined, page: undefined })}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="bg-card">
              <Columns3 aria-hidden="true" />
              Columns
              {hidden > 0 && <span className="text-muted-foreground">{hidden} hidden</span>}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-96 w-56 overflow-y-auto">
            <DropdownMenuLabel>Show columns</DropdownMenuLabel>
            {table.columns.map((c) => (
              <DropdownMenuCheckboxItem
                key={c.name}
                checked={visibility[c.name] !== false}
                onCheckedChange={(checked) => setVisibility({ ...visibility, [c.name]: checked })}
                onSelect={(event) => event.preventDefault()}
              >
                {c.name}
              </DropdownMenuCheckboxItem>
            ))}
            {hidden > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setVisibility({})}>
                  Show them all
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="ghost"
          size="sm"
          disabled={isFetching}
          onClick={() => {
            void queryClient.invalidateQueries({ queryKey: ['data-rows', table.name] });
            void queryClient.invalidateQueries({ queryKey: dataTablesQuery.queryKey });
          }}
        >
          <RefreshCw aria-hidden="true" className={cn(isFetching && 'animate-spin')} />
          Reload
        </Button>
        <FilterChips
          filters={filters}
          onRemove={(i) => setFilters(filters.filter((_, j) => j !== i))}
        />
      </div>

      {error ? (
        <InlineError
          error={error}
          title={ERRORS.reads.dataRows}
          onTryAgain={() => void refetch()}
          retrying={isFetching}
        />
      ) : !data ? (
        <div role="status" aria-label="Loading the rows" className="grid gap-1">
          <Skeleton className="h-10 w-full rounded-xl" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-8 w-full rounded-lg" />
          ))}
        </div>
      ) : (
        <>
          <DataGrid
            columns={columns}
            rows={data.rows}
            caption={`Rows of ${table.name}; the column headers sort it`}
            sort={sort}
            onSortChange={(next) =>
              setSearch({
                sort: next?.id,
                dir: next ? (next.desc ? 'desc' : 'asc') : undefined,
                page: undefined,
              })
            }
            visibility={visibility}
            onVisibilityChange={setVisibility}
            onOpenRow={rowKeyOf(table, data.rows[0] ?? {}) !== null ? onOpenRow : undefined}
            headerExtra={(column) =>
              column.column.masked ? null : (
                <ColumnFilter
                  column={column.name}
                  current={filters.find((f) => f.column === column.name) ?? null}
                  onApply={(next) => {
                    const rest = filters.filter((f) => f.column !== column.name);
                    setFilters(next ? [...rest, next] : rest);
                  }}
                />
              )
            }
          />
          {data.rows.length === 0 && (
            <p className="text-muted-foreground text-sm">
              {filters.length > 0 || search.q
                ? 'No row matches the search and the filters.'
                : 'This table has no rows.'}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <p className="text-muted-foreground tabular-nums">
              {pageRange(page * size, Math.min(size, Math.max(0, total - page * size)), total)}
            </p>
            <div className="flex items-center gap-2">
              <Select
                value={String(size)}
                onValueChange={(value) => {
                  const next = PAGE_SIZES.find((s) => String(s) === value);
                  if (next)
                    setSearch({ size: next === DEFAULT_SIZE ? undefined : next, page: undefined });
                }}
              >
                <SelectTrigger size="sm" aria-label="Rows per page" className="bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAGE_SIZES.map((s) => (
                    <SelectItem key={s} value={String(s)}>
                      {s} rows
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Pager
                page={page}
                pages={pages}
                onPage={(to) => setSearch({ page: to || undefined })}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** The Data page: on a paired device a line, since the whole store is read only on the Mac. */
export function DataPage() {
  useDocumentTitle('Data');
  if (!isPairedDevice()) return <DataTables />;
  return (
    <PageFrame crumb="Data" underBoard={false}>
      <PageTitle>Data</PageTitle>
      <p className="mt-1">
        <OnMac>{null}</OnMac>
      </p>
    </PageFrame>
  );
}

/**
 * The database as it is, read-only: every table with its rows, one row with
 * the rows it points at and those pointing at it, and a SQL tab for one
 * SELECT at a time. Nothing here can change the database.
 */
function DataTables() {
  const id = useId();
  const search = useSearch({ from: '/data' });
  const navigate = useNavigate({ from: '/data' });
  const { data, error, refetch, isFetching } = useQuery(dataTablesQuery);
  const [trail, setTrail] = useState<RowTarget[]>([]);

  const setSearch: SetSearch = (patch) =>
    void navigate({
      search: (prev) => ({ ...prev, ...patch }),
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });

  const tables = data?.tables ?? [];
  const byName = new Map(tables.map((t) => [t.name, t]));
  const tableName =
    search.table && byName.has(search.table)
      ? search.table
      : byName.has(DEFAULT_TABLE)
        ? DEFAULT_TABLE
        : (tables[0]?.name ?? '');
  const table = byName.get(tableName);
  const tab: DataTab = search.tab ?? 'browse';
  const pick = (name: string) =>
    void navigate({
      search: { table: name },
      replace: false,
      resetScroll: false,
      viewTransition: false,
    });

  return (
    <PageFrame crumb="Data" underBoard={false}>
      <PageTitle>Data</PageTitle>
      <p className="mt-1 text-muted-foreground">
        The database, read-only: nothing on this page can change it.
        {data && (
          <>
            {' '}
            {tables.length} tables, {bytes(data.bytes)} on disk.
          </>
        )}
      </p>

      {error ? (
        <InlineError
          error={error}
          title={ERRORS.reads.dataTables}
          onTryAgain={() => void refetch()}
          retrying={isFetching}
          className="mt-6"
        />
      ) : !data ? (
        <div role="status" aria-label="Loading the tables" className="mt-6 grid gap-3">
          <Skeleton className="h-9 w-48 rounded-full" />
          <Skeleton className="h-96 w-full rounded-2xl" />
        </div>
      ) : (
        <Tabs
          value={tab}
          onValueChange={(next) => setSearch({ tab: next === 'sql' ? 'sql' : undefined })}
          className="mt-5"
        >
          <TabsList className="bg-fill">
            <TabsTrigger value="browse" className="px-4">
              Tables
            </TabsTrigger>
            <TabsTrigger value="sql" className="px-4">
              SQL
            </TabsTrigger>
          </TabsList>
          <TabsContent value="browse" className="mt-4">
            <div className="grid items-start gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
              <TableList tables={tables} current={tableName} onPick={pick} />
              <div className="grid min-w-0 gap-3">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
                  <h2 id={`${id}-table`} className="font-semibold text-[1.0625rem] max-lg:hidden">
                    {tableName}
                  </h2>
                  <Select value={tableName} onValueChange={pick}>
                    <SelectTrigger aria-label="Table" className="bg-card lg:hidden">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {tables.map((t) => (
                        <SelectItem key={t.name} value={t.name}>
                          {t.name} ({t.rows.toLocaleString('en-US')})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {table && (
                    <p className="text-muted-foreground text-sm">
                      {table.rows.toLocaleString('en-US')} rows, {table.columns.length} columns
                      {table.primaryKey.length > 0 && `, keyed by ${table.primaryKey.join(', ')}`}
                    </p>
                  )}
                </div>
                {table ? (
                  <TableBrowser
                    key={table.name}
                    table={table}
                    search={search}
                    setSearch={setSearch}
                    onOpenRow={(row) => {
                      const key = rowKeyOf(table, row);
                      if (key) setTrail([{ table: table.name, key }]);
                    }}
                  />
                ) : (
                  <p className="text-muted-foreground">The database has no tables.</p>
                )}
              </div>
            </div>
          </TabsContent>
          <TabsContent value="sql" className="mt-4">
            <SqlPanel />
          </TabsContent>
        </Tabs>
      )}
      <RowSheet trail={trail} tables={byName} onTrailChange={setTrail} />
    </PageFrame>
  );
}
