import { dateText } from '@shared/time-format';
import { CalendarIcon } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { isoDay } from '@/lib/days';
import { language, timePrefsNow } from '@/lib/format';
import { weekStart } from '@/lib/format-when';
import { cn } from '@/lib/utils';

// The stock Calendar and its date library load the first time a picker opens.
const Calendar = lazy(() =>
  import('@/components/ui/calendar').then((m) => ({ default: m.Calendar })),
);

/** Midnight of a YYYY-MM-DD day, local; undefined when it is not one. */
function dayDate(value: string | undefined): Date | undefined {
  const found = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  return found ? new Date(Number(found[1]), Number(found[2]) - 1, Number(found[3])) : undefined;
}

/**
 * A date field: a button showing the date as the date format writes it, opening the stock
 * Calendar in a popover (arrow keys move the day, Enter picks it, Escape closes), its weeks from
 * the week's first day. The value is YYYY-MM-DD, local.
 */
export function DatePicker({
  id,
  value,
  onChange,
  min,
  max,
  className,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const date = dayDate(value);
  const before = dayDate(min);
  const after = dayDate(max);
  const text = date
    ? dateText(date.getTime(), timePrefsNow(), { weekday: true, year: 'auto' }, language())
    : '';
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          className={cn('justify-start font-normal tabular-nums', className)}
          data-date-picker={value}
        >
          <CalendarIcon aria-hidden="true" className="text-muted-foreground" />
          <span className="truncate">{text}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        // No closing animation: the popover leaves at once when it closes. While it fades out it
        // stays mounted, so opening it again in that time reuses it without running the focus
        // below, and an Escape pressed then closes the fading popover instead of a dialog around
        // the field.
        className="w-auto p-0 data-[state=closed]:animate-none!"
        align="start"
        // Focus starts on the chosen day (the Calendar's one tab stop: the chosen day, else today),
        // so the arrow keys move from it. Moved here, after the popover has joined the dialog's
        // focus trap and its Calendar has loaded: the Calendar's own autoFocus runs before that,
        // and a dialog around the field would pull focus back. Not at once either: the Enter that
        // opened the popover would also press the day.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const root = event.target;
          if (!(root instanceof HTMLElement)) return;
          const until = Date.now() + 5000;
          const focusDay = () => {
            if (!root.isConnected || root.contains(document.activeElement)) return;
            root.querySelector<HTMLElement>('[role="gridcell"] button[tabindex="0"]')?.focus();
            if (!root.contains(document.activeElement) && Date.now() < until) {
              setTimeout(focusDay, 50);
            }
          };
          setTimeout(focusDay, 120);
        }}
      >
        <Suspense fallback={<div className="h-72 w-64" />}>
          <Calendar
            mode="single"
            selected={date}
            defaultMonth={date}
            weekStartsOn={weekStart()}
            disabled={[...(before ? [{ before }] : []), ...(after ? [{ after }] : [])]}
            onSelect={(picked) => {
              if (!picked) return;
              onChange(isoDay(picked.getTime()));
              setOpen(false);
            }}
          />
        </Suspense>
      </PopoverContent>
    </Popover>
  );
}
