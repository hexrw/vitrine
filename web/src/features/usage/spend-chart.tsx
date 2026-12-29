// The Usage page's chart: what each day (or week) cost at list price, or its tokens, a column each,
// the sessions' own conversations with their subagents on top. recharts through the shadcn chart,
// loaded on its own. One hue: grey for the days gone, the accent for the one that runs now; the
// subagents are the lighter part of a column, told by its place and its shade, never by a colour.
import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from 'recharts';
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';

export interface SpendBar {
  /** "Thu 3 Dec" or "Week of 30 Nov", for the tooltip. */
  title: string;
  /** "3 Dec": the axis label. */
  label: string;
  own: number;
  subagents: number;
  /** Today's, or this week's: the column that still grows. */
  now: boolean;
}

const titleOf = (bar: unknown): string =>
  bar && typeof bar === 'object' && 'title' in bar && typeof bar.title === 'string'
    ? bar.title
    : '';

/** The axes' words in the muted ink: the library's own grey is 2.96:1 on a dark card. */
const TICK = { fill: 'var(--muted-foreground)' } as const;

const lighter = (color: string) => `color-mix(in oklab, ${color} 45%, var(--background))`;
const PAST = { own: 'var(--mark-quiet)', subagents: lighter('var(--mark-quiet)') } as const;
const NOW = { own: 'var(--ring)', subagents: lighter('var(--ring)') } as const;

const shades = (bars: readonly SpendBar[], part: 'own' | 'subagents') =>
  bars.map((b) => <Cell key={b.title} fill={(b.now ? NOW : PAST)[part]} />);

export default function SpendChart({
  bars,
  names,
  format,
  tick,
  labelledBy,
}: {
  bars: readonly SpendBar[];
  names: { own: string; subagents: string };
  format: (value: number) => string;
  tick: (value: number) => string;
  /** The id of the chart's heading: its name, where its axis labels would be read otherwise. */
  labelledBy: string;
}): ReactNode {
  const config = {
    own: { label: names.own, color: PAST.own },
    subagents: { label: names.subagents, color: PAST.subagents },
  } satisfies ChartConfig;
  return (
    // The chart takes the keys (the arrows move along the days): its focus shows, as everywhere.
    <ChartContainer
      config={config}
      className="aspect-auto h-50 w-full [&_.recharts-surface:focus-visible]:rounded-md [&_.recharts-surface:focus-visible]:outline-2 [&_.recharts-surface:focus-visible]:outline-ring [&_.recharts-surface:focus-visible]:outline-solid"
    >
      <BarChart
        aria-labelledby={labelledBy}
        data={[...bars]}
        margin={{ top: 8, right: 4, bottom: 0, left: 4 }}
        barCategoryGap="22%"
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
          width={56}
          tick={TICK}
          tickLine={false}
          axisLine={false}
          tickMargin={6}
          tickCount={5}
          tickFormatter={(value: number) => tick(value)}
        />
        <ChartTooltip
          cursor={{ fill: 'var(--fill)' }}
          content={
            <ChartTooltipContent
              indicator="dot"
              labelFormatter={(_label: ReactNode, payload: ReadonlyArray<{ payload?: unknown }>) =>
                titleOf(payload[0]?.payload)
              }
              formatter={(value: unknown, name: unknown) => (
                <span className="flex w-full items-baseline justify-between gap-4">
                  <span className="text-muted-foreground">
                    {name === 'subagents' ? names.subagents : names.own}
                  </span>
                  <span className="font-mono tabular-nums">{format(Number(value))}</span>
                </span>
              )}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar
          dataKey="own"
          stackId="spend"
          fill="var(--color-own)"
          stroke="var(--background)"
          strokeWidth={2}
          maxBarSize={28}
        >
          {shades(bars, 'own')}
        </Bar>
        <Bar
          dataKey="subagents"
          stackId="spend"
          fill="var(--color-subagents)"
          stroke="var(--background)"
          strokeWidth={2}
          radius={[2, 2, 0, 0]}
          maxBarSize={28}
        >
          {shades(bars, 'subagents')}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
