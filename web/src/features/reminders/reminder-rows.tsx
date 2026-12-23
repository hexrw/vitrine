import { repeatWords, SNOOZE_CHOICES, snoozeUntil } from '@shared/repeat';
import type { ReminderEntry, ReminderSnooze } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { BellRing, CalendarClock } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useReminderAction } from '@/api/reminders';
import { DatePicker } from '@/components/date-picker';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toastFailure } from '@/features/errors/toast-failure';
import { clockField, fromFields, reminderActions, toFields } from '@/lib/agenda';
import { clockTime } from '@/lib/format';
import { whenLabel } from '@/lib/format-when';
import { REMINDERS } from '@/lib/glossary-reminders';
import { cn } from '@/lib/utils';
import { openRemind } from './remind-store';

/** The line under a row's title: when, its state, its repeat, why it came late, who made it. */
function facts(e: ReminderEntry, now: number): string {
  const when = e.allDay
    ? `${whenLabel(e.at, now).replace(/ \S+$/, '')}, ${REMINDERS.allDay}`
    : `${whenLabel(e.at, now)}${e.end ? `–${clockTime(e.end)}` : ''}`;
  const head =
    e.state === 'due'
      ? REMINDERS.state.due(when)
      : e.state === 'snoozed' && e.snoozedUntil
        ? REMINDERS.state.snoozed(whenLabel(e.snoozedUntil, now))
        : e.state === 'started'
          ? REMINDERS.state.started(when)
          : REMINDERS.state.upcoming(when);
  const parts = [head];
  if (e.repeat) parts.push(repeatWords(e.repeat));
  if (e.late) parts.push(REMINDERS.late[e.late]);
  if (e.links.sessionTitle) parts.push(REMINDERS.about(e.links.sessionTitle));
  if (e.createdBy === 'session' && e.createdByTitle)
    parts.push(REMINDERS.madeBySession(e.createdByTitle));
  if (e.createdBy === 'helper') parts.push(REMINDERS.madeByHelper);
  return parts.join(' · ');
}

