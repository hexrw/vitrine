// The Usage page's chart: what each day (or week) cost at list price, or its tokens, a column each,
// split into the models, projects or kinds it went to, each in its own colour (lib/usage-colour.ts).
// Its key is the list beside it (report-card.tsx), which also chooses what is drawn. recharts
// through the shadcn chart, loaded on its own.
import type { ReactNode } from 'react';
import { Bar, BarChart, BarStack, CartesianGrid, ReferenceLine, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip } from '@/components/ui/chart';
import { USAGE } from '@/lib/glossary-usage';
import { type Stack, ticksUpTo } from '@/lib/usage-view';
import { Key } from './share-bar';

export interface SpendBar extends Stack {
  /** "Thu 3 Dec" or "Week of 30 Nov", for the tooltip. */
  title: string;
  /** "3 Dec", or "Today": the axis label. */
  label: string;
}

/** One colour of the columns; `at` is its place in a column's values, null for all others. */
export interface SpendSeries {
  key: string;
  label: string;
  ink: string;
  at: number | null;
}

/** The axes' words in the muted ink: the library's own grey is 2.96:1 on a dark card. */
const TICK = { fill: 'var(--muted-foreground)' } as const;

/** Whether the columns grow in: the app's own Reduce motion setting, else as the system asks. */
function grows(): boolean | 'auto' {
  const reduce = document.documentElement.dataset.motion;
  return reduce === 'on' ? false : reduce === 'off' ? true : 'auto';
}

const drawn = (bar: SpendBar, at: number | null): number =>
  at === null ? bar.other : (bar.values[at] ?? 0);

const isBar = (value: unknown): value is SpendBar =>
  typeof value === 'object' && value !== null && 'values' in value && 'title' in value;

/** A column's parts, as they stand in it from the top, and all it comes to. */
function Tip({
  bar,
  series,
  format,
}: {
  bar: SpendBar;
  series: readonly SpendSeries[];
  format: (value: number) => string;
}) {
  const parts = series
    .map((s) => ({ ...s, value: drawn(bar, s.at) }))
    .filter((p) => p.value > 0)
    .reverse();
  const sum = parts.reduce((all, p) => all + p.value, 0);
  return (
    <div className="grid min-w-44 max-w-72 gap-1.5 rounded-lg border bg-popover px-3 py-2 text-popover-foreground text-xs shadow-md">
      <p className="flex justify-between gap-4 font-semibold">
        <span>{bar.title}</span>
        <span className="tabular-nums">{format(sum)}</span>
      </p>
      {parts.map((p) => (
        <p key={p.key} className="flex min-w-0 items-center gap-2">
          <Key ink={p.ink} />
          <span className="min-w-0 truncate">{p.label}</span>
          <span className="ml-auto pl-3 tabular-nums">{format(p.value)}</span>
        </p>
      ))}
    </div>
  );
}

export default function SpendChart({
  bars,
  series,
  average,
  format,
  tick,
  labelledBy,
}: {
  bars: readonly SpendBar[];
  /** What is drawn, the first at the foot of a column. */
  series: readonly SpendSeries[];
  /** What a day used on average, as a line across. */
  average: number | null;
  format: (value: number) => string;
  tick: (value: number) => string;
  /** The id of the chart's heading: its name, where its axis labels would be read otherwise. */
  labelledBy: string;
}): ReactNode {
  const ticks = ticksUpTo(
    Math.max(0, ...bars.map((bar) => series.reduce((sum, s) => sum + drawn(bar, s.at), 0))),
  );
  return (
    // The chart takes the keys (the arrows move along the days): its focus shows, as everywhere.
    <ChartContainer
      config={{}}
      className="aspect-auto h-full w-full [&_.recharts-surface:focus-visible]:rounded-md [&_.recharts-surface:focus-visible]:outline-2 [&_.recharts-surface:focus-visible]:outline-ring [&_.recharts-surface:focus-visible]:outline-solid"
    >
      <BarChart
        aria-labelledby={labelledBy}
        data={[...bars]}
        margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
        barCategoryGap="20%"
      >
        <CartesianGrid vertical={false} strokeOpacity={0.9} />
        <XAxis
          dataKey="label"
          tick={TICK}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={18}
          interval="preserveStartEnd"
        />
        <YAxis
          width={52}
          tick={TICK}
          tickLine={false}
          axisLine={false}
          tickMargin={6}
          ticks={ticks}
          domain={[0, ticks.at(-1) ?? 0]}
          interval={0}
          tickFormatter={(value: number) => tick(value)}
        />
        <ChartTooltip
          cursor={{ fill: 'var(--fill)' }}
          content={({ active, payload }) => {
            const bar: unknown = payload?.[0]?.payload;
            return active && isBar(bar) ? <Tip bar={bar} series={series} format={format} /> : null;
          }}
        />
        <BarStack radius={[5, 5, 0, 0]}>
          {series.map((s) => (
            <Bar
              key={s.key}
              name={s.label || USAGE.others}
              dataKey={(bar: SpendBar) => drawn(bar, s.at)}
              fill={s.ink}
              stroke="var(--card)"
              strokeWidth={1}
              maxBarSize={60}
              isAnimationActive={grows()}
              animationDuration={420}
            />
          ))}
        </BarStack>
        {average !== null && (
          <ReferenceLine
            y={average}
            stroke="var(--foreground)"
            strokeOpacity={0.55}
            strokeDasharray="4 4"
          />
        )}
      </BarChart>
    </ChartContainer>
  );
}
