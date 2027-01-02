// The centre of the Usage page: what each day or week went to, as stacked columns, and beside them
// the same parts as a list, most first, in the same colours. The list is the chart's key: a press
// on a part draws only it, a second one all again. Today alone is one bar split into its parts, not
// a chart of one column.
import type { SpendGroup, UsageHistoryResponse } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { loadSpendChart } from '@/lazy';
import { USAGE } from '@/lib/glossary-usage';
import type { UsageSplit } from '@/lib/route-search';
import { modelName } from '@/lib/usage';
import { type Bar, money, percentOf, tokensShort } from '@/lib/usage-history';
import { averageOf, type Part, partsOf, stacksOf, together } from '@/lib/usage-view';
import { cn } from '@/lib/utils';
import { Chips } from '../session/insights/parts';
import { inksOf } from './colours';
import { Key, ShareBar, WholeBar } from './share-bar';
import type { SpendSeries } from './spend-chart';
import { NothingDrawn } from './unpriced-note';

const SpendChart = lazy(loadSpendChart);

const SPLIT_KEYS: readonly UsageSplit[] = ['project', 'model', 'kind'];
const OTHER = 'var(--series-other)';

/** The groups a split has, and how each is named. */
export function splitOf(data: UsageHistoryResponse, split: UsageSplit): readonly SpendGroup[] {
  return split === 'project' ? data.byProject : split === 'model' ? data.byModel : data.byKind;
}
export function splitName(split: UsageSplit, g: Pick<SpendGroup, 'key' | 'label'>): string {
  if (split === 'project') return g.key ? (g.label ?? g.key) : USAGE.noProject;
  if (split === 'model') return g.label ?? modelName(g.key);
  return g.key === '' ? USAGE.ownKind : g.key;
}

/** A part's name, its figure and its share as a bar in its colour. */
function PartFace({
  label,
  ink,
  bar,
  share,
  tokens,
  cost,
  quiet = false,
  mark,
}: {
  label: string;
  ink: string;
  /** Against the largest part, 0 to 1. */
  bar: number;
  share: number;
  tokens: number;
  /** Null with cost turned off: the tokens are the figure then. */
  cost: number | null;
  /** Another part is pressed: this one is not drawn. */
  quiet?: boolean;
  mark?: ReactNode;
}) {
  return (
    <span className={cn('grid w-full gap-1 transition-opacity', quiet && 'opacity-45')}>
      <span className="flex min-w-0 items-center gap-2">
        {mark ?? <Key ink={ink} />}
        <span className="min-w-0 truncate" title={label}>
          {label}
        </span>
        <span className="ml-auto shrink-0 font-semibold tabular-nums">
          {cost === null ? tokensShort(tokens) : money(cost)}
        </span>
      </span>
      <span className="flex items-center gap-3 pl-[1.125rem]">
        <ShareBar share={bar} ink={quiet ? OTHER : ink} className="min-w-0 flex-1" />
        <span className="w-20 shrink-0 whitespace-nowrap text-right text-muted-foreground text-xs tabular-nums">
          {percentOf(share)}
          {cost !== null && ` · ${tokensShort(tokens)}`}
        </span>
      </span>
    </span>
  );
}

const ROW =
  'flex w-full min-w-0 items-center rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-12';

/** A part's place; a project's keeps the same room at its right, with its link or without one. */
const PART = 'grid min-w-0 items-center gap-0.5';
const PART_LINKED =
  'grid-cols-[minmax(0,1fr)_1.5rem] pointer-coarse:grid-cols-[minmax(0,1fr)_2.75rem]';

