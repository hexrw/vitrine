import { AlarmClock, Repeat } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { CalendarItem } from '@/lib/calendar';
import { clockTime } from '@/lib/format';
import { whenLabel } from '@/lib/format-when';
import { CALENDAR, REMINDERS } from '@/lib/glossary-reminders';
import { cn } from '@/lib/utils';

/**
 * The edge of an entry: red for what is overdue or failed, ink for an event, grey for the rest. No
 * other colour, as each would name a state; a wake-up and a repeating one have their icon.
 */
export function entryTone(item: CalendarItem): string {
  if (item.overdue || item.failed) return 'border-destructive';
  if (item.ref.kind === 'reminder' && item.ref.entry.kind === 'event') return 'border-foreground';
  return 'border-mark-quiet';
}

/** The same as a dot, where a day has no room for words (a phone's month). */
export const entryDot = (item: CalendarItem): string =>
  item.overdue || item.failed ? 'bg-destructive' : 'bg-mark-quiet';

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
        'min-w-0 overflow-hidden rounded-sm border-l-2 bg-[color-mix(in_oklab,var(--foreground)_7%,var(--background))] px-1.5 text-left text-foreground text-xs outline-none hover:bg-[color-mix(in_oklab,var(--foreground)_12%,var(--background))] focus-visible:ring-2 focus-visible:ring-ring',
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
        {time && !block && <span className="shrink-0 font-mono">{time}</span>}
        <span className={cn('truncate', block && 'font-semibold')}>{item.title}</span>
      </span>
      {time && block && <span className="truncate font-mono">{time}</span>}
    </button>
  );
}
