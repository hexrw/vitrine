import type { DataColumn, DataRelated, DataRow, DataTable, DataValue } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, ExternalLink, ListFilter } from 'lucide-react';
import type { ReactNode } from 'react';
import { dataRowQuery } from '@/api/page-queries';
import { CopyButton } from '@/components/copy-button';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { useNow } from '@/hooks/use-now';
import {
  type AppLink,
  appLinkOf,
  cellCopyText,
  cellFull,
  cellView,
  filterParam,
  relatedTitle,
  rowJson,
  rowKeyOf,
  rowLabel,
} from '@/lib/data';
import { ago } from '@/lib/format';

export interface RowTarget {
  table: string;
  key: Record<string, string>;
}

const APP_LINK_LABEL: Record<AppLink['kind'], string> = {
  session: 'Open the session',
  project: 'Open the project',
  workItem: 'Open the ticket',
  external: 'Open the pull request',
};

/** The app's own page for the row, as a button. */
function AppLinkButton({ link }: { link: AppLink }) {
  const label = APP_LINK_LABEL[link.kind];
  const icon = <ExternalLink aria-hidden="true" />;
  const button = (child: ReactNode) => (
    <Button asChild size="sm" variant="outline">
      {child}
    </Button>
  );
  switch (link.kind) {
    case 'session':
      return button(
        <Link to="/s/$id" params={{ id: link.id }} hash={link.hash} className="no-underline">
          {icon}
          {link.hash ? 'Open on its session' : label}
        </Link>,
      );
    case 'project':
      return button(
        <Link to="/p/$id" params={{ id: link.id }} className="no-underline">
          {icon}
          {label}
        </Link>,
      );
    case 'workItem':
      return button(
        <Link to="/w/$id" params={{ id: link.id }} className="no-underline">
          {icon}
          {label}
        </Link>,
      );
    case 'external':
      return button(
        <a href={link.url} target="_blank" rel="noopener noreferrer" className="no-underline">
          {icon}
          {label}
        </a>,
      );
  }
}

/** A value in full: JSON indented, long text wrapped, a time with how long ago. */
function FullValue({ column, value, now }: { column: DataColumn; value: DataValue; now: number }) {
  const view = cellView(column, value);
  if (view.kind === 'json') {
    return (
      <pre className="max-h-72 overflow-auto rounded-lg bg-muted px-3 py-2 font-mono text-[0.75rem] leading-5">
        {cellFull(value)}
      </pre>
    );
  }
  if (view.kind === 'time') {
    return (
      <span>
        <time dateTime={new Date(view.ms).toISOString()}>{view.text}</time>{' '}
        <span className="text-muted-foreground">({ago(view.ms, now)})</span>
      </span>
    );
  }
  if (view.kind === 'null' || view.kind === 'blob' || view.kind === 'masked') {
    return <span className="text-muted-foreground">{view.text}</span>;
  }
  if (view.kind === 'number') {
    return (
      <span className="tabular-nums">
        {view.text}
        {view.hint && <span className="text-muted-foreground"> ({view.hint})</span>}
      </span>
    );
  }
  return <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{cellFull(value)}</span>;
}