/** The parts, most first: the chart's key and its figures. */
function PartList({
  split,
  shown,
  rest,
  ink,
  cost,
  only,
  onOnly,
}: {
  split: UsageSplit;
  shown: readonly Part[];
  rest: readonly Part[];
  ink: (key: string) => string;
  cost: boolean;
  only: ReadonlySet<string>;
  onOnly: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const others = together(rest);
  const most = Math.max(...shown.map((p) => p.value), others.value);
  const face = (p: Pick<Part, 'value' | 'share' | 'tokens'> & { cost: number }) => ({
    bar: most > 0 ? p.value / most : 0,
    share: p.share,
    tokens: p.tokens,
    cost: cost ? p.cost : null,
  });
  const openProject = (p: Part) =>
    split === 'project' && p.key ? (
      <Button
        asChild
        variant="ghost"
        size="icon-xs"
        className="text-muted-foreground pointer-coarse:size-11"
      >
        <Link
          to="/p/$id"
          params={{ id: p.key }}
          aria-label={USAGE.openPart(p.label)}
          title={USAGE.openPart(p.label)}
        >
          <ArrowUpRight aria-hidden="true" />
        </Link>
      </Button>
    ) : null;
  return (
    <ul data-usage-parts={split} className="grid content-start gap-0.5">
      {shown.map((p) => (
        <li key={p.key || '-'} className={cn(PART, split === 'project' && PART_LINKED)}>
          <button
            type="button"
            aria-pressed={only.has(p.key)}
            title={USAGE.onlyThis}
            onClick={() => onOnly(p.key)}
            className={cn(ROW, only.has(p.key) && 'bg-fill')}
          >
            <PartFace
              label={p.label}
              ink={ink(p.key)}
              quiet={only.size > 0 && !only.has(p.key)}
              {...face(p)}
            />
          </button>
          {openProject(p)}
        </li>
      ))}
      {rest.length > 0 && (
        <li className="min-w-0">
          <div className={cn(PART, split === 'project' && PART_LINKED)}>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className={ROW}
            >
              <PartFace
                label={USAGE.moreParts(rest.length)}
                ink={OTHER}
                quiet={only.size > 0}
                mark={
                  <ChevronRight
                    aria-hidden="true"
                    className={cn(
                      '-mx-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
                      open && 'rotate-90',
                    )}
                  />
                }
                {...face({ ...others, cost: rest.reduce((sum, p) => sum + p.cost, 0) })}
              />
            </button>
          </div>
          {open && (
            <ul className="grid">
              {rest.map((p) => (
                <li key={p.key || '-'} className={cn(PART, split === 'project' && PART_LINKED)}>
                  <span className="flex min-h-8 min-w-0 flex-1 items-center gap-2 pr-2 pl-[1.625rem] text-sm">
                    <span className="min-w-0 truncate" title={p.label}>
                      {p.label}
                    </span>
                    <span className="ml-auto shrink-0 tabular-nums">
                      {cost ? money(p.cost) : tokensShort(p.tokens)}
                    </span>
                  </span>
                  {openProject(p)}
                </li>
              ))}
            </ul>
          )}
        </li>
      )}
    </ul>
  );
}

export function ReportCard({
  data,
  bars,
  titles,
  split,
  cost,
  weekly,
  format,
  onSplit,
}: {
  data: UsageHistoryResponse;
  bars: readonly Bar[];
  /** Each column's name, long for the tooltip and short for the axis. */
  titles: readonly { title: string; label: string }[];
  split: UsageSplit;
  cost: boolean;
  weekly: boolean;
  format: (value: number) => string;
  onSplit: (split: UsageSplit) => void;
}) {
  const [pressed, setPressed] = useState<{ split: UsageSplit; keys: ReadonlySet<string> }>({
    split,
    keys: new Set(),
  });
  const { shown, rest } = partsOf(splitOf(data, split), cost, (g) => splitName(split, g));
  const keys = shown.map((p) => p.key);
  const ink = inksOf(split, keys);
  // A press holds for its split, and for what the range still has.
  const only = new Set(
    pressed.split === split ? [...pressed.keys].filter((k) => keys.includes(k)) : [],
  );
  const toggle = (key: string) => {
    const next = new Set(only);
    if (!next.delete(key)) next.add(key);
    setPressed({ split, keys: next });
  };
  const stacks = stacksOf(bars, split, keys, cost);
  const series: SpendSeries[] = shown
    .map((p, at) => ({ key: p.key || '-', label: p.label, ink: ink(p.key), at, its: p.key }))
    .filter((s) => only.size === 0 || only.has(s.its));
  if (only.size === 0 && stacks.some((s) => s.other > 0)) {
    series.push({ key: 'other', label: USAGE.others, ink: OTHER, at: null });
  }
  const average = only.size === 0 ? averageOf(bars, cost) : null;
  const tick = (n: number) =>
    cost ? `$${Number.isInteger(n) ? n : n.toFixed(n < 0.1 ? 3 : 2)}` : tokensShort(n);
  const day = bars.length === 1;
  const what = `${cost ? USAGE.cost : USAGE.tokensTotal}${day ? '' : ` ${(weekly ? USAGE.perWeek : USAGE.perDay).toLowerCase()}`}`;
  return (
    <section
      aria-labelledby="usage-chart"
      className="card @container/report min-w-0 p-3 @min-[40rem]/usage:p-4"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 id="usage-chart" className="font-semibold text-sm">
          {USAGE.chartLabel(what)}
          <span className="sr-only"> {USAGE.splits[split]}</span>
        </h2>
        <Chips
          label={USAGE.splitTitle}
          value={split}
          options={SPLIT_KEYS.map((s) => ({ value: s, label: USAGE.splits[s] }))}
          onChange={onSplit}
        />
        {only.size > 0 ? (
          <Button
            variant="ghost"
            size="xs"
            className="ml-auto pointer-coarse:h-11"
            onClick={() => setPressed({ split, keys: new Set() })}
          >
            {USAGE.showAll}
          </Button>
        ) : (
          average !== null && (
            <p className="flex items-center gap-2 text-muted-foreground text-xs @min-[30rem]/report:ml-auto">
              <span
                aria-hidden="true"
                className="w-5 border-foreground/55 border-t border-dashed"
              />
              {USAGE.average(format(average))}
            </p>
          )
        )}
      </div>
      {shown.length === 0 ? (
        <NothingDrawn data={data} cost={cost} className="py-6 text-center" />
      ) : (
        <div
          className={cn(
            'mt-3 grid gap-x-6 gap-y-3',
            !day && '@min-[44rem]/report:grid-cols-[17rem_minmax(0,1fr)]',
            !day && '@min-[64rem]/report:grid-cols-[20rem_minmax(0,1fr)]',
          )}
        >
          {day ? (
            <WholeBar
              label={what}
              className="h-7 rounded-lg"
              parts={[
                ...shown.map((p) => ({ ...p, ink: ink(p.key) })),
                { ...together(rest), key: 'other', label: USAGE.others, ink: OTHER },
              ]}
            />
          ) : (
            // Its height is the list's beside it, and its own where it stands alone.
            <div className="relative h-56 @min-[44rem]/report:order-2 @min-[44rem]/report:h-auto @min-[44rem]/report:min-h-60">
              <div className="absolute inset-0">
                <Suspense fallback={<Skeleton className="size-full" />}>
                  <SpendChart
                    bars={stacks.map((s, i) => ({
                      ...s,
                      title: titles[i]?.title ?? '',
                      label: titles[i]?.label ?? '',
                    }))}
                    series={series}
                    average={average}
                    format={format}
                    tick={tick}
                    labelledBy="usage-chart"
                  />
                </Suspense>
              </div>
            </div>
          )}
          <PartList
            key={split}
            split={split}
            shown={shown}
            rest={rest}
            ink={ink}
            cost={cost}
            only={only}
            onOnly={toggle}
          />
        </div>
      )}
    </section>
  );
}
