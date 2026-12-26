// The Usage page's chart: what each day (or week) cost at list price, or its tokens, the
// sessions' own conversations and their subagents stacked. recharts through the shadcn chart,
// loaded on its own. Two hues checked for colour blindness in both themes (dataviz validator):
// blue for the sessions, orange for the subagents, with a 2px gap between them.
import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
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
}

const titleOf = (bar: unknown): string =>
  bar && typeof bar === 'object' && 'title' in bar && typeof bar.title === 'string'
    ? bar.title
    : '';

/** The axes' words in the muted ink: the library's own grey is 2.96:1 on a dark card. */
const TICK = { fill: 'var(--muted-foreground)' } as const;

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
    own: { label: names.own, theme: { light: '#0071e3', dark: '#0a84ff' } },
    // Not orange: orange means waiting on you, everywhere in the app.
    subagents: { label: names.subagents, theme: { light: '#0f766e', dark: '#2dd4bf' } },
  } satisfies ChartConfig;
  return (
    // The chart takes the keys (the arrows move along the days): its focus shows, as everywhere.
    <ChartContainer
      config={config}
      className="aspect-auto h-60 w-full [&_.recharts-surface:focus-visible]:rounded-md [&_.recharts-surface:focus-visible]:outline-2 [&_.recharts-surface:focus-visible]:outline-ring [&_.recharts-surface:focus-visible]:outline-solid"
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
                  <span className="font-medium tabular-nums">{format(Number(value))}</span>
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
          stroke="var(--card)"
          strokeWidth={2}
          maxBarSize={28}
        />
        <Bar
          dataKey="subagents"
          stackId="spend"
          fill="var(--color-subagents)"
          stroke="var(--card)"
          strokeWidth={2}
          radius={[4, 4, 0, 0]}
          maxBarSize={28}
        />
      </BarChart>
    </ChartContainer>
  );
}