/** Rows a foreign key points at, or that point here: each opens in the sheet. */
function Related({
  related,
  tables,
  onFollow,
  filterHref,
}: {
  related: DataRelated;
  tables: ReadonlyMap<string, DataTable>;
  onFollow: (target: RowTarget) => void;
  filterHref: { table: string; filter: string[] } | null;
}) {
  const table = tables.get(related.table);
  return (
    <div className="grid gap-1">
      {related.rows.length === 0 ? (
        <p className="text-muted-foreground">None.</p>
      ) : (
        <ul className="grid">
          {related.rows.map((row, i) => {
            const key = table ? rowKeyOf(table, row) : null;
            const label = rowLabel(table, row);
            return (
              <li key={key ? Object.values(key).join('|') : i}>
                {key ? (
                  <button
                    type="button"
                    onClick={() => onFollow({ table: related.table, key })}
                    className="w-full min-w-0 truncate rounded-md px-2 py-1 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    {label}
                  </button>
                ) : (
                  <span className="block truncate px-2 py-1">{label}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {related.total > related.rows.length && filterHref && (
        <Link
          to="/data"
          search={{ table: filterHref.table, filter: filterHref.filter }}
          className="inline-flex items-center gap-1 px-2 text-sm"
        >
          <ListFilter aria-hidden="true" className="size-3.5" />
          All {related.total.toLocaleString('en-US')} in the {related.table} table
        </Link>
      )}
    </div>
  );
}

/** For "all N in the table": the incoming key's columns equal to this row's referenced values. */
function filterFor(related: DataRelated, row: DataRow, table: DataTable): string[] | null {
  if (related.direction !== 'incoming') return null;
  const reference = table.referencedBy.find(
    (r) => r.table === related.table && r.columns.join() === related.columns.join(),
  );
  if (!reference) return null;
  const filters: string[] = [];
  for (const [i, column] of reference.columns.entries()) {
    const target = reference.references[i];
    const value = target ? row[target] : undefined;
    if (value === undefined || value === null || typeof value === 'object') return null;
    filters.push(filterParam({ column, op: 'eq', value: String(value) }));
  }
  return filters;
}

function SheetBody({
  target,
  tables,
  onFollow,
}: {
  target: RowTarget;
  tables: ReadonlyMap<string, DataTable>;
  onFollow: (target: RowTarget) => void;
}) {
  const now = useNow();
  const { data, error } = useQuery(dataRowQuery(target.table, target.key));
  const table = tables.get(target.table);
  if (error) {
    return (
      <p className="px-5 text-muted-foreground">
        {error.message === 'no such row'
          ? 'This row is gone.'
          : `The server said: ${error.message}`}
      </p>
    );
  }
  if (!data || !table) {
    return (
      <div role="status" aria-label="Loading the row" className="grid gap-3 px-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-9 w-full rounded-lg" />
        ))}
      </div>
    );
  }
  const link = appLinkOf(target.table, data.row);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
      <div className="grid gap-5">
        <div className="flex flex-wrap gap-2">
          {link && <AppLinkButton link={link} />}
          <CopyButton
            text={rowJson(data.row)}
            what="the row as JSON"
            label="Copy the row as JSON"
            showLabel="Copy as JSON"
            className="h-8 w-auto gap-1.5 rounded-full px-3 text-foreground"
          />
        </div>
        <dl className="grid gap-px overflow-hidden rounded-xl bg-border">
          {data.columns.map((column) => {
            const value = data.row[column.name] ?? null;
            return (
              <div key={column.name} className="group/field grid gap-0.5 bg-card px-3 py-2">
                <dt className="flex items-center gap-1.5 text-muted-foreground text-xs">
                  <span className="font-medium text-foreground">{column.name}</span>
                  {column.type && <span>{column.type.toLowerCase()}</span>}
                  {column.primaryKey > 0 && <span>key</span>}
                  {value !== null && (
                    <CopyButton
                      text={cellCopyText(value)}
                      what={column.name}
                      className="-my-1 ml-auto size-6"
                    />
                  )}
                </dt>
                <dd className="min-w-0 text-sm">
                  <FullValue column={column} value={value} now={now} />
                </dd>
              </div>
            );
          })}
        </dl>
        {data.related.length > 0 && (
          <section aria-labelledby="row-related" className="grid gap-1">
            <h3 id="row-related" className="font-semibold text-[0.9375rem]">
              Related rows
            </h3>
            <Accordion type="multiple" className="rounded-xl border border-border px-3">
              {data.related.map((related) => {
                const id = `${related.direction}:${related.table}:${related.columns.join(',')}`;
                const filter = filterFor(related, data.row, table);
                return (
                  <AccordionItem key={id} value={id}>
                    <AccordionTrigger className="py-2.5 hover:no-underline">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate">{relatedTitle(related)}</span>
                        <span className="font-normal text-muted-foreground tabular-nums">
                          {related.total.toLocaleString('en-US')}
                        </span>
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="pb-3">
                      <Related
                        related={related}
                        tables={tables}
                        onFollow={onFollow}
                        filterHref={filter ? { table: related.table, filter } : null}
                      />
                    </AccordionContent>
                  </AccordionItem>
                );
              })}
            </Accordion>
          </section>
        )}
      </div>
    </div>
  );
}

/**
 * One row in full, beside the grid: every column readably, a copy button on
 * each, the app's own page for it, and the rows its keys point at and those
 * pointing at it (collapsed; each opens here, and Back returns).
 */
export function RowSheet({
  trail,
  tables,
  onTrailChange,
}: {
  /** The rows opened in turn; the last shows. Empty: closed. */
  trail: RowTarget[];
  tables: ReadonlyMap<string, DataTable>;
  onTrailChange: (trail: RowTarget[]) => void;
}) {
  const target = trail.at(-1);
  const keyText = target
    ? Object.entries(target.key)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')
    : '';
  return (
    <Sheet open={target !== undefined} onOpenChange={(open) => !open && onTrailChange([])}>
      <SheetContent side="right" className="w-full gap-3 sm:max-w-xl">
        <SheetHeader className="gap-1 px-5 pt-5 pb-0">
          <div className="flex items-center gap-2 pr-8">
            {trail.length > 1 && (
              <Button
                variant="ghost"
                size="icon"
                className="-ml-2 size-8"
                aria-label="Back to the row before"
                onClick={() => onTrailChange(trail.slice(0, -1))}
              >
                <ArrowLeft aria-hidden="true" />
              </Button>
            )}
            <SheetTitle className="min-w-0 truncate text-[1.0625rem]">
              {target?.table ?? 'Row'}
            </SheetTitle>
          </div>
          <SheetDescription className="truncate">{keyText}. Read-only.</SheetDescription>
        </SheetHeader>
        {target && (
          <SheetBody
            key={`${target.table}:${keyText}`}
            target={target}
            tables={tables}
            onFollow={(next) => onTrailChange([...trail, next])}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
