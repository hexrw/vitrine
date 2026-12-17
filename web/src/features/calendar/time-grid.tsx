import { type KeyboardEvent, useEffect, useRef } from 'react';
import {
  type CalendarDay,
  type CalendarItem,
  dayOf,
  type GridView,
  moveFocus,
  placeBand,
  placeDay,
  SLOTS,
  scrollMinute,
  slotTime,
} from '@/lib/calendar';
import { clockTime } from '@/lib/format';
import { dayLabel } from '@/lib/format-when';
import { CALENDAR } from '@/lib/glossary-reminders';
import { cn } from '@/lib/utils';
import { CalendarEntry } from './calendar-entry';

const HOUR_PX = 48;
const SLOT_PX = HOUR_PX / 2;
const GRID_HEIGHT = 24 * HOUR_PX;
const px = (minutes: number) => (minutes / 60) * HOUR_PX;
/** The hour lines the gutter labels: 1:00 to 23:00. */
const HOURS = Array.from({ length: 23 }, (_, i) => i);
const SLOT_LIST = Array.from({ length: SLOTS }, (_, i) => i);

/**
 * The week and the day: an all-day band on top, then a time grid of half hours with the entries
 * placed by start and length, those that overlap side by side, and the current time as a line.
 * It opens scrolled to now or the first entry. The arrow keys move the half hour in focus, Enter
 * or a click on an empty slot makes a new entry at its time.
 */
