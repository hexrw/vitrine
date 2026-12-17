import { AlarmClock, Repeat } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { CalendarItem } from '@/lib/calendar';
import { clockTime } from '@/lib/format';
import { whenLabel } from '@/lib/format-when';
import { CALENDAR, REMINDERS } from '@/lib/glossary-reminders';
import { cn } from '@/lib/utils';

/** The tint of an entry by its layer and kind; text stays the foreground, so it reads at 4.5:1. */
export function entryTone(item: CalendarItem): string {
  if (item.overdue || item.failed) return 'border-destructive bg-destructive/15';
  if (item.layer === 'routineRuns') return 'border-chart-3 bg-chart-3/20';
  if (item.layer === 'wakeUps') return 'border-chart-4 bg-chart-4/20';
  if (item.layer === 'expiry') return 'border-muted-foreground/50 bg-muted';
  if (item.ref.kind === 'reminder' && item.ref.entry.kind === 'event') {
    return 'border-chart-2 bg-chart-2/20';
  }
  return 'border-primary bg-primary/12';
}

/** What a screen reader hears for an entry: what it is, its title, when, overdue or repeating. */
export function entryLabel(item: CalendarItem, now: number): string {
  const what =
    item.layer === 'wakeUps'
      ? CALENDAR.wakes(item.title)
      : item.layer === 'expiry'
        ? CALENDAR.expires(item.title)
        : item.layer === 'routineRuns'
          ? CALENDAR.routineRun(item.title)
          : `${item.ref.kind === 'reminder' ? REMINDERS.kinds[item.ref.entry.kind] : ''}: ${item.title}`;
  const when = item.allDay ? CALENDAR.allDay : whenLabel(item.start, now);
  const routine = item.layer === 'routineRuns';
  const extra = [
    item.overdue ? CALENDAR.overdue : '',
    routine && item.projected ? CALENDAR.comingRun : '',
    routine ? (item.note ?? '') : item.projected ? CALENDAR.repeats : '',
  ]
    .filter(Boolean)
    .join(', ');
  return `${what}, ${when}${extra ? `, ${extra}` : ''}`;
}

/** One entry, a button that opens it: a line in a month day, a block in the time grid. */
export function CalendarEntry({
  item,
  now,
  onOpen,
  block = false,
  showTime = true,
  tabIndex,
  style,
  className,
}: {
  item: CalendarItem;
  now: number;
  onOpen: (item: CalendarItem) => void;
  /** A block in the time grid: title and time on their own lines when there is room. */
  block?: boolean;
  showTime?: boolean;
  tabIndex?: number;
  style?: CSSProperties;
  className?: string;
}) {
  const time = !item.allDay && showTime ? clockTime(item.start) : null;
  return (
    <button
      type="button"
      tabIndex={tabIndex}
      style={style}
      aria-label={entryLabel(item, now)}
      title={item.note ? `${item.title}: ${item.note}` : item.title}
      data-calendar-entry={item.id}
      data-layer={item.layer}
      onClick={(event) => {
        event.stopPropagation();
        onOpen(item);
      }}
      className={cn(
        'min-w-0 overflow-hidden rounded-md border-l-[3px] px-1.5 text-left text-foreground text-xs outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring dark:hover:brightness-125',
        entryTone(item),
        item.projected && 'border-dashed',
        block
          ? 'flex flex-col items-start py-0.5 leading-4'
          : 'flex w-full items-center gap-1 leading-5',
        className,
      )}
    >
      <span className={cn('flex min-w-0 items-center gap-1', block && 'w-full')}>
        {item.layer === 'wakeUps' && <AlarmClock aria-hidden="true" className="size-3 shrink-0" />}
        {(item.projected || item.layer === 'routineRuns') && (
          <Repeat aria-hidden="true" className="size-3 shrink-0" />
        )}
        {time && !block && <span className="shrink-0 tabular-nums">{time}</span>}
        <span className={cn('truncate', block && 'font-medium')}>{item.title}</span>
      </span>
      {time && block && <span className="truncate tabular-nums">{time}</span>}
    </button>
  );
}
