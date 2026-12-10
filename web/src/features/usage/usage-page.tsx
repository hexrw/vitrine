import type { UsageGroupBy, UsageRow } from '@shared/types';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, ChartColumn, Info } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import { usageRollupQuery } from '@/api/queries';
import { EmptyState } from '@/components/empty-state';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Pager } from '@/components/pager';
import { Skeleton } from '@/components/ui/skeleton';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { loadUsageChart } from '@/lazy';
import { addDays, isoDay, shortDay } from '@/lib/days';
import { clampPage, pageCount, pageRange } from '@/lib/paging';
import { duration } from '@/lib/timeline';
import {
  cacheShare,
  DEFAULT_USAGE_DAYS,
  inputTokens,
  modelName,
  percent,
  type SortDir,
  sortUsageRows,
  tokens,
  type UsageSearch,
  type UsageSort,
  usageGroup,
  usageRange,
} from '@/lib/usage';
import { cn } from '@/lib/utils';
import { Chips } from '../session/insights/parts';

const UsageChart = lazy(loadUsageChart);

type Measure = 'output' | 'work' | 'agent' | 'turns';

const MEASURES: Record<
  Measure,
  {
    label: string;
    /** The chart's heading, when the chip's label is too short for it. */
    title?: string;
    of: (r: UsageRow) => number;
    format: (n: number) => string;
    tick: (n: number) => string;
  }
> = {
  output: {
    label: 'Tokens out',
    of: (r) => r.total.output,
    format: (n) => `${tokens(n)} tokens`,
    // The axis in round steps: "1.5 M", not "1.50 M".
    tick: (n) =>
      n === 0
        ? '0'
        : tokens(n)
            .replace(/(\.\d*?)0+ /, '$1 ')
            .replace('. ', ' '),
  },
  work: {
    label: 'Working time',
    of: (r) => r.workMs,
    format: (n) => duration(n),
    tick: (n) => (n === 0 ? '0' : `${Math.round(n / 3_600_000)} h`),
  },
  agent: {
    label: 'Including subagents',
    title: 'Working time including subagents',
    of: (r) => r.agentMs ?? r.workMs,
    format: (n) => duration(n),
    tick: (n) => (n === 0 ? '0' : `${Math.round(n / 3_600_000)} h`),
  },
  turns: {
    label: 'Turns',
    of: (r) => r.turns,
    format: (n) => `${n} ${n === 1 ? 'turn' : 'turns'}`,
    tick: (n) => String(n),
  },
};

const longDay = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

const BY_LABEL: Record<UsageGroupBy, string> = {
  day: 'By day',
  project: 'By project',
  workItem: 'By ticket',
};

/**
 * Until the server counts a session's time once across its tickets, the By ticket view says
 * how its rows add up. Set to null when the server does.
 */
export const TICKET_OVERLAP_NOTE: string | null =
  'A session’s time counts toward each ticket it is linked to, so these rows add up to more than the total.';

/** Rows of the table per page. */
const PAGE_SIZE = 50;

/** What the first column holds. */
const NAME_LABEL: Record<UsageGroupBy, string> = {
  day: 'Day',
  project: 'Project',
  workItem: 'Ticket',
};

const COLUMNS: { sort: UsageSort; label: string; numeric: boolean }[] = [
  { sort: 'name', label: 'Name', numeric: false },
  { sort: 'sessions', label: 'Sessions', numeric: true },
  { sort: 'work', label: 'Working time', numeric: true },
  { sort: 'agent', label: 'Including subagents', numeric: true },
  { sort: 'turns', label: 'Turns', numeric: true },
  { sort: 'prompts', label: 'Prompts', numeric: true },
  { sort: 'output', label: 'Tokens out', numeric: true },
  { sort: 'input', label: 'Tokens in', numeric: true },
  { sort: 'cache', label: 'From cache', numeric: true },
];

const ROW_LINK = 'text-foreground no-underline hover:underline';