export function TimeGrid({
  view,
  days,
  anchor,
  slot,
  now,
  items,
  weekStart,
  title,
  onFocus,
  onNew,
  onNewAllDay,
  onOpen,
  onOpenDay,
}: {
  view: Exclude<GridView, 'month'>;
  days: readonly CalendarDay[];
  anchor: number;
  slot: number;
  now: number;
  items: readonly CalendarItem[];
  weekStart: 0 | 1;
  title: string;
  onFocus: (day: number, slot: number) => void;
  onNew: (at: number) => void;
  onNewAllDay: (day: CalendarDay) => void;
  onOpen: (item: CalendarItem) => void;
  onOpenDay: (day: CalendarDay) => void;
}) {
  const focusKey = dayOf(anchor).key;
  const todayKey = dayOf(now).key;
  const body = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const columns = days.map((day) => ({ day, placed: placeDay(items, day) }));
  const band = placeBand(items, days);
  const cols = `3.5rem repeat(${days.length}, minmax(0, 1fr))`;
  const first = days[0];
  const slotTimes = first
    ? Array.from({ length: SLOTS }, (_, i) => clockTime(slotTime(first, i)))
    : [];

  // Opens scrolled to now when today shows, else to the first entry.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the days shown change
  useEffect(() => {
    if (!body.current) return;
    body.current.scrollTop = px(
      scrollMinute(
        columns.flatMap((c) => c.placed),
        days,
        Date.now(),
      ),
    );
  }, [view, first?.key, days.length]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the focused slot changes
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    body.current?.querySelector<HTMLElement>('[data-focus="true"]')?.focus();
  }, [focusKey, slot]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const next = moveFocus({ day: dayOf(anchor).start, slot }, event.key, view, weekStart);
    if (!next) return;
    event.preventDefault();
    moved.current = true;
    onFocus(next.day, next.slot);
  };

  const nowDate = new Date(now);
  const nowMinute = nowDate.getHours() * 60 + nowDate.getMinutes();

  return (
    <div
      className="overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]"
      data-calendar-grid={view}
    >
      <div className="grid border-b" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((day) => (
          <button
            key={day.key}
            type="button"
            disabled={view === 'day'}
            onClick={() => onOpenDay(day)}
            className="flex min-w-0 items-center justify-center gap-1.5 border-l px-1 py-1.5 text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:hover:text-muted-foreground"
          >
            <span className="truncate">{dayLabel(day.start, now)}</span>
            {day.key === todayKey && (
              <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
            )}
          </button>
        ))}
      </div>
      <div
        className="grid border-b"
        style={{
          gridTemplateColumns: cols,
          gridTemplateRows: `repeat(${Math.max(1, band.rows)}, minmax(1.5rem, auto))`,
        }}
        data-calendar-band=""
      >
        <div
          className="flex items-center justify-end pr-1.5 text-[0.625rem] text-muted-foreground"
          style={{ gridColumn: 1, gridRow: `1 / span ${Math.max(1, band.rows)}` }}
        >
          {CALENDAR.allDay}
        </div>
        {days.map((day, i) => (
          <button
            key={day.key}
            type="button"
            tabIndex={-1}
            aria-label={CALENDAR.newAllDay(dayLabel(day.start, now))}
            onClick={() => onNewAllDay(day)}
            className="border-l hover:bg-accent/50"
            style={{ gridColumn: i + 2, gridRow: `1 / span ${Math.max(1, band.rows)}` }}
          />
        ))}
        {band.placed.map((p) => (
          <CalendarEntry
            key={p.item.id}
            item={p.item}
            now={now}
            onOpen={onOpen}
            className={cn(
              'z-10 m-0.5 self-center',
              p.startsBefore && 'rounded-l-none',
              p.endsAfter && 'rounded-r-none',
            )}
            style={{ gridColumn: `${p.startCol + 2} / span ${p.span}`, gridRow: p.row + 1 }}
          />
        ))}
      </div>
      <div ref={body} className="relative max-h-[calc(100dvh-15rem)] min-h-64 overflow-y-auto">
        <div className="grid" style={{ gridTemplateColumns: cols, height: GRID_HEIGHT }}>
          <div className="relative" aria-hidden="true">
            {HOURS.map((h) => (
              <span
                key={h}
                className="absolute right-1.5 -translate-y-1/2 text-[0.625rem] text-muted-foreground tabular-nums"
                style={{ top: (h + 1) * HOUR_PX }}
              >
                {slotTimes[(h + 1) * 2]}
              </span>
            ))}
          </div>
          {columns.map(({ day, placed }) => {
            const label = dayLabel(day.start, now);
            return (
              <section
                key={day.key}
                aria-label={`${title}: ${label}`}
                className="relative border-l"
              >
                {SLOT_LIST.map((i) => {
                  const focused = day.key === focusKey && i === slot;
                  return (
                    <button
                      key={i}
                      type="button"
                      tabIndex={focused ? 0 : -1}
                      aria-label={CALENDAR.newAt(`${label} ${slotTimes[i] ?? ''}`)}
                      data-slot={i}
                      data-focus={focused}
                      onClick={() => onNew(slotTime(day, i))}
                      onKeyDown={onKeyDown}
                      className={cn(
                        'block w-full outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                        i % 2 === 0 && i > 0 && 'border-t',
                        i % 2 === 1 && 'border-t border-dashed border-border/50',
                      )}
                      style={{ height: SLOT_PX }}
                    />
                  );
                })}
                {placed.map((p) => (
                  <CalendarEntry
                    key={p.item.id}
                    item={p.item}
                    now={now}
                    onOpen={onOpen}
                    block
                    showTime={p.height >= 40}
                    className={cn(
                      'absolute z-10 shadow-xs',
                      p.startsBefore && 'rounded-t-none',
                      p.endsAfter && 'rounded-b-none',
                    )}
                    style={{
                      top: px(p.top),
                      height: Math.max(px(p.height) - 1, 18),
                      left: `calc(${(p.col / p.cols) * 100}% + 2px)`,
                      width: `calc(${100 / p.cols}% - 4px)`,
                    }}
                  />
                ))}
                {day.key === todayKey && (
                  <div
                    className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
                    style={{ top: px(nowMinute) }}
                    data-calendar-now=""
                  >
                    <span className="-ml-1 size-2 rounded-full bg-destructive" aria-hidden="true" />
                    <span className="h-0.5 flex-1 bg-destructive" aria-hidden="true" />
                    <span className="sr-only">{CALENDAR.now}</span>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