/** Snooze until a picked date and time. */
function PickTime({ entry, onClose }: { entry: ReminderEntry; onClose: () => void }) {
  const start = toFields(Date.now() + 3_600_000);
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(start.time);
  const act = useReminderAction();
  const D = REMINDERS.dialog;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{D.pickTitle}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const until = fromFields(date, clockField(time) ?? '');
            if (until === null) return;
            act.mutate(
              { id: entry.id, action: 'snooze', snooze: { choice: 'pick', until } },
              {
                onSuccess: () => {
                  toast.success(REMINDERS.toast.snoozed(whenLabel(until, Date.now())));
                  onClose();
                },
                onError: (error) => toastFailure(REMINDERS.actions.snooze, error),
              },
            );
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="snooze-date">{D.date}</Label>
              <DatePicker id="snooze-date" value={date} onChange={setDate} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="snooze-time">{D.time}</Label>
              <Input
                id="snooze-time"
                inputMode="text"
                autoComplete="off"
                placeholder="14:00"
                value={time}
                aria-invalid={clockField(time) === null}
                onChange={(e) => setTime(e.target.value)}
                onBlur={() => setTime(clockField(time) ?? time)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={act.isPending}>
              {D.pickSave}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * One occurrence with its actions as buttons (Done, Snooze, Open, Edit, Cancel) and behind keys
 * on the focused row (D, S, E, Delete).
 */
export function ReminderRow({ entry: e, now }: { entry: ReminderEntry; now: number }) {
  const act = useReminderAction();
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const actions = reminderActions(e);
  const row = useRef<HTMLLIElement>(null);
  const run = (action: 'done' | 'cancel' | 'snooze', snooze?: ReminderSnooze) =>
    act.mutate(
      { id: e.id, action, snooze },
      {
        onSuccess: (r) =>
          toast.success(
            action === 'done'
              ? REMINDERS.toast.done
              : action === 'cancel'
                ? REMINDERS.toast.cancelled
                : REMINDERS.toast.snoozed(whenLabel(r.reminder?.snoozedUntil ?? now, Date.now())),
          ),
        onError: (error) => toastFailure(REMINDERS.actions[action], error),
      },
    );
  const onKey = (event: React.KeyboardEvent) => {
    if (event.target !== row.current || event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'd' && actions.includes('done')) run('done');
    else if (key === 's' && actions.includes('snooze')) setSnoozeOpen(true);
    else if (key === 'e') openRemind({ edit: e });
    else if (key === 'delete' || key === 'backspace') run('cancel');
    else return;
    event.preventDefault();
  };
  const Icon = e.kind === 'event' ? CalendarClock : BellRing;
  return (
    <li
      ref={row}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a row takes the focus for its keys (D, S, E, Delete)
      tabIndex={0}
      onKeyDown={onKey}
      aria-keyshortcuts="D S E Delete"
      data-reminder={e.reminderId}
      data-reminder-state={e.state}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5"
    >
      <Icon
        aria-hidden
        className={cn(
          'size-4 shrink-0',
          e.state === 'due' ? 'text-destructive' : 'text-muted-foreground',
        )}
      />
      {/* A basis, so that where the actions do not fit beside it they go under it (a phone). */}
      <div data-reminder-text="" className="min-w-0 flex-[1_1_15rem]">
        <p className="break-words font-medium">{e.title}</p>
        <p
          className={cn(
            'text-sm',
            e.state === 'due' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {facts(e, now)}
        </p>
        {e.notes && <p className="mt-1 break-words text-muted-foreground text-sm">{e.notes}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions.includes('done') && (
          <Button
            size="sm"
            variant="secondary"
            disabled={act.isPending}
            onClick={() => run('done')}
          >
            {REMINDERS.actions.done}
          </Button>
        )}
        {actions.includes('snooze') && (
          <DropdownMenu open={snoozeOpen} onOpenChange={setSnoozeOpen}>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" disabled={act.isPending}>
                {REMINDERS.actions.snooze}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {SNOOZE_CHOICES.map((choice) =>
                snoozeUntil(choice, Date.now()) === null ? null : (
                  <DropdownMenuItem key={choice} onSelect={() => run('snooze', { choice })}>
                    {REMINDERS.snooze[choice]}
                  </DropdownMenuItem>
                ),
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setPicking(true)}>
                {REMINDERS.snooze.pick}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {actions.includes('open') &&
          (e.links.hostedId ? (
            <Button size="sm" variant="ghost" asChild>
              <Link to="/sessions/{-$id}" params={{ id: e.links.hostedId }}>
                {REMINDERS.actions.open}
              </Link>
            </Button>
          ) : e.links.sessionId ? (
            <Button size="sm" variant="ghost" asChild>
              <Link to="/s/$id" params={{ id: e.links.sessionId }}>
                {REMINDERS.actions.open}
              </Link>
            </Button>
          ) : e.links.url ? (
            <Button size="sm" variant="ghost" asChild>
              <a href={e.links.url} target="_blank" rel="noreferrer noopener">
                {REMINDERS.actions.open}
              </a>
            </Button>
          ) : null)}
        <Button size="sm" variant="ghost" onClick={() => openRemind({ edit: e })}>
          {REMINDERS.actions.edit}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={REMINDERS.cancelWhat(e)}
          title={REMINDERS.cancelWhat(e)}
          disabled={act.isPending}
          onClick={() => run('cancel')}
        >
          {REMINDERS.actions.cancel}
        </Button>
      </div>
      {picking && <PickTime entry={e} onClose={() => setPicking(false)} />}
    </li>
  );
}

export function ReminderList({
  items,
  now,
  label,
  link,
}: {
  items: readonly ReminderEntry[];
  now: number;
  label: string;
  /** Beside the heading: To do's link to the Calendar. */
  link?: React.ReactNode;
}) {
  return (
    <section aria-label={label} className="grid gap-2">
      <div className="flex items-baseline justify-between gap-2 px-1">
        <h2 className="font-semibold text-muted-foreground text-sm">
          {label} <span className="font-normal tabular-nums">{items.length}</span>
        </h2>
        {link}
      </div>
      <ul className="card divide-y overflow-hidden">
        {items.map((e) => (
          <ReminderRow key={e.id} entry={e} now={now} />
        ))}
      </ul>
    </section>
  );
}