function rowName(row: UsageRow, by: UsageGroupBy): ReactNode {
  if (by === 'day') {
    return (
      <Link to="/days" search={{ day: row.key }} className={ROW_LINK}>
        {shortDay(row.key)}
      </Link>
    );
  }
  if (by === 'project') {
    return row.key === 'none' ? (
      <span className="text-muted-foreground">No project</span>
    ) : (
      <Link
        to="/p/$id"
        params={{ id: row.key }}
        className="text-foreground no-underline hover:underline"
      >
        {row.label ?? row.key}
      </Link>
    );
  }
  return row.key === 'none' ? (
    <span className="text-muted-foreground">No ticket</span>
  ) : (
    <Link
      to="/w/$id"
      params={{ id: row.key }}
      className="text-foreground no-underline hover:underline"
    >
      {row.label ?? row.key}
    </Link>
  );
}

/** Projects or tickets ranked by the chosen measure: one thin bar each, in the accent. */
function Ranking({ rows, by, measure }: { rows: UsageRow[]; by: UsageGroupBy; measure: Measure }) {
  const m = MEASURES[measure];
  const ranked = [...rows].sort((a, b) => m.of(b) - m.of(a)).slice(0, 10);
  const max = Math.max(...ranked.map(m.of), 1);
  return (
    <ol className="grid gap-3">
      {ranked.map((row) => (
        <li key={row.key} className="grid gap-1">
          <div className="flex items-baseline justify-between gap-4 text-sm">
            <span className="min-w-0 truncate">{rowName(row, by)}</span>
            <span className="shrink-0 tabular-nums">{m.format(m.of(row))}</span>
          </div>
          <span className="block h-2 rounded-full bg-fill">
            <span
              className="block h-full rounded-full bg-primary"
              style={{ width: `${Math.max(0.5, (m.of(row) / max) * 100)}%` }}
            />
          </span>
        </li>
      ))}
    </ol>
  );
}

function SortHeader({
  column,
  label,
  sort,
  dir,
  onSort,
}: {
  column: (typeof COLUMNS)[number];
  label: string;
  sort: UsageSort;
  dir: SortDir;
  onSort: (sort: UsageSort) => void;
}) {
  const active = sort === column.sort;
  return (
    <th
      scope="col"
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn(
        'px-3 pt-3 pb-2 font-normal first:pl-4 last:pr-4',
        column.numeric ? 'text-right' : 'text-left',
      )}
    >
      <button
        type="button"
        onClick={() => onSort(column.sort)}
        className={cn(
          'inline-flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50',
          active && 'text-foreground',
        )}
      >
        {label}
        {active &&
          (dir === 'asc' ? (
            <ArrowUp aria-hidden="true" className="size-3" />
          ) : (
            <ArrowDown aria-hidden="true" className="size-3" />
          ))}
      </button>
    </th>
  );
}

const NUM = 'px-3 py-2.5 text-right tabular-nums whitespace-nowrap last:pr-4';

function Cells({ row }: { row: UsageRow }) {
  return (
    <>
      <td className={NUM}>{row.sessions}</td>
      <td className={NUM}>{duration(row.workMs)}</td>
      <td className={cn(NUM, 'text-muted-foreground')}>{duration(row.agentMs ?? row.workMs)}</td>
      <td className={NUM}>{row.turns.toLocaleString('en-US')}</td>
      <td className={NUM}>{row.prompts.toLocaleString('en-US')}</td>
      <td className={NUM} title={row.total.output.toLocaleString('en-US')}>
        {tokens(row.total.output)}
      </td>
      <td className={NUM} title={inputTokens(row.total).toLocaleString('en-US')}>
        {tokens(inputTokens(row.total))}
      </td>
      <td className={cn(NUM, 'text-muted-foreground')}>{percent(cacheShare(row.total))}</td>
    </>
  );
}

/**
 * Where the work went: working time, turns and tokens per day, per project or
 * per ticket over the last 7, 14 or 30 days, as a chart and a sortable table.
 * Claude Code keeps no prices Vitrine trusts, so nothing here is money.
 */
