// The first answer of the Usage page: what the range took, against the one before it, and what
// most of it ran on; beside it the tokens, the sessions and the working time. Each figure has its
// own colour (`--measure-*`), on its small columns over the range's days.
import type { UsageHistoryResponse } from '@shared/types';
import {
  ArrowDownRight,
  ArrowUpRight,
  Coins,
  Layers,
  type LucideIcon,
  Minus,
  SquareTerminal,
  Timer,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { USAGE } from '@/lib/glossary-usage';
import { duration } from '@/lib/timeline';
import {
  allTokens,
  type Bar,
  type Change,
  changeOf,
  costWords,
  percentOf,
  tokensShort,
} from '@/lib/usage-history';
import { type Measure, partsOf, sparkOf, together } from '@/lib/usage-view';
import { cn } from '@/lib/utils';
import { inksOf } from './colours';
import { splitName } from './report-card';
import { Key, Spark, WholeBar } from './share-bar';

const INK: Record<Measure, string> = {
  cost: 'var(--measure-cost)',
  tokens: 'var(--measure-tokens)',
  sessions: 'var(--measure-sessions)',
  work: 'var(--measure-work)',
};
const WORD_INK: Record<Measure, string> = {
  cost: 'var(--measure-cost-ink)',
  tokens: 'var(--measure-tokens-ink)',
  sessions: 'var(--measure-sessions-ink)',
  work: 'var(--measure-work-ink)',
};
const ICON: Record<Measure, LucideIcon> = {
  cost: Coins,
  tokens: Layers,
  sessions: SquareTerminal,
  work: Timer,
};

const GRID = 'grid gap-3 @min-[56rem]/usage:gap-4';
const COLUMNS = {
  3: '@min-[30rem]/usage:grid-cols-3 @min-[56rem]/usage:grid-cols-[minmax(0,5fr)_repeat(3,minmax(0,3fr))]',
  2: '@min-[30rem]/usage:grid-cols-2 @min-[56rem]/usage:grid-cols-[minmax(0,5fr)_repeat(2,minmax(0,3fr))]',
} as const;
const LEAD = 'col-span-full @min-[56rem]/usage:col-span-1';
const LEAD_TILE = `card flex min-w-0 flex-col p-3 @min-[40rem]/usage:p-4 ${LEAD}`;
/** The small tiles: lines of one card where the page is narrow, a card each where three fit. */
const SMALL = 'card grid @min-[30rem]/usage:contents';
const TILE = [
  'flex min-w-0 items-center gap-3 px-3 py-2 @max-[30rem]/usage:not-last:border-b',
  '@min-[30rem]/usage:card @min-[30rem]/usage:flex-col @min-[30rem]/usage:items-stretch',
  '@min-[30rem]/usage:gap-0 @min-[30rem]/usage:p-3 @min-[40rem]/usage:p-4',
].join(' ');

/** The range against the one before it: "12% more than the 7 days before"; short in a small tile. */
function ChangeLine({
  change,
  days,
  short = false,
}: {
  change: Change | null;
  days: number;
  short?: boolean;
}) {
  if (!change) return null;
  const Icon =
    change.direction === 'up' ? ArrowUpRight : change.direction === 'down' ? ArrowDownRight : Minus;
  const moved = change.direction === 'up' || change.direction === 'down';
  const whole = moved ? `${change.text} ${USAGE.vsBefore(days)}` : change.text;
  return (
    <p
      title={short ? whole : undefined}
      className="flex min-w-0 items-center gap-1 text-muted-foreground text-xs"
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className={cn('min-w-0', short && 'truncate')}>{short ? change.text : whole}</span>
    </p>
  );
}

function Name({ of, children, title }: { of: Measure; children: ReactNode; title?: string }) {
  const Icon = ICON[of];
  return (
    <p
      className="flex min-w-0 items-center gap-1.5 font-medium text-xs"
      style={{ color: WORD_INK[of] }}
      title={title}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">{children}</span>
    </p>
  );
}

/** One figure: its name, the figure, how it moved, and its days as small columns. */
function Tile({
  of,
  name,
  figure,
  change,
  days,
  bars,
  note,
}: {
  of: Measure;
  name: string;
  figure: string;
  change: Change | null;
  days: number;
  bars: readonly Bar[];
  note?: string;
}) {
  const spark = sparkOf(bars, of);
  return (
    <div data-usage-tile={of} className={TILE}>
      <div className="w-28 shrink-0 @min-[30rem]/usage:w-auto">
        <Name of={of} title={note}>
          {name}
        </Name>
      </div>
      <div className="order-3 grid w-24 shrink-0 justify-items-end @min-[30rem]/usage:order-none @min-[30rem]/usage:w-auto @min-[30rem]/usage:justify-items-start">
        <p className="whitespace-nowrap font-semibold text-base tabular-nums leading-6 @min-[30rem]/usage:mt-1 @min-[30rem]/usage:text-xl @min-[40rem]/usage:text-2xl @min-[40rem]/usage:leading-8">
          {figure}
        </p>
        <ChangeLine change={change} days={days} short />
      </div>
      {spark && (
        <Spark
          values={spark}
          ink={INK[of]}
          className="order-2 h-8 min-w-0 flex-1 @min-[30rem]/usage:mt-auto @min-[30rem]/usage:h-12 @min-[30rem]/usage:flex-none @min-[30rem]/usage:pt-3"
        />
      )}
    </div>
  );
}

/** What most of the range ran on: the models as one bar, with the first of them by name. */
function Models({ data, cost }: { data: UsageHistoryResponse; cost: boolean }) {
  const { shown, rest } = partsOf(data.byModel, cost, (g) => splitName('model', g));
  if (shown.length === 0) return null;
  const ink = inksOf(
    'model',
    shown.map((p) => p.key),
  );
  const parts = [
    ...shown.map((p) => ({ ...p, ink: ink(p.key) })),
    { ...together(rest), key: 'other', label: USAGE.others, ink: 'var(--series-other)' },
  ].filter((p) => p.share > 0);
  return (
    <div className="mt-4 grid gap-2">
      <WholeBar label={USAGE.byModel} parts={parts} className="h-2.5" />
      <ul className="flex h-4 flex-wrap gap-x-4 overflow-hidden text-xs phone:h-[1.125rem]">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-1.5 whitespace-nowrap">
            <Key ink={p.ink} className="size-2" />
            <span>{p.label}</span>
            <span className="text-muted-foreground tabular-nums">{percentOf(p.share)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Tiles({
  data,
  bars,
  cost,
  days,
}: {
  data: UsageHistoryResponse;
  bars: readonly Bar[];
  cost: boolean;
  days: number;
}) {
  const before = data.previous;
  const tokens = {
    figure: tokensShort(allTokens(data.total)),
    change: changeOf(allTokens(data.total), allTokens(before.total)),
  };
  const lead = cost
    ? { figure: costWords(data.total), change: changeOf(data.total.cost, before.total.cost) }
    : tokens;
  const of: Measure = cost ? 'cost' : 'tokens';
  const spark = sparkOf(bars, of);
  return (
    <div data-usage-answer="" className={cn(GRID, COLUMNS[cost ? 3 : 2])}>
      <div data-usage-tile={of} className={LEAD_TILE}>
        <div className="flex items-end gap-4">
          <div className="min-w-0 shrink-0">
            <Name of={of}>{cost ? USAGE.cost : USAGE.tokensTotal}</Name>
            <p
              data-usage-figure=""
              className="mt-1 whitespace-nowrap font-semibold text-3xl tracking-tight"
            >
              {lead.figure}
            </p>
            <ChangeLine change={lead.change} days={days} />
          </div>
          {spark && <Spark values={spark} ink={INK[of]} className="ml-auto h-14 w-2/5 max-w-60" />}
        </div>
        <Models data={data} cost={cost} />
      </div>
      <div className={SMALL}>
        {cost && <Tile of="tokens" name={USAGE.tokensTotal} days={days} bars={bars} {...tokens} />}
        <Tile
          of="sessions"
          name={USAGE.sessionsTotal}
          figure={data.sessions === null ? '–' : data.sessions.toLocaleString('en-US')}
          change={
            data.sessions === null || before.sessions === null
              ? null
              : changeOf(data.sessions, before.sessions)
          }
          days={days}
          bars={bars}
          note={data.sessions === null ? USAGE.keptFrom(data.sessionsFrom) : undefined}
        />
        <Tile
          of="work"
          name={USAGE.workTotal}
          figure={duration(data.total.workMs)}
          change={changeOf(data.total.workMs, before.total.workMs)}
          days={days}
          bars={bars}
          note={USAGE.workNote}
        />
      </div>
    </div>
  );
}

/** The tiles' places while the answer comes: the names stand, the figures are grey. */
export function TilesLoading({ cost }: { cost: boolean }) {
  const small: readonly Measure[] = cost ? ['tokens', 'sessions', 'work'] : ['sessions', 'work'];
  const names: Record<Measure, string> = {
    cost: USAGE.cost,
    tokens: USAGE.tokensTotal,
    sessions: USAGE.sessionsTotal,
    work: USAGE.workTotal,
  };
  return (
    <div className={cn(GRID, COLUMNS[cost ? 3 : 2])}>
      <div className={cn(LEAD_TILE, 'min-h-36')}>
        <Name of={cost ? 'cost' : 'tokens'}>{names[cost ? 'cost' : 'tokens']}</Name>
        <Skeleton className="mt-2 h-8 w-32" />
        <Skeleton className="mt-auto h-2.5 w-full rounded-full" />
      </div>
      <div className={SMALL}>
        {small.map((of) => (
          <div key={of} className={cn(TILE, 'min-h-14')}>
            <div className="w-28 shrink-0 @min-[30rem]/usage:w-auto">
              <Name of={of}>{names[of]}</Name>
            </div>
            <Skeleton className="order-3 h-6 w-16 max-w-full @min-[30rem]/usage:order-none @min-[30rem]/usage:mt-2" />
            <Skeleton className="order-2 h-6 min-w-0 flex-1 @min-[30rem]/usage:mt-auto @min-[30rem]/usage:flex-none" />
          </div>
        ))}
      </div>
    </div>
  );
}
