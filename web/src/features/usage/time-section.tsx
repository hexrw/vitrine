// The Usage page's lower part: working time, turns, prompts and tokens per day, project or ticket
// as a sortable table (GET /api/usage, from the activity tables), for ranges of a month at most.
import type { UsageGroupBy, UsageRow } from '@shared/types';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { usageRollupQuery } from '@/api/queries';
import { GROUP_HEADING } from '@/components/page-group';
import { Pager } from '@/components/pager';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/features/errors/error-box';
import { shortDay } from '@/lib/days';
import { USAGE } from '@/lib/glossary-usage';
import { clampPage, pageCount, pageRange } from '@/lib/paging';
import { duration } from '@/lib/timeline';
import {
  cacheShare,
  inputTokens,
  percent,
  type SortDir,
  sortUsageRows,
  tokens,
  type UsageSearch,
  type UsageSort,
  usageGroup,
} from '@/lib/usage';
import { cn } from '@/lib/utils';
import { Chips } from '../session/insights/parts';
import { ShareBar } from './share-bar';

/** The longest range the table answers (the roll-up's limit). */
export const TIME_TABLE_DAYS = 31;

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

/** A row's link; on a phone it fills the row's height, 44 px. */
const ROW_LINK =
  'text-foreground no-underline hover:underline phone:-my-2.5 phone:inline-block phone:py-3';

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
      <Link to="/p/$id" params={{ id: row.key }} className={ROW_LINK}>
        {row.label ?? row.key}
      </Link>
    );
  }
  return row.key === 'none' ? (
    <span className="text-muted-foreground">No ticket</span>
  ) : (
    <Link to="/w/$id" params={{ id: row.key }} className={ROW_LINK}>
      {row.label ?? row.key}
    </Link>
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
      className={cn('h-8 px-3 font-normal', column.numeric ? 'text-right' : 'text-left')}
    >
      <button
        type="button"
        onClick={() => onSort(column.sort)}
        className={cn(
          'inline-flex items-center gap-1 rounded-sm outline-none hover:text-foreground phone:min-h-11 phone:min-w-11 focus-visible:ring-2 focus-visible:ring-ring',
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

const NUM = 'px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap';

/** `most`: the longest working time of the rows, which its small bar is measured by; none in the total. */
function Cells({ row, most }: { row: UsageRow; most?: number }) {
  return (
    <>
      <td className={NUM}>{row.sessions}</td>
      <td className={NUM}>
        <span className="flex items-center justify-end gap-3">
          {most !== undefined && (
            <ShareBar
              share={most > 0 ? row.workMs / most : 0}
              ink="var(--measure-work)"
              className="w-16"
            />
          )}
          <span className="min-w-14">{duration(row.workMs)}</span>
        </span>
      </td>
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

/** Working time, turns, prompts and tokens of a range, grouped, as a sortable table. */
export function TimeSection({
  from,
  to,
  days,
  failedAbove = false,
  unused = false,
}: {
  from: string;
  to: string;
  days: number;
  /** The page's own read failed and says so above: the same said here again is left out. */
  failedAbove?: boolean;
  /** Nothing was ever used, which the page says above: an empty table is left out. */
  unused?: boolean;
}) {
  const search = useSearch({ from: '/usage' });
  const navigate = useNavigate({ from: '/usage' });
  const by = usageGroup(search.by);
  const fits = days <= TIME_TABLE_DAYS;
  const { data, error, refetch, isFetching } = useQuery({
    ...usageRollupQuery(by, from, to),
    placeholderData: keepPreviousData,
    enabled: fits,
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
  const total = data?.total;
  // The table a page at a time; a page past the end (an old link) is the last one.
  const sorted = sortUsageRows(rows, sort, dir);
  const asked = search.page ?? 0;
  const page = data ? clampPage(asked, sorted.length, PAGE_SIZE) : asked;
  const pages = pageCount(sorted.length, PAGE_SIZE);
  const most = Math.max(0, ...rows.map((r) => r.workMs));
  const shown = sorted.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  useEffect(() => {
    if (page !== asked) set({ page: page || undefined });
  });

  if (unused && rows.length === 0) return null;
  return (
    <section aria-labelledby="usage-time" className="mt-8">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
        <h2 id="usage-time" className={GROUP_HEADING}>
          {USAGE.timeTitle}
        </h2>
        {fits && (
          <Chips
            label={USAGE.timeGroup}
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
        )}
      </div>
      {!fits ? (
        <p className="card mt-1 px-3 py-2.5 text-muted-foreground text-sm">
          {USAGE.timeTooLong(TIME_TABLE_DAYS)}
        </p>
      ) : !data ? (
        error ? (
          !failedAbove && (
            <InlineError
              error={error}
              title={USAGE.failed}
              onTryAgain={() => void refetch()}
              retrying={isFetching}
              className="mt-3 max-w-3xl"
            />
          )
        ) : (
          <Skeleton className="mt-3 h-40 w-full rounded-xl" />
        )
      ) : (
        <>
          {by === 'workItem' && TICKET_OVERLAP_NOTE && (
            <p className="mb-1 max-w-3xl px-3 text-muted-foreground text-xs">
              {TICKET_OVERLAP_NOTE}
            </p>
          )}
          {rows.length === 0 ? (
            <p className="card mt-1 px-3 py-2.5 text-muted-foreground text-sm">{USAGE.nothing}</p>
          ) : (
            <div className="card mt-1 overflow-x-auto">
              <table className="page-table w-full min-w-[52rem] text-sm">
                <caption className="sr-only">
                  {USAGE.timeCaption(BY_LABEL[by].toLowerCase())}
                </caption>
                <thead>
                  <tr className="border-b text-muted-foreground text-xs">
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
                    <tr key={row.key} className="h-(--row-h) hover:bg-fill">
                      <th scope="row" className="max-w-0 truncate pr-3 text-left font-normal">
                        {rowName(row, by)}
                      </th>
                      <Cells row={row} most={most} />
                    </tr>
                  ))}
                </tbody>
                {total && (
                  <tfoot>
                    <tr className="h-(--row-h) font-semibold">
                      <th scope="row" className="pr-3 text-left font-semibold">
                        {USAGE.timeAll}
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
              aria-label={USAGE.timePages}
              className="mt-3 flex flex-wrap items-center justify-between gap-3 px-3 text-sm"
            >
              <p className="text-muted-foreground tabular-nums">
                {pageRange(page * PAGE_SIZE, shown.length, sorted.length)}
              </p>
              <Pager page={page} pages={pages} onPage={(to) => set({ page: to || undefined })} />
            </nav>
          )}
        </>
      )}
    </section>
  );
}