export function UsagePage() {
  useDocumentTitle('Usage');
  const search = useSearch({ from: '/usage' });
  const navigate = useNavigate({ from: '/usage' });
  const now = useNow();
  const today = isoDay(now);
  const by = usageGroup(search.by);
  const days = search.days ?? DEFAULT_USAGE_DAYS;
  const range = usageRange(days, today);
  const [measure, setMeasure] = useState<Measure>('output');
  const { data, error } = useQuery({
    ...usageRollupQuery(by, range.from, range.to),
    placeholderData: keepPreviousData,
  });
  const sort: UsageSort = search.sort ?? (by === 'day' ? 'name' : 'output');
  const dir: SortDir = search.dir ?? 'desc';

  const set = (patch: UsageSearch) =>
    void navigate({
      search: (prev) => ({ ...prev, ...patch }),
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });
  const onSort = (next: UsageSort) =>
    set({
      sort: next,
      dir: next === sort ? (dir === 'asc' ? 'desc' : 'asc') : next === 'name' ? 'asc' : 'desc',
      page: undefined,
    });

  const rows = data?.rows ?? [];
  // Every day of the range, the quiet ones at zero, so gaps read as gaps.
  const byDay = new Map(rows.map((r) => [r.key, r]));
  const bars = Array.from({ length: days }, (_, i) => {
    const day = addDays(range.from, i);
    const row = byDay.get(day);
    return { day: longDay(day), label: shortDay(day), value: row ? MEASURES[measure].of(row) : 0 };
  });
  const total = data?.total;

  // The table a page at a time; a page past the end (an old link) is the last one.
  const sorted = sortUsageRows(rows, sort, dir);
  const asked = search.page ?? 0;
  const page = data ? clampPage(asked, sorted.length, PAGE_SIZE) : asked;
  const pages = pageCount(sorted.length, PAGE_SIZE);
  const shown = sorted.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  useEffect(() => {
    if (page !== asked) set({ page: page || undefined });
  });

  return (
    <PageFrame crumb="Usage" underBoard={false}>
      <PageTitle>Usage</PageTitle>
      <p className="mt-1 text-muted-foreground">
        Working time, turns and tokens, from what Claude Code records. No prices: they are not kept
        reliably.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
        <Chips
          label="Group"
          value={by}
          options={(['day', 'project', 'workItem'] as const).map((b) => ({
            value: b,
            label: BY_LABEL[b],
          }))}
          onChange={(next) =>
            set({
              by: next === 'day' ? undefined : next,
              sort: undefined,
              dir: undefined,
              page: undefined,
            })
          }
        />
        <Chips
          label="Range"
          value={String(days)}
          options={[7, 14, 30].map((d) => ({ value: String(d), label: `${d} days` }))}
          onChange={(next) =>
            set({ days: next === '7' ? 7 : next === '14' ? 14 : undefined, page: undefined })
          }
        />
      </div>

      {!data ? (
        error ? (
          <EmptyState icon={ChartColumn} title="The usage could not be loaded">
            <p>The server said: {error.message}</p>
          </EmptyState>
        ) : (
          <div role="status" aria-label="Loading the usage" className="mt-6 grid gap-4">
            <Skeleton className="h-16 w-full max-w-3xl rounded-2xl" />
            <Skeleton className="h-64 w-full rounded-2xl" />
          </div>
        )
      ) : (
        <>
          {total && (
            <dl className="mt-6 grid max-w-5xl grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-5">
              {[
                { label: 'working time', value: duration(total.workMs) },
                {
                  label: 'including subagents',
                  value: duration(total.agentMs ?? total.workMs),
                },
                {
                  label: total.turns === 1 ? 'turn' : 'turns',
                  value: total.turns.toLocaleString('en-US'),
                },
                { label: 'tokens out', value: tokens(total.total.output) },
                { label: 'of input from the cache', value: percent(cacheShare(total.total)) },
              ].map((f) => (
                <div key={f.label} className="flex flex-col-reverse">
                  <dt className="text-muted-foreground text-xs">{f.label}</dt>
                  <dd className="font-semibold text-[1.375rem] tabular-nums leading-7">
                    {f.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {total && total.models.length > 0 && (
            <p className="mt-2 text-muted-foreground text-sm">
              {total.sessions} {total.sessions === 1 ? 'session' : 'sessions'} active,{' '}
              {total.models
                .slice(0, 3)
                .map(
                  (m) =>
                    `${modelName(m.model)} ${percent(total.total.output > 0 ? m.output / total.total.output : 0)} of tokens out`,
                )
                .join(', ')}
              .
            </p>
          )}

          {by === 'workItem' && TICKET_OVERLAP_NOTE && (
            <p className="mt-4 flex max-w-3xl items-start gap-2 rounded-xl bg-fill px-3.5 py-2.5 text-sm">
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              {TICKET_OVERLAP_NOTE}
            </p>
          )}

          <section
            aria-labelledby="usage-chart"
            className="mt-6 rounded-2xl border border-black/[0.06] bg-card px-4 pt-4 pb-3 sm:px-5 dark:border-white/[0.08]"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 id="usage-chart" className="font-semibold text-[0.9375rem] tracking-[-0.01em]">
                {MEASURES[measure].title ?? MEASURES[measure].label}{' '}
                {by === 'day' ? 'per day' : by === 'project' ? 'by project' : 'by ticket'}
              </h2>
              <Chips
                label="Measure"
                value={measure}
                options={(Object.keys(MEASURES) as Measure[]).map((m) => ({
                  value: m,
                  label: MEASURES[m].label,
                }))}
                onChange={setMeasure}
              />
            </div>
            {rows.length === 0 ? (
              <p className="py-8 text-center text-muted-foreground">
                Nothing counted in these days.
              </p>
            ) : by === 'day' ? (
              <Suspense fallback={<Skeleton className="h-56 w-full rounded-xl" />}>
                <UsageChart
                  bars={bars}
                  name={MEASURES[measure].label}
                  format={MEASURES[measure].format}
                  tick={MEASURES[measure].tick}
                />
              </Suspense>
            ) : (
              <Ranking rows={rows} by={by} measure={measure} />
            )}
          </section>

          {rows.length > 0 && (
            <div className="mt-6 overflow-x-auto rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]">
              <table className="w-full min-w-[52rem] text-sm">
                <caption className="sr-only">
                  Usage {BY_LABEL[by].toLowerCase()}; the column headers sort it
                </caption>
                <thead>
                  <tr className="text-muted-foreground text-xs">
                    {COLUMNS.map((column) => (
                      <SortHeader
                        key={column.sort}
                        column={column}
                        label={column.sort === 'name' ? NAME_LABEL[by] : column.label}
                        sort={sort}
                        dir={dir}
                        onSort={onSort}
                      />
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => (
                    <tr key={row.key} className="border-t">
                      <th
                        scope="row"
                        className="max-w-0 truncate px-4 py-2.5 text-left font-medium"
                      >
                        {rowName(row, by)}
                      </th>
                      <Cells row={row} />
                    </tr>
                  ))}
                </tbody>
                {total && (
                  <tfoot>
                    <tr className="border-t-2 font-semibold">
                      <th scope="row" className="px-4 py-2.5 text-left">
                        All
                      </th>
                      <Cells row={total} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
          {rows.length > PAGE_SIZE && (
            <nav
              aria-label="Pages of the table"
              className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm"
            >
              <p className="text-muted-foreground tabular-nums">
                {pageRange(page * PAGE_SIZE, shown.length, sorted.length)}
              </p>
              <Pager page={page} pages={pages} onPage={(to) => set({ page: to || undefined })} />
            </nav>
          )}
        </>
      )}
    </PageFrame>
  );
}
