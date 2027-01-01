// The Usage page (docs/usage.md): what sessions and their subagents used in a range, at list price,
// from the usage history the server keeps. It answers what the range cost and what drove it: the one
// large figure against the period before, a chart per day or week, one table split by project, model
// or kind of subagent, the most expensive sessions and subagents, what the cost went on, a line to
// the plan's limits (limits-page.tsx), and (?session=) one session's part. Below, working time and turns as a table. With cost
// turned off in Settings, every figure is tokens.
import type { SpendGroup, TopAgent, TopSession, UsageHistoryResponse } from '@shared/types';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useEffect, useId, useState } from 'react';
import { settingsQuery, usageHistoryQuery } from '@/api/queries';
import { DatePicker } from '@/components/date-picker';
import { EmptyLine } from '@/components/empty-state';
import { HeavyMark } from '@/components/heavy-mark';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { GROUP, GROUP_HEADING, PAGE_ROW } from '@/components/page-group';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/features/errors/error-box';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { loadSpendChart } from '@/lazy';
import { isoDay, shortDay } from '@/lib/days';
import { formatDate } from '@/lib/format';
import { USAGE } from '@/lib/glossary-usage';
import type { UsageSearch, UsageSplit } from '@/lib/route-search';
import { duration } from '@/lib/timeline';
import { modelName } from '@/lib/usage';
import {
  allTokens,
  barsOf,
  type Change,
  changeOf,
  driversOf,
  figure,
  MAX_RANGE_DAYS,
  measure,
  money,
  noRowsText,
  percentOf,
  RANGE_KEYS,
  type RangeKey,
  rangeOf,
  spanOf,
  tokensShort,
  usageSessionName,
} from '@/lib/usage-history';
import { cn } from '@/lib/utils';
import { Chips } from '../session/insights/parts';
import { LimitsLine } from './limits-line';
import { SessionPart } from './session-part';
import { TimeSection } from './time-section';

const SpendChart = lazy(loadSpendChart);

/** What says that a list has nothing in it, where its group would be. */
const NOTHING = 'card px-3 py-2.5 text-muted-foreground text-sm';
/** A figure at a line's right edge: what a machine counted, in the page's ink. */
const FIGURE = 'shrink-0 text-right font-mono text-xs tabular-nums';

const longDay = (day: string) =>
  formatDate(new Date(`${day}T12:00:00`).getTime(), { weekday: true, year: 'never' });

/** Whether cost is shown (Settings, `usageShowCost`); tokens only when not. */
function useShowCost(): boolean {
  return (
    useQuery({ ...settingsQuery, select: (r) => r.settings.usageShowCost ?? true }).data ?? true
  );
}

/** The range against the one before it: "12% more than the 7 days before". */
function ChangeLine({ change, days }: { change: Change | null; days: number }) {
  if (!change) return null;
  const Icon =
    change.direction === 'up' ? ArrowUpRight : change.direction === 'down' ? ArrowDownRight : Minus;
  return (
    <span className="inline-flex items-center gap-1">
      <Icon aria-hidden="true" className="size-3 shrink-0" />
      <span>
        {change.text}
        {change.direction === 'up' || change.direction === 'down' ? ` ${USAGE.vsBefore(days)}` : ''}
      </span>
    </span>
  );
}

/**
 * The page's answer: what the range cost (its tokens, with cost turned off), the one large figure,
 * with the range beside it; tokens, sessions and working time follow on the line as facts. Under
 * it, what the figure is and how it compares.
 */
function Headline({
  data,
  cost,
  days,
  range,
}: {
  /** The answer; null while it loads, and none when there is none to show. */
  data: UsageHistoryResponse | null | undefined;
  cost: boolean;
  days: number;
  /** The control that picks the range: it keeps its place and its focus as the answer comes. */
  range: ReactNode;
}) {
  return (
    <div data-usage-answer="" className="px-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {data === null && <Skeleton className="h-6 w-20" />}
        {data && (
          <p className="font-semibold text-lg tabular-nums">
            {cost ? money(data.total.cost) : tokensShort(allTokens(data.total))}
          </p>
        )}
        {range}
        {data && (
          <p className="fact flex flex-wrap items-center gap-x-4 gap-y-1">
            {cost && <span>{USAGE.tokens(tokensShort(allTokens(data.total)))}</span>}
            {data.sessions !== null && <span>{USAGE.sessionsFact(data.sessions)}</span>}
            <span title={USAGE.workNote}>{USAGE.workFact(duration(data.total.workMs))}</span>
          </p>
        )}
      </div>
      {data && (
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs">
          <span>{cost ? USAGE.cost : USAGE.tokensTotal}</span>
          <ChangeLine
            change={
              cost
                ? changeOf(data.total.cost, data.previous.total.cost)
                : changeOf(allTokens(data.total), allTokens(data.previous.total))
            }
            days={days}
          />
        </p>
      )}
    </div>
  );
}

