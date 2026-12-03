// The usage page's chart: recharts through the shadcn chart, loaded on its own.
import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';

export interface DayBar {
  day: string;
  /** "3 Dec": the axis label. */
  label: string;
  value: number;
}

/** The day a hovered bar stands for, read from the bar's own data. */
function dayOf(bar: unknown): string {
  return bar && typeof bar === 'object' && 'day' in bar && typeof bar.day === 'string'
    ? bar.day
    : '';
}

/**
 * One measure per day as columns in the accent: square at the baseline, a
 * small rounded end, a hairline grid, the value on hover. Days without
 * activity stay as gaps at zero.
 */
export default function UsageChart({
  bars,
  name,
  format,
  tick,
}: {
  bars: readonly DayBar[];
  /** What is measured, for the tooltip: "Tokens out". */
  name: string;
  /** A value as the tooltip prints it. */
  format: (value: number) => string;
  /** A value as the axis prints it. */
  tick: (value: number) => string;
}): ReactNode {
  const config = { value: { label: name, color: 'var(--primary)' } } satisfies ChartConfig;
  return (
    <ChartContainer config={config} className="aspect-auto h-56 w-full">
      <BarChart
        data={[...bars]}
        margin={{ top: 8, right: 4, bottom: 0, left: 4 }}
        barCategoryGap="22%"
      >
        <CartesianGrid vertical={false} strokeOpacity={0.9} />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={18}
          interval="preserveStartEnd"
        />
        <YAxis
          width={52}
          tickLine={false}
          axisLine={false}
          tickMargin={6}
          allowDecimals={false}
          tickCount={5}
          tickFormatter={(value: number) => tick(value)}
        />
        <ChartTooltip
          cursor={{ fill: 'var(--fill)' }}
          content={
            <ChartTooltipContent
              indicator="dot"
              labelFormatter={(_label: ReactNode, payload: ReadonlyArray<{ payload?: unknown }>) =>
                dayOf(payload[0]?.payload)
              }
              formatter={(value: unknown) => (
                <span className="flex w-full items-baseline justify-between gap-4">
                  <span className="text-muted-foreground">{name}</span>
                  <span className="font-medium tabular-nums">{format(Number(value))}</span>
                </span>
              )}
            />
          }
        />
        <Bar dataKey="value" fill="var(--color-value)" radius={[4, 4, 0, 0]} maxBarSize={24} />
      </BarChart>
    </ChartContainer>
  );
}
