import type { TimePrefs } from '@shared/time-format';
import { type KeyboardEvent, useEffect, useRef } from 'react';
import {
  type CalendarDay,
  type CalendarItem,
  dayOf,
  fitLines,
  itemsOnDay,
  monthGrid,
  moveFocus,
  weekdayNames,
} from '@/lib/calendar';
import { dayLabel } from '@/lib/format-when';
import { CALENDAR } from '@/lib/glossary-reminders';
import { cn } from '@/lib/utils';
import { CalendarEntry, entryTone } from './calendar-entry';

/** How many lines a day shows before "+3 more". */
const LINES = 3;

/**
 * The month: its weeks from the week's first day, each day with its entries as short lines (dots
 * on a phone), "+3 more" opening that day, today marked, the neighbouring months' days dimmed. A
 * day is a button under its entries: the arrow keys move the day in focus (into the next month
 * too), Enter or a click makes a new entry on it (on a phone a day with entries opens that day).
 */
export function MonthView({
  anchor,
  now,
  items,
  weekStart,
  narrow,
  prefs,
  locale,
  title,
  onFocusDay,
  onNew,
  onOpen,
  onOpenDay,
}: {
  anchor: number;
  now: number;
  items: readonly CalendarItem[];
  weekStart: 0 | 1;
  narrow: boolean;
  prefs: TimePrefs;
  locale: string;
  title: string;
  onFocusDay: (day: number) => void;
  onNew: (day: CalendarDay) => void;
  onOpen: (item: CalendarItem) => void;
  onOpenDay: (day: CalendarDay) => void;
}) {
  const a = new Date(anchor);
  const weeks = monthGrid(a.getFullYear(), a.getMonth(), weekStart);
  const focusKey = dayOf(anchor).key;
  const todayKey = dayOf(now).key;
  const grid = useRef<HTMLElement>(null);
  const moved = useRef(false);

  // After an arrow key, focus follows the day, also into the next month's grid.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the focused day changes
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>('[data-focus="true"]')?.focus();
  }, [focusKey]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const next = moveFocus({ day: anchor, slot: 0 }, event.key, 'month', weekStart);
    if (!next) return;
    event.preventDefault();
    moved.current = true;
    onFocusDay(next.day);
  };

  return (
    <section
      ref={grid}
      aria-label={title}
      className="overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]"
      data-calendar-month=""
    >
      <div className="grid grid-cols-7 border-b" aria-hidden="true">
        {weekdayNames(weekStart, prefs, locale).map((name) => (
          <div
            key={name}
            className="px-2 py-1.5 font-medium text-muted-foreground text-xs max-sm:text-center"
          >
            {name}
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0]?.key} className="grid grid-cols-7 border-b last:border-b-0">
          {week.map((day) => {
            const list = itemsOnDay(items, day);
            const focused = day.key === focusKey;
            const today = day.key === todayKey;
            const { shown, more } = fitLines(list, LINES);
            const opensDay = narrow && list.length > 0;
            const label = `${dayLabel(day.start, now)}, ${CALENDAR.entries(list.length)}${
              opensDay ? '' : `. ${CALENDAR.newOn(dayLabel(day.start, now))}`
            }`;
            return (
              <div
                key={day.key}
                className={cn(
                  'relative flex min-h-16 min-w-0 flex-col gap-0.5 border-r p-1 pt-8 last:border-r-0 sm:min-h-28',
                  !day.inMonth && 'bg-muted/50',
                )}
                data-day={day.key}
                data-today={today || undefined}
              >
                <button
                  type="button"
                  tabIndex={focused ? 0 : -1}
                  aria-label={label}
                  aria-current={today ? 'date' : undefined}
                  data-focus={focused}
                  onKeyDown={onKeyDown}
                  onClick={() => (opensDay ? onOpenDay(day) : onNew(day))}
                  className="absolute inset-0 flex items-start p-1 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-sm:justify-center"
                >
                  <span
                    className={cn(
                      'inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums',
                      !day.inMonth && 'text-muted-foreground',
                      today && 'bg-primary font-semibold text-primary-foreground',
                    )}
                  >
                    {day.d}
                  </span>
                </button>
                {narrow ? (
                  list.length > 0 && (
                    <span
                      className="pointer-events-none relative flex items-center justify-center gap-0.5"
                      aria-hidden="true"
                    >
                      {list.slice(0, 3).map((item) => (
                        <span
                          key={item.id}
                          className={cn('size-1.5 rounded-full border', entryTone(item))}
                        />
                      ))}
                      {list.length > 3 && (
                        <span className="text-[0.625rem] text-muted-foreground leading-none">
                          +{list.length - 3}
                        </span>
                      )}
                    </span>
                  )
                ) : (
                  <>
                    {shown.map((item) => (
                      <CalendarEntry
                        key={item.id}
                        item={item}
                        now={now}
                        onOpen={onOpen}
                        tabIndex={focused ? 0 : -1}
                        className="relative"
                      />
                    ))}
                    {more > 0 && (
                      <button
                        type="button"
                        tabIndex={focused ? 0 : -1}
                        className="relative self-start rounded px-1.5 text-muted-foreground text-xs hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => onOpenDay(day)}
                      >
                        {CALENDAR.more(more)}
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}
