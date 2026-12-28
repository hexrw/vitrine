// The Usage page (docs/usage.md): what sessions and their subagents used in a range, at list price,
// from the usage history the server keeps. Headline figures against the period before, a chart per
// day or week, what the cost went on, a split by project, model or kind of subagent, the most
// expensive sessions and subagents, and (?session=) one session's part. Below, working time and
// turns as a table. With cost turned off in Settings, every figure is tokens.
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
import { PlanLimits } from './plan-limits';
import { SessionPart } from './session-part';
import { TimeSection } from './time-section';

const SpendChart = lazy(loadSpendChart);

const CARD = 'card';
const H2 = 'type-section';

const longDay = (day: string) =>
  formatDate(new Date(`${day}T12:00:00`).getTime(), { weekday: true, year: 'never' });

/** Whether cost is shown (Settings, `usageShowCost`); tokens only when not. */
function useShowCost(): boolean {
  return (
    useQuery({ ...settingsQuery, select: (r) => r.settings.usageShowCost ?? true }).data ?? true
  );
}

function ChangeLine({ change, days }: { change: Change | null; days: number }) {
  if (!change) return null;
  const Icon =
    change.direction === 'up' ? ArrowUpRight : change.direction === 'down' ? ArrowDownRight : Minus;
  return (
    <p className="flex items-center gap-1 text-muted-foreground text-xs">
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>
        {change.text}
        {change.direction === 'up' || change.direction === 'down' ? ` ${USAGE.vsBefore(days)}` : ''}
      </span>
    </p>
  );
}

function Tile({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div className="grid content-start gap-0.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-semibold text-[1.375rem] tabular-nums leading-7">{value}</dd>
      {children && <dd>{children}</dd>}
    </div>
  );
}

/** The range's headline: cost (or tokens), tokens, sessions, working time; the first two against before. */
function Headline({
  data,
  cost,
  days,
}: {
  data: UsageHistoryResponse;
  cost: boolean;
  days: number;
}) {
  const t = data.total;
  const p = data.previous.total;
  return (
    <dl className="mt-6 grid max-w-5xl grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-4">
      {cost && (
        <Tile label={USAGE.cost} value={money(t.cost)}>
          <ChangeLine change={changeOf(t.cost, p.cost)} days={days} />
        </Tile>
      )}
      <Tile label={USAGE.tokensTotal} value={tokensShort(allTokens(t))}>
        <ChangeLine change={changeOf(allTokens(t), allTokens(p))} days={days} />
      </Tile>
      <Tile label={USAGE.sessions} value={data.sessions === null ? '—' : String(data.sessions)}>
        {data.sessions === null && (
          <p className="text-muted-foreground text-xs">{USAGE.sessionsUnknown}</p>
        )}
      </Tile>
      <Tile label={USAGE.work} value={duration(t.workMs)}>
        <p className="text-muted-foreground text-xs">{USAGE.workNote}</p>
      </Tile>
    </dl>
  );
}

/** One thin bar per row, longest first, the figure at its end. */
function Bars({
  rows,
}: {
  rows: readonly {
    key: string;
    name: ReactNode;
    value: number;
    text: string;
    note?: string | null;
  }[];
}) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  return (
    <ol className="grid gap-3">
      {rows.map((row) => (
        <li key={row.key} className="grid gap-1">
          <div className="flex items-baseline justify-between gap-4 text-sm">
            <span className="min-w-0 truncate">{row.name}</span>
            <span className="shrink-0 tabular-nums">{row.text}</span>
          </div>
          <span className="block h-2 rounded-full bg-fill">
            <span
              className="block h-full rounded-full bg-primary"
              style={{ width: `${max > 0 ? Math.max(0.5, (row.value / max) * 100) : 0}%` }}
            />
          </span>
          {row.note && <span className="text-muted-foreground text-xs">{row.note}</span>}
        </li>
      ))}
    </ol>
  );
}

