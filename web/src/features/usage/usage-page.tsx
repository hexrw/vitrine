// The Usage page (docs/usage.md): what sessions and their subagents used in a range, at list price,
// from the usage history the server keeps. The first screen answers without a table: how much, more
// or less than the period before (tiles.tsx), how the plan's limits stand (limits-line.tsx), and
// what took it: the days as columns in the colours of their models, projects or kinds, with the
// same parts as a list beside them (report-card.tsx). Under it the most expensive sessions and
// subagents, what the cost went on, a longer range as a calendar (calendar-card.tsx), and
// (?session=) one session's part. Last, working time and turns as a table. Which colour a thing has
// is one answer everywhere (lib/usage-colour.ts). With cost turned off in Settings, every figure is
// tokens.
import type { TopAgent, TopSession, UsageHistoryResponse } from '@shared/types';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { settingsQuery, usageHistoryQuery } from '@/api/queries';
import { DatePicker } from '@/components/date-picker';
import { HeavyMark } from '@/components/heavy-mark';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { GROUP, GROUP_HEADING, PAGE_ROW } from '@/components/page-group';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/features/errors/error-box';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { isoDay, shortDay } from '@/lib/days';
import { formatDate } from '@/lib/format';
import { USAGE } from '@/lib/glossary-usage';
import type { UsageSearch, UsageSplit } from '@/lib/route-search';
import {
  barsOf,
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
import { CALENDAR_FROM_DAYS, partsOf } from '@/lib/usage-view';
import { cn } from '@/lib/utils';
import { Chips } from '../session/insights/parts';
import { CalendarCard } from './calendar-card';
import { inksOf } from './colours';
import { LimitsLine } from './limits-line';
import { ReportCard, splitName } from './report-card';
import { SessionPart } from './session-part';
import { Key, ShareBar, WholeBar } from './share-bar';
import { Tiles, TilesLoading } from './tiles';
import { TimeSection } from './time-section';

/** What says that a list has nothing in it, where its group would be. */
const NOTHING = 'card px-3 py-2.5 text-muted-foreground text-sm';
/** A figure at a line's right edge. */
const FIGURE = 'shrink-0 text-right font-semibold tabular-nums';

/** A session's or a subagent's line; two lines of words where it is narrow. */
const SPEND_ROW = 'gap-2 @max-[36rem]:py-1.5';

/** Two blocks side by side where the page is wide enough for both, else one under the other. */
const TWO = 'grid items-start gap-x-4 gap-y-3 @min-[60rem]/usage:grid-cols-2';

const longDay = (day: string) =>
  formatDate(new Date(`${day}T12:00:00`).getTime(), { weekday: true, year: 'never' });

/** Whether cost is shown (Settings, `usageShowCost`); tokens only when not. */
function useShowCost(): boolean {
  return (
    useQuery({ ...settingsQuery, select: (r) => r.settings.usageShowCost ?? true }).data ?? true
  );
}

/** Before anything was used: the chart's own frame, its lines and its days, and what comes there. */
function EmptyChart({ from, to }: { from: string; to: string }) {
  return (
    <div className="card p-3 @min-[40rem]/usage:p-4">
      <div className="relative grid h-44 place-items-center border-b px-3">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            aria-hidden="true"
            className="absolute inset-x-0 border-t opacity-60"
            style={{ top: `${i * 33.3}%` }}
          />
        ))}
        <p className="relative bg-card px-3 text-balance text-center text-muted-foreground text-sm">
          {USAGE.nothingYet}
        </p>
      </div>
      <p
        aria-hidden="true"
        className="flex justify-between pt-2 text-muted-foreground text-xs tabular-nums"
      >
        <span>{from}</span>
        <span>{to}</span>
      </p>
    </div>
  );
}

