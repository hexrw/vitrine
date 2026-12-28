import { repeatWords, SNOOZE_CHOICES, snoozeUntil } from '@shared/repeat';
import type { ReminderEntry, ReminderSnooze } from '@shared/types';
import { useNavigate } from '@tanstack/react-router';
import {
  AlarmClock,
  BellRing,
  CalendarClock,
  Check,
  type LucideIcon,
  Pencil,
  SquareArrowOutUpRight,
  X,
} from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useReminderAction } from '@/api/reminders';
import { DatePicker } from '@/components/date-picker';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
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
import { openLink } from '@/features/remote/caller';
import { useMode } from '@/hooks/use-mode';
import {
  clockField,
  fromFields,
  type ReminderAction,
  reminderActions,
  toFields,
} from '@/lib/agenda';
import { clockTime } from '@/lib/format';
import { whenLabel } from '@/lib/format-when';
import { ROW_MENU } from '@/lib/glossary-menus';
import { REMINDERS } from '@/lib/glossary-reminders';
import { menuIn } from '@/lib/modes';
import { reminderButtons, reminderMenu, SNOOZE_PICK } from '@/lib/reminder-menu';
import { cn } from '@/lib/utils';
import { openRemind } from './remind-store';

/** The line under a reminder's title: when, its state, its repeat, why it came late, who made it. */
export function reminderFacts(e: ReminderEntry, now: number): string {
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

export const REMINDER_ICONS: Partial<Record<ReminderAction, LucideIcon>> = {
  done: Check,
  snooze: AlarmClock,
  open: SquareArrowOutUpRight,
  edit: Pencil,
  cancel: X,
};

/** What an occurrence's buttons, menu and keys do, wherever it shows, with their toasts. */
export function useReminderActs() {
  const act = useReminderAction();
  const navigate = useNavigate();
  const [picking, setPicking] = useState<ReminderEntry | null>(null);
  const run = (e: ReminderEntry, action: 'done' | 'cancel' | 'snooze', snooze?: ReminderSnooze) =>
    act.mutate(
      { id: e.id, action, snooze },
      {
        onSuccess: (r) =>
          toast.success(
            action === 'done'
              ? REMINDERS.toast.done
              : action === 'cancel'
                ? REMINDERS.toast.cancelled
                : REMINDERS.toast.snoozed(
                    whenLabel(r.reminder?.snoozedUntil ?? Date.now(), Date.now()),
                  ),
          ),
        onError: (error) => toastFailure(REMINDERS.actions[action], error),
      },
    );
  const open = (e: ReminderEntry) => {
    const { hostedId, sessionId, url } = e.links;
    if (hostedId) void navigate({ to: '/sessions/{-$id}', params: { id: hostedId } });
    else if (sessionId) void navigate({ to: '/s/$id', params: { id: sessionId } });
    else if (url) openLink(url);
  };
  /** Runs a menu's entry; `arg`: which snooze. */
  const choose = (e: ReminderEntry, id: ReminderAction, arg?: string) => {
    if (id === 'open') open(e);
    else if (id === 'edit') openRemind({ edit: e });
    else if (id !== 'snooze') run(e, id);
    else if (arg === SNOOZE_PICK) setPicking(e);
    else {
      const choice = SNOOZE_CHOICES.find((c) => c === arg);
      if (choice) run(e, 'snooze', { choice });
    }
  };
  return {
    choose,
    busy: act.isPending,
    /** The date and time of "Pick a time…", while it is asked; drawn beside the list. */
    dialog: picking && <PickTime entry={picking} onClose={() => setPicking(null)} />,
  };
}

export type ReminderActs = ReturnType<typeof useReminderActs>;

/** Snooze as a button with its choices under it; a key of the row or the page opens it too. */
export function SnoozeButton({
  entry: e,
  acts,
  open,
  onOpenChange,
  shortcut,
}: {
  entry: ReminderEntry;
  acts: ReminderActs;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Its key, drawn after its word. */
  shortcut?: ReactNode;
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" disabled={acts.busy}>
          {REMINDERS.actions.snooze}
          {shortcut}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {SNOOZE_CHOICES.map((choice) =>
          snoozeUntil(choice, Date.now()) === null ? null : (
            <DropdownMenuItem key={choice} onSelect={() => acts.choose(e, 'snooze', choice)}>
              {REMINDERS.snooze[choice]}
            </DropdownMenuItem>
          ),
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => acts.choose(e, 'snooze', SNOOZE_PICK)}>
          {REMINDERS.snooze.pick}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One occurrence: Snooze as a button, Done beside it once it is due, every action in its menu (a
 * right-click, the menu key, Shift+F10, a long press or its "more" button) and behind keys on the
 * focused row (D, S, E, Delete).
 */
export function ReminderRow({ entry: e, now }: { entry: ReminderEntry; now: number }) {
  const acts = useReminderActs();
  const modes = useMode();
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const actions = reminderActions(e);
  const buttons = reminderButtons(e);
  const row = useRef<HTMLLIElement>(null);
  const menu = useRowMenu<ReminderEntry>((a, b) => a.id === b.id);
  const triggers = menu.triggers(e);
  const onKey = (event: React.KeyboardEvent<HTMLElement>) => {
    triggers.onKeyDown(event);
    if (event.defaultPrevented || event.target !== row.current) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'd' && actions.includes('done')) acts.choose(e, 'done');
    else if (key === 's' && actions.includes('snooze')) setSnoozeOpen(true);
    else if (key === 'e') openRemind({ edit: e });
    else if (key === 'delete' || key === 'backspace') acts.choose(e, 'cancel');
    else return;
    event.preventDefault();
  };
  const Icon = e.kind === 'event' ? CalendarClock : BellRing;
  return (
    <>
      <li
        ref={row}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a row takes the focus for its keys (D, S, E, Delete)
        tabIndex={0}
        {...triggers}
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
            {reminderFacts(e, now)}
          </p>
          {e.notes && <p className="mt-1 break-words text-muted-foreground text-sm">{e.notes}</p>}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {buttons.includes('done') && (
            <Button
              size="sm"
              variant="secondary"
              disabled={acts.busy}
              onClick={() => acts.choose(e, 'done')}
            >
              {REMINDERS.actions.done}
            </Button>
          )}
          {buttons.includes('snooze') && (
            <SnoozeButton entry={e} acts={acts} open={snoozeOpen} onOpenChange={setSnoozeOpen} />
          )}
          <MoreButton
            name={e.title}
            expanded={menu.isOpenFor(e)}
            onOpen={(button) => menu.openAt(e, button, 'button')}
            className="pointer-coarse:size-11"
          />
        </div>
      </li>
      {/* Beside the row, not in it: their own clicks and keys are not the row's. */}
      <RowMenu menu={menu} label={() => ROW_MENU.menuFor(e.title)}>
        {() => (
          <MenuEntries<ReminderAction>
            entries={menuIn(reminderMenu(e, Date.now()), 'reminder', modes.ctx)}
            run={(id, arg) => acts.choose(e, id, arg)}
            icons={REMINDER_ICONS}
          />
        )}
      </RowMenu>
      {acts.dialog}
    </>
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
  link?: ReactNode;
}) {
  return (
    <section aria-label={label} className="grid gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-muted-foreground type-section">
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