function Drivers({ data }: { data: UsageHistoryResponse }) {
  const own = data.byKind.find((g) => g.key === '')?.total.cost ?? 0;
  const drivers = driversOf(data.total, data.total.cost - own);
  if (drivers.length === 0) return <p className="text-muted-foreground text-sm">{USAGE.nothing}</p>;
  return (
    <Bars
      rows={drivers.map((d) => ({
        key: d.key,
        name: d.label,
        value: d.share,
        text: `${money(d.cost)} · ${percentOf(d.share)}`,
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
        className="text-foreground no-underline hover:underline"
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
    <section aria-labelledby="usage-split" className={cn(CARD, 'card-pad-compact')}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="usage-split" className={H2}>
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
        <p className="text-muted-foreground text-sm">{USAGE.nothing}</p>
      ) : (
        <Bars
          rows={ranked.slice(0, 10).map((g) => ({
            key: g.key || '-',
            name: splitName(split, g),
            value: measure(g.total, cost),
            text: figure(g.total, cost),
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
    <section aria-labelledby="usage-top-sessions" className={cn(CARD, 'card-pad-compact')}>
      <h2 id="usage-top-sessions" className={cn(H2, 'mb-3')}>
        {cost ? USAGE.topSessions : USAGE.topSessionsTokens}
      </h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">{none}</p>
      ) : (
        <ol className="grid gap-2.5">
          {rows.map((s) => {
            const named = usageSessionName(s);
            return (
              <li key={s.id} className="flex min-w-0 items-baseline gap-3 text-sm">
                <span className="min-w-0 flex-1">
                  {named.link ? (
                    <Link
                      from="/usage"
                      to="/usage"
                      search={(prev) => ({ ...prev, session: s.id })}
                      className="block truncate text-foreground no-underline hover:underline phone:py-3"
                    >
                      {named.text}
                    </Link>
                  ) : (
                    <span
                      className="block truncate text-muted-foreground"
                      title={USAGE.removedNote}
                      data-removed-session={s.id}
                    >
                      {named.text}
                    </span>
                  )}
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-muted-foreground text-xs">
                    {s.project && <span className="truncate">{s.project}</span>}
                    {s.agents > 0 && <span>{USAGE.agents(s.agents)}</span>}
                    <HeavyMark heavy={s.heavy} />
                  </span>
                </span>
                <span className="shrink-0 font-medium tabular-nums">{figure(s.total, cost)}</span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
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
    <section aria-labelledby="usage-top-agents" className={cn(CARD, 'card-pad-compact')}>
      <h2 id="usage-top-agents" className={cn(H2, 'mb-3')}>
        {cost ? USAGE.topAgents : USAGE.topAgentsTokens}
      </h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">{none}</p>
      ) : (
        <ol className="grid gap-2.5">
          {rows.map((a) => {
            const session = usageSessionName({ id: a.sessionId, ...a.session });
            return (
              <li
                key={`${a.sessionId}/${a.agentId}`}
                className="flex min-w-0 items-baseline gap-3 text-sm"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    <span className="font-medium">{a.kind}</span>
                    {a.label && <span className="text-muted-foreground"> · {a.label}</span>}
                  </span>
                  {session.link ? (
                    <Link
                      from="/usage"
                      to="/usage"
                      search={(prev) => ({ ...prev, session: a.sessionId })}
                      className="block truncate text-muted-foreground text-xs no-underline hover:underline phone:py-3.5"
                    >
                      {USAGE.ofSession(session.text)}
                    </Link>
                  ) : (
                    <span
                      className="block truncate text-muted-foreground text-xs"
                      title={USAGE.removedNote}
                    >
                      {USAGE.ofSession(session.text)}
                    </span>
                  )}
                </span>
                <span className="shrink-0 font-medium tabular-nums">{figure(a.total, cost)}</span>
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
      className="flex flex-wrap items-end gap-2"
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
        };
      })
    : [];
  const weekly = bars.length > 0 && bars.length < range.days;
  const format = (n: number) => (cost ? money(n) : USAGE.tokens(tokensShort(n)));
  const tick = (n: number) =>
    cost ? (n === 0 ? '$0' : `$${n >= 10 ? Math.round(n) : n.toFixed(1)}`) : tokensShort(n);

  return (
    <PageFrame crumb={USAGE.title} underBoard={false}>
      <PageTitle>{USAGE.title}</PageTitle>
      <p className="mt-1 max-w-3xl text-muted-foreground">{USAGE.intro}</p>
      <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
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
        {range.key === 'custom' && (
          <CustomRange
            from={range.from}
            to={range.to}
            onApply={(from, to) => set({ range: 'custom', from, to, page: undefined })}
          />
        )}
      </div>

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
            className="mt-6 max-w-3xl"
          />
        ) : (
          <div role="status" aria-label={USAGE.loading} className="mt-6 grid gap-4">
            <Skeleton className="h-16 w-full max-w-3xl rounded-2xl" />
            <Skeleton className="h-64 w-full rounded-2xl" />
          </div>
        )
      ) : data.nothingYet ? (
        <EmptyLine className="mt-6">{USAGE.nothingYet}</EmptyLine>
      ) : (
        <>
          <Headline data={data} cost={cost} days={range.days} />

          <section aria-labelledby="usage-chart" className={cn(CARD, 'mt-6 card-pad-compact')}>
            <h2 id="usage-chart" className={cn(H2, 'mb-3')}>
              {USAGE.chartLabel(
                `${cost ? USAGE.cost : USAGE.tokensTotal} ${weekly ? USAGE.perWeek.toLowerCase() : USAGE.perDay.toLowerCase()}`,
              )}
            </h2>
            {data.days.length === 0 ? (
              <p className="py-8 text-center text-muted-foreground">{USAGE.nothing}</p>
            ) : (
              <Suspense fallback={<Skeleton className="h-60 w-full rounded-xl" />}>
                <SpendChart
                  bars={bars}
                  names={{ own: USAGE.ownConversations, subagents: USAGE.subagentsPart }}
                  format={format}
                  tick={tick}
                  labelledBy="usage-chart"
                />
              </Suspense>
            )}
          </section>
        </>
      )}

      {/* The spend first; how much of the plan is left under it, whether the spend could be read or not. */}
      <PlanLimits className="mt-6" />

      {data && !data.nothingYet && (
        <>
          <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
            {cost && (
              <section aria-labelledby="usage-drivers" className={cn(CARD, 'card-pad-compact')}>
                <h2 id="usage-drivers" className={cn(H2, 'mb-4')}>
                  {USAGE.driversTitle}
                </h2>
                <Drivers data={data} />
              </section>
            )}
            <Split
              data={data}
              split={split}
              cost={cost}
              onSplit={(s) => set({ split: s === 'project' ? undefined : s })}
            />
            <TopSessions rows={data.topSessions} cost={cost} none={noRowsText(data)} />
            <TopAgents rows={data.topAgents} cost={cost} none={noRowsText(data)} />
          </div>

          <div className="mt-4 grid max-w-3xl gap-1 text-muted-foreground text-xs">
            {cost ? <p>{USAGE.listPriceNote(data.prices.checked)}</p> : <p>{USAGE.tokensOnly}</p>}
            {range.from < data.sessionsFrom && <p>{USAGE.keptFrom(data.sessionsFrom)}</p>}
            {data.total.unpriced > 0 && cost && (
              <p>{USAGE.unpriced(tokensShort(data.total.unpriced))}</p>
            )}
          </div>
        </>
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
