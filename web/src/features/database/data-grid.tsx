// The Data page's grid: shadcn's data-table pattern (the stock table on @tanstack/react-table),
// for a table's rows (sorted, filtered and paged by the server) and for a query's result
// (sorted here).
import type { DataColumn, DataRow, DataValue } from '@shared/types';
import {
  type ColumnDef,
  type ColumnVisibilityState,
  columnVisibilityFeature,
  createColumnHelper,
  createSortedRowModel,
  functionalUpdate,
  rowSortingFeature,
  type SortingState,
  tableFeatures,
  type Updater,
  useTable,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, PanelRightOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { CopyButton } from '@/components/copy-button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cellCopyText, cellView, compareValues, rowJson } from '@/lib/data';
import { cn } from '@/lib/utils';

export interface GridColumn {
  /** The row key the value is under: the column's name, or c0, c1… for a query's columns. */
  id: string;
  /** What the header says. */
  name: string;
  column: DataColumn;
}

export interface GridSort {
  id: string;
  desc: boolean;
}

const features = tableFeatures({
  columnVisibilityFeature,
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});

const helper = createColumnHelper<typeof features, DataRow>();

const cellOf = (row: DataRow, id: string): DataValue => row[id] ?? null;

/** The table's column definitions; values are unknown to it, as its options declare them. */
function gridColumns(
  columns: readonly GridColumn[],
): ColumnDef<typeof features, DataRow, unknown>[] {
  return columns.map((c) =>
    helper.accessor((row: DataRow): unknown => cellOf(row, c.id), {
      id: c.id,
      header: c.name,
      sortFn: (a, b, id) => compareValues(cellOf(a.original, id), cellOf(b.original, id)),
    }),
  );
}

/** One value, read the way its kind reads best: dates as dates, JSON as code, NULL as NULL. */
export function CellValue({ column, value }: { column: DataColumn; value: DataValue }) {
  const view = cellView(column, value);
  switch (view.kind) {
    case 'null':
    case 'blob':
    case 'masked':
      return <span className="text-muted-foreground">{view.text}</span>;
    case 'time':
      return (
        <time dateTime={new Date(view.ms).toISOString()} title={`${view.ms}`}>
          {view.text}
        </time>
      );
    case 'number':
      return <span title={view.hint}>{view.text}</span>;
    case 'json':
      return <span className="font-mono text-[0.75rem] text-muted-foreground">{view.text}</span>;
    default:
      return <span>{view.text}</span>;
  }
}

const isNumeric = (column: DataColumn) => /int|real|num|float|double/i.test(column.type);

function SortGlyph({ sorted }: { sorted: false | 'asc' | 'desc' }) {
  if (sorted === 'asc') return <ArrowUp aria-hidden="true" className="size-3" />;
  if (sorted === 'desc') return <ArrowDown aria-hidden="true" className="size-3" />;
  return (
    <ArrowUpDown
      aria-hidden="true"
      className="size-3 opacity-0 transition-opacity group-hover/head:opacity-60 group-focus-visible/head:opacity-60"
    />
  );
}

/**
 * The rows of a table or a query. Click a row (or its button) for the whole
 * row; hover a cell to copy it. Column headers sort; `headerExtra` adds a
 * control per column (the per-column filter of a table).
 */
export function DataGrid({
  columns,
  rows,
  caption,
  sort,
  onSortChange,
  visibility,
  onVisibilityChange,
  onOpenRow,
  headerExtra,
}: {
  columns: readonly GridColumn[];
  rows: DataRow[];
  caption: string;
  /** Sorted by the server: the current sort and how to ask for another. Absent: sorted here. */
  sort?: GridSort | null;
  onSortChange?: (sort: GridSort | null) => void;
  visibility: ColumnVisibilityState;
  onVisibilityChange: (next: ColumnVisibilityState) => void;
  onOpenRow?: (row: DataRow) => void;
  headerExtra?: (column: GridColumn) => ReactNode;
}) {
  const [localSorting, setLocalSorting] = useState<SortingState>([]);
  const server = onSortChange !== undefined;
  const sorting: SortingState = server ? (sort ? [sort] : []) : localSorting;
  const byId = new Map(columns.map((c) => [c.id, c]));

  const table = useTable({
    features,
    columns: gridColumns(columns),
    data: rows,
    manualSorting: server,
    enableMultiSort: false,
    state: { sorting, columnVisibility: visibility },
    onSortingChange: (updater: Updater<SortingState>) => {
      const next = functionalUpdate(updater, sorting);
      if (onSortChange) onSortChange(next[0] ?? null);
      else setLocalSorting(next);
    },
    onColumnVisibilityChange: (updater: Updater<ColumnVisibilityState>) =>
      onVisibilityChange(functionalUpdate(updater, visibility)),
  });

  const headers = table.getHeaderGroups()[0]?.headers ?? [];

  return (
    <div className="card max-h-[calc(100dvh-15rem)] min-h-40 overflow-auto [&_[data-slot=table-container]]:overflow-visible">
      <Table className="text-[0.8125rem]">
        <caption className="sr-only">{caption}</caption>
        <TableHeader className="sticky top-0 z-10 bg-card shadow-[inset_0_-1px_0_var(--border)]">
          <TableRow className="hover:bg-transparent">
            {onOpenRow && (
              <TableHead className="w-9 px-2">
                <span className="sr-only">Open</span>
              </TableHead>
            )}
            {headers.map((header) => {
              const gc = byId.get(header.column.id);
              if (!gc) return null;
              const sorted = header.column.getIsSorted();
              const numeric = isNumeric(gc.column);
              return (
                <TableHead
                  key={header.id}
                  aria-sort={
                    sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'
                  }
                  className={cn('h-10 px-2 align-middle', numeric && 'text-right')}
                >
                  <span
                    className={cn(
                      'inline-flex items-center gap-0.5',
                      numeric && 'flex-row-reverse',
                    )}
                  >
                    <button
                      type="button"
                      // The server does not order rows by what it hides (src/core/data.ts).
                      disabled={gc.column.masked}
                      onClick={() => header.column.toggleSorting(undefined, false)}
                      title={gc.column.type ? `${gc.name}, ${gc.column.type}` : gc.name}
                      className={cn(
                        'group/head inline-flex items-center gap-1 rounded-md px-1 py-0.5 font-medium outline-none enabled:hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50',
                        sorted ? 'text-foreground' : 'text-muted-foreground',
                      )}
                    >
                      {gc.name}
                      {gc.column.primaryKey > 0 && (
                        <span className="font-normal text-xs text-muted-foreground">key</span>
                      )}
                      {!gc.column.masked && <SortGlyph sorted={sorted} />}
                    </button>
                    {headerExtra?.(gc)}
                  </span>
                </TableHead>
              );
            })}
            <TableHead className="w-9 px-1">
              <span className="sr-only">Copy row</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              onClick={onOpenRow ? () => onOpenRow(row.original) : undefined}
              className={cn('group/row', onOpenRow && 'cursor-pointer')}
            >
              {onOpenRow && (
                <TableCell className="px-2 py-1">
                  <button
                    type="button"
                    aria-label="Open the row"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenRow(row.original);
                    }}
                    className="grid size-6 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <PanelRightOpen aria-hidden="true" className="size-3.5" />
                  </button>
                </TableCell>
              )}
              {row.getVisibleCells().map((cell) => {
                const gc = byId.get(cell.column.id);
                if (!gc) return null;
                const value = cellOf(row.original, gc.id);
                return (
                  <TableCell
                    key={cell.id}
                    className={cn(
                      'group/cell relative max-w-[26rem] truncate px-3 py-1.5',
                      isNumeric(gc.column) && 'text-right tabular-nums',
                    )}
                  >
                    <CellValue column={gc.column} value={value} />
                    {value !== null && (
                      <span className="absolute inset-y-0 right-0 hidden items-center bg-[color-mix(in_oklab,var(--card),var(--muted)_50%)] pl-1 group-hover/cell:flex">
                        <CopyButton
                          text={cellCopyText(value)}
                          what="the cell"
                          tabIndex={-1}
                          className="size-6"
                        />
                      </span>
                    )}
                  </TableCell>
                );
              })}
              <TableCell className="px-1 py-1">
                <CopyButton
                  text={rowJson(row.original)}
                  what="the row as JSON"
                  label="Copy the row as JSON"
                  tabIndex={-1}
                  className="size-6 opacity-0 group-hover/row:opacity-100 pointer-coarse:opacity-100"
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