/** What the cost went on: one bar split into its parts, each with its share and its cost. */
function Drivers({ data }: { data: UsageHistoryResponse }) {
  const own = data.byKind.find((g) => g.key === '')?.total.cost ?? 0;
  const drivers = driversOf(data.total, data.total.cost - own);
  const ink = inksOf(
    'spend',
    drivers.map((d) => d.key),
  );
  const parts = drivers.filter((d) => d.key !== 'subagents');
  const subagents = drivers.find((d) => d.key === 'subagents');
  return (
    <section aria-labelledby="usage-drivers" className="card min-w-0 p-3 @min-[40rem]/usage:p-4">
      <h2 id="usage-drivers" className="font-semibold text-sm">
        {USAGE.driversTitle}
      </h2>
      {drivers.length === 0 ? (
        <p className="mt-2 text-muted-foreground text-sm">{USAGE.nothing}</p>
      ) : (
        <>
          <WholeBar
            label={USAGE.driversTitle}
            className="mt-3 h-4 rounded-md"
            parts={parts.map((d) => ({ ...d, ink: ink(d.key) }))}
          />
          <ul
            data-usage-drivers=""
            className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-x-8"
          >
            {parts.map((d) => (
              <li key={d.key} className="flex min-h-9 min-w-0 items-center gap-2 py-1 text-sm">
                <Key ink={ink(d.key)} />
                <span className="grid min-w-0">
                  <span className="truncate">{d.label}</span>
                  {d.note && <span className="text-muted-foreground text-xs">{d.note}</span>}
                </span>
                <span className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums">
                  {percentOf(d.share)}
                </span>
                <span className={cn(FIGURE, 'w-16')}>{money(d.cost)}</span>
              </li>
            ))}
          </ul>
          {subagents && (
            // Not one more part: a share of all of them.
            <div className="mt-2 flex items-center gap-3 border-t pt-3 text-sm">
              <span className="shrink-0">{subagents.label}</span>
              <ShareBar share={subagents.share} ink={ink('subagents')} className="min-w-0 flex-1" />
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {percentOf(subagents.share)}
              </span>
              <span className={cn(FIGURE, 'w-16')}>{money(subagents.cost)}</span>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function TopSessions({
  rows,
  cost,
  ink,
  none,
}: {
  rows: readonly TopSession[];
  cost: boolean;
  /** The colour of a project. */
  ink: (project: string) => string;
  /** Said when there is none (noRowsText). */
  none: string;
}) {
  const most = Math.max(0, ...rows.map((s) => measure(s.total, cost)));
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
                  ink={ink(s.projectId ?? '')}
                  share={most > 0 ? measure(s.total, cost) / most : 0}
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
 * One session or subagent by its use, in one line: its project's or its kind's colour, its name,
 * where it belongs, its marks, its share of the largest as a bar, its figure on the right edge. The line is the link to the session's part of the page; without one
 * (removed for good) it is plain words that say why.
 */
function SpendLine({
  session,
  name,
  removed,
  after,
  ink,
  share,
  figure,
  children,
}: {
  session: string | null;
  name: ReactNode;
  /** The id of the removed session the line names. */
  removed?: string;
  after?: ReactNode;
  ink: string;
  /** Against the first line's, 0 to 1. */
  share: number;
  figure: string;
  children?: ReactNode;
}) {
  const parts = (
    <>
      <Key ink={ink} />
      {/* Side by side, or where it belongs under the name where both would be cut. */}
      <span className="flex min-w-0 flex-1 flex-col @min-[36rem]:flex-row @min-[36rem]:items-baseline @min-[36rem]:gap-2">
        <span className="min-w-0 truncate" data-removed-session={removed}>
          {name}
        </span>
        {after && (
          <span className="min-w-0 truncate text-muted-foreground text-xs @min-[36rem]:max-w-[40%] @min-[36rem]:shrink-0">
            {after}
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-3 @max-[26rem]:[&>.fact]:hidden">
        {children}
        <ShareBar share={share} ink={ink} className="w-20 @min-[38rem]:w-24 @max-[30rem]:hidden" />
        <span className={cn(FIGURE, 'min-w-14')}>{figure}</span>
      </span>
    </>
  );
  if (!session) {
    return (
      <span
        className={cn(PAGE_ROW, SPEND_ROW, 'text-muted-foreground hover:bg-transparent')}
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
      className={cn(PAGE_ROW, SPEND_ROW)}
    >
      {parts}
    </Link>
  );
}

function TopAgents({
  rows,
  cost,
  ink,
  none,
}: {
  rows: readonly TopAgent[];
  cost: boolean;
  /** The colour of a kind of subagent. */
  ink: (kind: string) => string;
  /** Said when there is none (noRowsText). */
  none: string;
}) {
  const most = Math.max(0, ...rows.map((a) => measure(a.total, cost)));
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
                  ink={ink(a.kind)}
                  share={most > 0 ? measure(a.total, cost) / most : 0}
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

  const bars = data ? barsOf(data.days, range.from, range.to) : [];
  const weekly = bars.length > 0 && bars.length < range.days;
  const titles = bars.map((b) => ({
    title: weekly ? USAGE.weekOf(longDay(b.key)) : longDay(b.from),
    label: !weekly && b.from === today ? USAGE.today : shortDay(b.key),
  }));
  const format = (n: number) => (cost ? money(n) : USAGE.tokens(tokensShort(n)));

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

  const inks = (split: 'project' | 'kind') =>
    inksOf(
      split,
      partsOf(split === 'project' ? (data?.byProject ?? []) : (data?.byKind ?? []), cost, (g) =>
        splitName(split, g),
      ).shown.map((p) => p.key),
    );

  return (
    <PageFrame crumb={USAGE.title} underBoard={false} ground="grouped">
      <PageTitle>{USAGE.title}</PageTitle>
      <div className="@container/usage grid grid-cols-[minmax(0,1fr)] gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {ranges}
            <p className="px-2 text-muted-foreground text-xs tabular-nums">
              {USAGE.rangeDays(shortDay(range.from), shortDay(range.to))}
            </p>
          </div>
          {range.key === 'custom' && (
            <CustomRange
              from={range.from}
              to={range.to}
              onApply={(from, to) => set({ range: 'custom', from, to, page: undefined })}
            />
          )}
        </div>

        {answered && <Tiles data={data} bars={bars} cost={cost} days={range.days} />}
        {!data && !error && <TilesLoading cost={cost} />}

        {/* How much of the plan is left: whether the spend could be read or not. */}
        <LimitsLine />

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
              className="max-w-3xl"
            />
          ) : (
            <div role="status" aria-label={USAGE.loading} className="grid gap-3">
              <Skeleton className="h-80 w-full rounded-xl" />
              <Skeleton className="h-40 w-full rounded-xl" />
            </div>
          )
        ) : data.nothingYet ? (
          <EmptyChart
            from={range.days > 1 ? shortDay(range.from) : ''}
            to={range.to === today ? USAGE.today : shortDay(range.to)}
          />
        ) : (
          <>
            <ReportCard
              data={data}
              bars={bars}
              titles={titles}
              split={split}
              cost={cost}
              weekly={weekly}
              format={format}
              onSplit={(s) => set({ split: s === 'project' ? undefined : s })}
            />
            <div className={TWO}>
              <div className="@container min-w-0">
                <TopSessions
                  rows={data.topSessions}
                  cost={cost}
                  ink={inks('project')}
                  none={noRowsText(data)}
                />
              </div>
              <div className="@container min-w-0">
                <TopAgents
                  rows={data.topAgents}
                  cost={cost}
                  ink={inks('kind')}
                  none={noRowsText(data)}
                />
              </div>
            </div>
            <div className={cn('mt-2', range.days >= CALENDAR_FROM_DAYS && cost ? TWO : 'grid')}>
              {cost && <Drivers data={data} />}
              <CalendarCard data={data} cost={cost} format={format} />
            </div>
            <div className="grid max-w-3xl gap-1 text-pretty px-3 text-muted-foreground text-xs">
              {cost ? <p>{USAGE.listPriceNote(data.prices.checked)}</p> : <p>{USAGE.tokensOnly}</p>}
              {range.from < data.sessionsFrom && <p>{USAGE.keptFrom(data.sessionsFrom)}</p>}
              {data.total.unpriced > 0 && cost && (
                <p>{USAGE.unpriced(tokensShort(data.total.unpriced))}</p>
              )}
            </div>
          </>
        )}
      </div>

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
