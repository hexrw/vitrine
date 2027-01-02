// A longer range day by day: a calendar whose days are darker the more they used (`--amount-*`), a
// month's as a page of a calendar with its numbers, a longer one's as a strip of weeks. A day leads
// to its own page. What the colour says stands in words on each day, and in the key under it.
import { weekdayText } from '@shared/time-format';
import type { UsageHistoryResponse } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { formatDate, language, timePrefsNow } from '@/lib/format';
import { weekStart } from '@/lib/format-when';
import { USAGE } from '@/lib/glossary-usage';
import { type CalendarDay, calendarOf } from '@/lib/usage-view';
import { cn } from '@/lib/utils';

/** More weeks than this are a strip: seven days down, a column a week. */
const MONTH_WEEKS = 7;

const noon = (day: string) => new Date(`${day}T12:00:00`).getTime();
const longDay = (day: string) => formatDate(noon(day), { weekday: true, year: 'never' });
const monthOf = (day: string) =>
  new Date(noon(day)).toLocaleDateString(language(), { month: 'short' });

const ground = (step: CalendarDay['step']) =>
  step === 0
    ? { background: 'var(--fill)', color: 'var(--muted-foreground)' }
    : { background: `var(--amount-${step})`, color: `var(--amount-${step}-ink)` };

export function CalendarCard({
  data,
  cost,
  format,
}: {
  data: UsageHistoryResponse;
  cost: boolean;
  format: (value: number) => string;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const starts = weekStart();
  const calendar = calendarOf(data, cost, starts);
  const weeks = calendar?.weeks.length ?? 0;
  // A long strip opens at its end, the days just gone.
  useEffect(() => {
    if (strip.current && weeks > 0) strip.current.scrollLeft = strip.current.scrollWidth;
  }, [weeks]);
  if (!calendar) return null;
  const month = weeks <= MONTH_WEEKS;
  const days = calendar.weeks.flat();
  const busiest = days.find((d) => d?.value === calendar.most);
  const cell = (d: CalendarDay | null, i: number) =>
    d ? (
      <Link
        key={d.day}
        to="/days"
        search={{ day: d.day }}
        // A strip's days are for the eye and the pointer: the chart and the table have them by key.
        tabIndex={month ? undefined : -1}
        data-usage-day={d.day}
        data-step={d.step}
        aria-label={USAGE.calendarDay(longDay(d.day), format(d.value), d.sessions)}
        title={USAGE.calendarDay(longDay(d.day), format(d.value), d.sessions)}
        className={cn(
          'outline-none ring-foreground/50 hover:ring-2 focus-visible:ring-2 focus-visible:ring-ring',
          month
            ? 'grid h-9 place-items-center rounded-md text-xs tabular-nums no-underline phone:h-11'
            : 'h-4 w-full rounded-[4px]',
        )}
        style={ground(d.step)}
      >
        {month && Number(d.day.slice(8))}
      </Link>
    ) : (
      <span key={`none-${i}`} className={month ? 'h-9 phone:h-11' : 'h-4'} />
    );
  return (
    <section aria-labelledby="usage-calendar" className="card min-w-0 p-3 @min-[40rem]/usage:p-4">
      <h2 id="usage-calendar" className="font-semibold text-sm">
        {USAGE.calendarTitle}
      </h2>
      {month ? (
        <div className="mt-3 grid grid-cols-7 gap-1">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <span key={i} aria-hidden="true" className="text-center text-muted-foreground text-xs">
              {weekdayText((starts + i) % 7, timePrefsNow(), language())}
            </span>
          ))}
          {days.map(cell)}
        </div>
      ) : (
        <div ref={strip} className="mt-3 overflow-x-auto p-0.5">
          {/* As wide as the card; a year's weeks keep a width to press, and scroll. */}
          <div
            className="grid w-full min-w-max gap-[3px]"
            style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0.875rem, 1fr))` }}
          >
            {calendar.weeks.map((week, i) => {
              const first = week.find((d) => d !== null);
              // The first month's name only where the next one's leaves it the room.
              const next = calendar.weeks[1]?.some((d) => d?.day.endsWith('-01'));
              const begins =
                week.find((d) => d?.day.endsWith('-01')) ?? (i === 0 && !next ? first : null);
              return (
                <div key={first?.day} className="relative grid gap-[3px] pt-5">
                  {begins && (
                    <span className="absolute top-0 left-0 whitespace-nowrap text-muted-foreground text-xs">
                      {monthOf(begins.day)}
                    </span>
                  )}
                  {week.map(cell)}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-muted-foreground text-xs">
        {busiest && <p>{USAGE.calendarMost(longDay(busiest.day), format(calendar.most))}</p>}
        <p aria-hidden="true" className="flex items-center gap-1">
          <span className="mr-1">{USAGE.calendarLess}</span>
          {([0, 1, 2, 3, 4] as const).map((step) => (
            <span
              key={step}
              className="size-3 rounded-[3px]"
              style={{ background: ground(step).background }}
            />
          ))}
          <span className="ml-1">{USAGE.calendarMore}</span>
        </p>
      </div>
    </section>
  );
}