/** One row of a table of what the use went to. */
interface ShareRow {
  key: string;
  name: ReactNode;
  /** What its bar measures, against the largest row's. */
  value: number;
  /** The figure's own share of the whole, in words, where the row has one. */
  share?: string;
  tokens?: string;
  cost?: string;
  note?: string | null;
}

/**
 * What the use went to, most first: the name, its share as a thin bar, then the figures on one
 * right edge. The bar goes where the table is narrow; the figures never do.
 */
function ShareTable({
  caption,
  first,
  rows,
}: {
  caption: string;
  first: string;
  rows: readonly ShareRow[];
}) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  const has = (key: 'share' | 'tokens' | 'cost') => rows.some((r) => r[key] !== undefined);
  const head = 'h-7 font-normal';
  const num = cn(FIGURE, 'whitespace-nowrap pl-4');
  return (
    <div className="card @container overflow-hidden">
      <table data-usage-shares="" className="page-table w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b text-muted-foreground text-xs">
            <th scope="col" className={cn(head, 'text-left')}>
              {first}
            </th>
            <th scope="col" className={cn(head, 'w-[30%] pl-4 text-left @max-[26rem]:hidden')}>
              {USAGE.columns.share}
            </th>
            {has('share') && (
              <th scope="col" className={cn(head, 'w-0 pl-4 text-right')}>
                <span className="sr-only">{USAGE.columns.share}</span>
              </th>
            )}
            {has('tokens') && (
              <th scope="col" className={cn(head, 'w-0 pl-4 text-right')}>
                {USAGE.columns.tokens}
              </th>
            )}
            {has('cost') && (
              <th scope="col" className={cn(head, 'w-0 pl-4 text-right')}>
                {USAGE.columns.cost}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="h-(--row-h) hover:bg-fill">
              <th scope="row" className="max-w-0 truncate text-left font-normal">
                {row.name}
                {row.note && (
                  <span className="ml-2 text-muted-foreground text-xs" title={row.note}>
                    {row.note}
                  </span>
                )}
              </th>
              <td className="pl-4 @max-[26rem]:hidden">
                <span
                  aria-hidden="true"
                  className="block h-1 rounded-full bg-mark-quiet"
                  style={{ width: `${max > 0 ? Math.max(0.5, (row.value / max) * 100) : 0}%` }}
                />
              </td>
              {has('share') && <td className={cn(num, 'text-muted-foreground')}>{row.share}</td>}
              {has('tokens') && <td className={cn(num, 'text-muted-foreground')}>{row.tokens}</td>}
              {has('cost') && <td className={num}>{row.cost}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Drivers({ data }: { data: UsageHistoryResponse }) {
  const own = data.byKind.find((g) => g.key === '')?.total.cost ?? 0;
  const drivers = driversOf(data.total, data.total.cost - own);
  if (drivers.length === 0) return <p className={NOTHING}>{USAGE.nothing}</p>;
  return (
    <ShareTable
      caption={USAGE.driversTitle}
      first={USAGE.columns.what}
      rows={drivers.map((d) => ({
        key: d.key,
        name: d.label,
        value: d.share,
        share: percentOf(d.share),
        cost: money(d.cost),
        note: d.note,
      }))}
    />
  );
}

const SPLIT_KEYS: readonly UsageSplit[] = ['project', 'model', 'kind'];

function splitName(split: UsageSplit, g: SpendGroup): ReactNode {
  if (split === 'project') {
    return g.key ? (
      <Link
        to="/p/$id"
        params={{ id: g.key }}
        className="text-foreground no-underline hover:underline phone:py-3"
      >
        {g.label ?? g.key}
      </Link>
    ) : (
      <span className="text-muted-foreground">{USAGE.noProject}</span>
    );
  }
  if (split === 'model') return g.label ?? modelName(g.key);
  return g.key === '' ? USAGE.ownKind : g.key;
}

function Split({
  data,
  split,
  cost,
  onSplit,
}: {
  data: UsageHistoryResponse;
  split: UsageSplit;
  cost: boolean;
  onSplit: (s: UsageSplit) => void;
}) {
  const groups =
    split === 'project' ? data.byProject : split === 'model' ? data.byModel : data.byKind;
  const ranked = [...groups].sort((a, b) => measure(b.total, cost) - measure(a.total, cost));
  return (
    <section aria-labelledby="usage-split">
      <div className="mb-1 flex flex-wrap items-center gap-x-1 gap-y-1">
        <h2 id="usage-split" className={GROUP_HEADING}>
          {USAGE.splitTitle}
        </h2>
        <Chips
          label={USAGE.splitTitle}
          value={split}
          options={SPLIT_KEYS.map((s) => ({ value: s, label: USAGE.splits[s] }))}
          onChange={onSplit}
        />
      </div>
      {ranked.length === 0 ? (
        <p className={NOTHING}>{USAGE.nothing}</p>
      ) : (
        <ShareTable
          caption={`${USAGE.splitTitle} ${USAGE.splits[split]}`}
          first={USAGE.splits[split]}
          rows={ranked.slice(0, 10).map((g) => ({
            key: g.key || '-',
            name: splitName(split, g),
            value: measure(g.total, cost),
            tokens: tokensShort(allTokens(g.total)),
            cost: cost ? money(g.total.cost) : undefined,
          }))}
        />
      )}
    </section>
  );
}

function TopSessions({
  rows,
  cost,
  none,
}: {
  rows: readonly TopSession[];
  cost: boolean;
  /** Said when there is none (noRowsText). */
  none: string;
}) {
  return (
    <section aria-labelledby="usage-top-sessions">
      <h2 id="usage-top-sessions" className={GROUP_HEADING}>
        {cost ? USAGE.topSessions : USAGE.topSessionsTokens}
      </h2>
      {rows.length === 0 ? (
        <p className={NOTHING}>{none}</p>
      ) : (
        <ol className={GROUP}>
          {rows.map((s) => {
            const named = usageSessionName(s);
            return (
              <li key={s.id}>
                <SpendLine
                  session={named.link ? s.id : null}
                  name={named.text}
                  removed={named.link ? undefined : s.id}
                  after={s.project}
                  figure={figure(s.total, cost)}
                >
                  <HeavyMark heavy={s.heavy} />
                  {s.agents > 0 && <span className="fact shrink-0">{USAGE.agents(s.agents)}</span>}
                </SpendLine>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/**
 * One session or subagent by its use, in one line: its name, where it belongs, its marks, its
 * figure on the right edge. The line is the link to the session's part of the page; without one
 * (removed for good) it is plain words that say why.
 */
function SpendLine({
  session,
  name,
  removed,
  after,
  figure,
  children,
}: {
  session: string | null;
  name: ReactNode;
  /** The id of the removed session the line names. */
  removed?: string;
  after?: ReactNode;
  figure: string;
  children?: ReactNode;
}) {
  const parts = (
    <>
      <span className="min-w-0 truncate" data-removed-session={removed}>
        {name}
      </span>
      {after && (
        // Where there is no room for it whole, the name has the line: a letter of it says nothing.
        <span className="min-w-0 shrink-[4] truncate text-muted-foreground text-xs @max-[26rem]:hidden">
          {after}
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-3 @max-[26rem]:[&>.fact]:hidden">
        {children}
        <span className={FIGURE}>{figure}</span>
      </span>
    </>
  );
  if (!session) {
    return (
      <span
        className={cn(PAGE_ROW, 'gap-2 text-muted-foreground hover:bg-transparent')}
        title={USAGE.removedNote}
      >
        {parts}
      </span>
    );
  }
  return (
    <Link
      from="/usage"
      to="/usage"
      search={(prev) => ({ ...prev, session })}
      className={cn(PAGE_ROW, 'gap-2')}
    >
      {parts}
    </Link>
  );
}

function TopAgents({
  rows,
  cost,
  none,
}: {
  rows: readonly TopAgent[];
  cost: boolean;
  /** Said when there is none (noRowsText). */
  none: string;
}) {
  return (
    <section aria-labelledby="usage-top-agents">
      <h2 id="usage-top-agents" className={GROUP_HEADING}>
        {cost ? USAGE.topAgents : USAGE.topAgentsTokens}
      </h2>
      {rows.length === 0 ? (
        <p className={NOTHING}>{none}</p>
      ) : (
        <ol className={GROUP}>
          {rows.map((a) => {
            const session = usageSessionName({ id: a.sessionId, ...a.session });
            return (
              <li key={`${a.sessionId}/${a.agentId}`}>
                <SpendLine
                  session={session.link ? a.sessionId : null}
                  name={a.label ? `${a.kind} · ${a.label}` : a.kind}
                  after={USAGE.ofSession(session.text)}
                  figure={figure(a.total, cost)}
                />
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** From and to of a custom range, applied together. */
function CustomRange({
  from,
  to,
  onApply,
}: {
  from: string;
  to: string;
  onApply: (from: string, to: string) => void;
}) {
  const [a, setA] = useState(from);
  const [b, setB] = useState(to);
  useEffect(() => {
    setA(from);
    setB(to);
  }, [from, to]);
  const days = spanOf(a, b);
  const ok = days > 0 && days <= MAX_RANGE_DAYS;
  const id = useId();
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onApply(a, b);
      }}
    >
      <div className="grid gap-1">
        <Label htmlFor={`${id}-from`} className="font-normal text-muted-foreground text-xs">
          {USAGE.from}
        </Label>
        <DatePicker id={`${id}-from`} value={a} max={b} onChange={setA} className="h-8 w-44" />
      </div>
      <div className="grid gap-1">
        <Label htmlFor={`${id}-to`} className="font-normal text-muted-foreground text-xs">
          {USAGE.to}
        </Label>
        <DatePicker id={`${id}-to`} value={b} min={a} onChange={setB} className="h-8 w-44" />
      </div>
      <Button type="submit" size="sm" variant="secondary" disabled={!ok}>
        {USAGE.apply}
      </Button>
    </form>
  );
}

export function UsagePage() {
  useDocumentTitle(USAGE.title);
  const search = useSearch({ from: '/usage' });
  const navigate = useNavigate({ from: '/usage' });
  const now = useNow();
  const today = isoDay(now);
  const asked = search.range;
  const range = rangeOf({ range: asked, from: search.from, to: search.to }, today);
  const cost = useShowCost();
  const split: UsageSplit = search.split ?? 'project';
  const queryClient = useQueryClient();
  const { data, error, refetch, isFetching } = useQuery({
    ...usageHistoryQuery(range.from, range.to),
    placeholderData: keepPreviousData,
  });

  const set = (patch: UsageSearch) =>
    void navigate({
      search: (prev) => ({ ...prev, ...patch }),
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });

  const bars = data
    ? barsOf(data.days, range.from, range.to).map((b) => {
        const total = b.total ? measure(b.total, cost) : 0;
        const subagents = b.subagents ? measure(b.subagents, cost) : 0;
        const weekly = b.from !== b.to || b.key !== b.from;
        return {
          title: weekly ? USAGE.weekOf(longDay(b.key)) : longDay(b.from),
          label: shortDay(b.key),
          own: Math.max(0, total - subagents),
          subagents,
          now: b.from <= today && today <= b.to,
        };
      })
    : [];
  const weekly = bars.length > 0 && bars.length < range.days;
  const format = (n: number) => (cost ? money(n) : USAGE.tokens(tokensShort(n)));
  const tick = (n: number) =>
    cost ? (n === 0 ? '$0' : `$${n >= 10 ? Math.round(n) : n.toFixed(1)}`) : tokensShort(n);

  const ranges = (
    <Chips
      label={USAGE.range}
      value={range.key}
      options={RANGE_KEYS.map((k) => ({ value: k, label: USAGE.ranges[k] }))}
      onChange={(next: RangeKey) =>
        set({
          range: next === '7d' ? undefined : next,
          days: undefined,
          ...(next === 'custom'
            ? { from: range.from, to: range.to }
            : { from: undefined, to: undefined }),
          page: undefined,
        })
      }
    />
  );
  const answered = data && !data.nothingYet;

  return (
    <PageFrame crumb={USAGE.title} underBoard={false} ground="grouped">
      <PageTitle>{USAGE.title}</PageTitle>
      <Headline
        data={answered ? data : data || error ? undefined : null}
        cost={cost}
        days={range.days}
        range={ranges}
      />
      {range.key === 'custom' && (
        <CustomRange
          from={range.from}
          to={range.to}
          onApply={(from, to) => set({ range: 'custom', from, to, page: undefined })}
        />
      )}

      {/* How much of the plan is left: one line, whether the spend could be read or not. */}
      <LimitsLine className="mt-4" />

      {search.session && (
        <SessionPart
          sessionId={search.session}
          cost={cost}
          onClose={() => set({ session: undefined })}
        />
      )}

      {!data ? (
        error ? (
          <InlineError
            error={error}
            title={USAGE.failed}
            onTryAgain={() => {
              void refetch();
              // The table's, which says nothing while this box does.
              void queryClient.refetchQueries({ queryKey: ['usage-rollup'], type: 'active' });
            }}
            retrying={isFetching}
            className="mt-4 max-w-3xl"
          />
        ) : (
          <div role="status" aria-label={USAGE.loading} className="mt-4 grid gap-4">
            <Skeleton className="h-56 w-full rounded-xl" />
            <Skeleton className="h-40 w-full rounded-xl" />
          </div>
        )
      ) : data.nothingYet ? (
        <EmptyLine className="mt-4">{USAGE.nothingYet}</EmptyLine>
      ) : (
        <section aria-labelledby="usage-chart" className="mt-4">
          <h2 id="usage-chart" className={GROUP_HEADING}>
            {USAGE.chartLabel(
              `${cost ? USAGE.cost : USAGE.tokensTotal} ${weekly ? USAGE.perWeek.toLowerCase() : USAGE.perDay.toLowerCase()}`,
            )}
          </h2>
          {data.days.length === 0 ? (
            <p className={NOTHING}>{USAGE.nothing}</p>
          ) : (
            <div className="card p-3">
              <Suspense fallback={<Skeleton className="h-50 w-full" />}>
                <SpendChart
                  bars={bars}
                  names={{ own: USAGE.ownConversations, subagents: USAGE.subagentsPart }}
                  format={format}
                  tick={tick}
                  labelledBy="usage-chart"
                />
              </Suspense>
            </div>
          )}
        </section>
      )}

      {/* What drove it, then the sessions by cost; beside them where the page is wide, else under
          them, what the cost went on. */}
      {answered && (
        <div className="@container/usage mt-4">
          <div
            className={cn(
              'grid items-start gap-x-5 gap-y-5',
              cost && '@min-[64rem]/usage:grid-cols-[minmax(0,1fr)_32rem]',
            )}
          >
            <div className="grid min-w-0 gap-5">
              <Split
                data={data}
                split={split}
                cost={cost}
                onSplit={(s) => set({ split: s === 'project' ? undefined : s })}
              />
              <div className="@container">
                <TopSessions rows={data.topSessions} cost={cost} none={noRowsText(data)} />
              </div>
              <div className="@container">
                <TopAgents rows={data.topAgents} cost={cost} none={noRowsText(data)} />
              </div>
            </div>
            {cost && (
              <section aria-labelledby="usage-drivers" className="min-w-0">
                <h2 id="usage-drivers" className={GROUP_HEADING}>
                  {USAGE.driversTitle}
                </h2>
                <Drivers data={data} />
              </section>
            )}
          </div>
        </div>
      )}

      {answered && (
        <div className="mt-3 grid max-w-3xl gap-1 px-3 text-muted-foreground text-xs">
          {cost ? <p>{USAGE.listPriceNote(data.prices.checked)}</p> : <p>{USAGE.tokensOnly}</p>}
          {range.from < data.sessionsFrom && <p>{USAGE.keptFrom(data.sessionsFrom)}</p>}
          {data.total.unpriced > 0 && cost && (
            <p>{USAGE.unpriced(tokensShort(data.total.unpriced))}</p>
          )}
        </div>
      )}

      <TimeSection
        from={range.from}
        to={range.to}
        days={range.days}
        failedAbove={!data && error !== null}
        unused={data?.nothingYet === true}
      />
    </PageFrame>
  );
}
