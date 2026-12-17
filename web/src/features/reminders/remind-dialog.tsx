import { parseQuick, repeatWords } from '@shared/repeat';
import type { ReminderCreate, ReminderEdit } from '@shared/types';
import { useState } from 'react';
import { toast } from 'sonner';
import { useCreateReminder, useEditReminder } from '@/api/reminders';
import { DatePicker } from '@/components/date-picker';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { toastFailure } from '@/features/errors/toast-failure';
import {
  choiceOf,
  clockField,
  fromFields,
  NOTICE_MINUTES,
  nextHour,
  REPEAT_CHOICES,
  type RepeatChoice,
  repeatOf,
  toFields,
} from '@/lib/agenda';
import { whenLabel } from '@/lib/format-when';
import { REMINDERS } from '@/lib/glossary-reminders';
import { closeRemind, type RemindTarget, useRemind } from './remind-store';

const D = REMINDERS.dialog;

interface Fields {
  kind: 'reminder' | 'event';
  title: string;
  notes: string;
  date: string;
  time: string;
  endTime: string;
  allDay: boolean;
  repeat: RepeatChoice;
  notice: number;
  url: string;
}

function initial(target: RemindTarget, now: number): Fields {
  const e = target.edit;
  if (e) {
    const start = toFields(e.at);
    return {
      kind: e.kind,
      title: e.title,
      notes: e.notes ?? '',
      date: start.date,
      time: start.time,
      endTime: e.end ? toFields(e.end).time : '',
      allDay: e.allDay,
      repeat: choiceOf(e.repeat),
      notice: e.notifyBeforeMs ? Math.round(e.notifyBeforeMs / 60_000) : 0,
      url: e.links.url ?? '',
    };
  }
  const start = toFields(target.at ?? nextHour(now));
  return {
    kind: target.kind ?? 'reminder',
    title: '',
    notes: '',
    date: start.date,
    time: start.time,
    endTime: '',
    allDay: target.allDay ?? false,
    repeat: 'none',
    notice: 0,
    url: '',
  };
}

/**
 * Remind me: one line that says what and when ("tomorrow 9 Review the release notes"), shown as
 * understood before saving, and the details for the rest (kind, date and time, end, repeat, notice,
 * link, notes). Opened by To do, the agenda, the palette and a session's menu (linked to it); Edit
 * opens it filled in.
 */
export function RemindDialog() {
  const { open, target } = useRemind();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeRemind()}>
      {open && (
        <RemindForm
          key={
            target.edit?.id ??
            target.hostedId ??
            target.sessionId ??
            (target.at ? `at-${target.at}-${target.allDay ? 'day' : 'time'}` : 'new')
          }
          target={target}
        />
      )}
    </Dialog>
  );
}

function RemindForm({ target }: { target: RemindTarget }) {
  const [now] = useState(() => Date.now());
  const editing = target.edit ?? null;
  const [quick, setQuick] = useState('');
  // A click on the calendar's day or slot fills the date and time: the details show them.
  const filled = typeof target.at === 'number';
  const [details, setDetails] = useState(editing !== null || filled);
  const [f, setF] = useState<Fields>(() => initial(target, now));
  const create = useCreateReminder();
  const edit = useEditReminder();
  const set = (patch: Partial<Fields>) => setF((old) => ({ ...old, ...patch }));
  const parsed = quick.trim() ? parseQuick(quick, Date.now()) : null;

  const onQuick = (text: string) => {
    setQuick(text);
    const q = text.trim() ? parseQuick(text, Date.now()) : null;
    if (q && !('error' in q)) {
      const at = toFields(q.at);
      set({ title: q.title, date: at.date, time: at.time, repeat: choiceOf(q.repeat) });
    } else if (filled) {
      // No time in the line: it is the title, at the time the calendar filled in.
      set({ title: text.trim() });
    }
  };

  const fromForm = (): { at: number; end: number | null } | string => {
    const time = f.allDay ? '00:00' : clockField(f.time);
    if (time === null) return D.time;
    const at = fromFields(f.date, time);
    if (at === null) return D.date;
    const endTime =
      f.kind === 'event' && f.endTime.trim() && !f.allDay ? clockField(f.endTime) : null;
    if (f.kind === 'event' && f.endTime.trim() && !f.allDay && endTime === null) return D.end;
    const end = endTime ? fromFields(f.date, endTime) : null;
    return { at, end };
  };

  const save = () => {
    const quickOk = parsed && !('error' in parsed) ? parsed : null;
    if (!details && !editing) {
      if (!quickOk) return;
      const body: ReminderCreate = {
        kind: f.kind,
        title: quickOk.title,
        at: quickOk.at,
        repeat: quickOk.repeat,
        hostedId: target.hostedId ?? null,
        sessionId: target.sessionId ?? null,
        via: target.hostedId || target.sessionId ? 'menu' : 'page',
      };
      return submitCreate(body, quickOk.at);
    }
    const times = fromForm();
    if (typeof times === 'string') return toastFailure(D.save, new Error(times));
    if (editing) {
      const change: ReminderEdit = {
        title: f.title,
        notes: f.notes || null,
        at: times.at,
        end: times.end,
        allDay: f.allDay,
        repeat: repeatOf(f.repeat),
        notifyBeforeMs: f.kind === 'event' && f.notice ? f.notice * 60_000 : null,
        url: f.url.trim() || null,
      };
      edit.mutate(
        { id: editing.reminderId, edit: change },
        {
          onSuccess: () => {
            toast.success(REMINDERS.toast.saved);
            closeRemind();
          },
          onError: (error) => toastFailure(D.save, error),
        },
      );
      return;
    }
    submitCreate(
      {
        kind: f.kind,
        title: f.title,
        notes: f.notes || null,
        at: times.at,
        end: times.end,
        allDay: f.allDay,
        repeat: repeatOf(f.repeat),
        notifyBeforeMs: f.kind === 'event' && f.notice ? f.notice * 60_000 : null,
        url: f.url.trim() || null,
        hostedId: target.hostedId ?? null,
        sessionId: target.sessionId ?? null,
        via: target.hostedId || target.sessionId ? 'menu' : 'page',
      },
      times.at,
    );
  };

  const submitCreate = (body: ReminderCreate, at: number) =>
    create.mutate(body, {
      onSuccess: (r) => {
        toast.success(
          REMINDERS.toast.made(
            body.kind ?? 'reminder',
            whenLabel(r.reminder?.at ?? at, Date.now()),
          ),
        );
        closeRemind();
      },
      onError: (error) => toastFailure(D.save, error),
    });

  const busy = create.isPending || edit.isPending;
  return (
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" data-remind-dialog="">
      <DialogHeader>
        <DialogTitle>{editing ? D.editTitle(editing.kind) : D.title}</DialogTitle>
        <DialogDescription>
          {target.sessionTitle ? D.linked(target.sessionTitle) : D.description}
        </DialogDescription>
      </DialogHeader>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        {!editing && (
          <div className="grid gap-1.5">
            <Label htmlFor="remind-quick">{D.quickLabel}</Label>
            <Input
              id="remind-quick"
              autoFocus
              autoComplete="off"
              value={quick}
              placeholder={D.quickPlaceholder}
              onChange={(event) => onQuick(event.target.value)}
            />
            <p className="min-h-5 text-sm" aria-live="polite" data-remind-understood="">
              {filled && parsed && 'error' in parsed && f.title ? (
                <>
                  <span className="text-muted-foreground">{D.understood} </span>
                  <span className="font-medium">
                    {f.allDay
                      ? REMINDERS.allDay
                      : whenLabel(
                          fromFields(f.date, clockField(f.time) ?? '00:00') ?? now,
                          Date.now(),
                        )}
                  </span>
                  <span className="text-muted-foreground"> · {f.title}</span>
                </>
              ) : parsed && !('error' in parsed) ? (
                <>
                  <span className="text-muted-foreground">{D.understood} </span>
                  <span className="font-medium">
                    {whenLabel(parsed.at, Date.now())}
                    {parsed.repeat ? `, ${repeatWords(parsed.repeat)}` : ''}
                  </span>
                  <span className="text-muted-foreground"> · {parsed.title}</span>
                </>
              ) : parsed ? (
                <span className="text-muted-foreground">{parsed.error}</span>
              ) : null}
            </p>
          </div>
        )}
        {!editing && !details && (
          <Button
            type="button"
            variant="link"
            className="h-auto justify-self-start p-0"
            onClick={() => setDetails(true)}
          >
            {D.details}
          </Button>
        )}
        {details && (
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label>{D.kind}</Label>
              <ToggleGroup
                type="single"
                variant="outline"
                value={f.kind}
                onValueChange={(v) => v && set({ kind: v as Fields['kind'] })}
                className="justify-self-start"
              >
                <ToggleGroupItem value="reminder">{REMINDERS.kinds.reminder}</ToggleGroupItem>
                <ToggleGroupItem value="event">{REMINDERS.kinds.event}</ToggleGroupItem>
              </ToggleGroup>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="remind-title">{D.titleLabel}</Label>
              <Input
                id="remind-title"
                value={f.title}
                maxLength={200}
                onChange={(e) => set({ title: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="grid gap-1.5">
                <Label htmlFor="remind-date">{D.date}</Label>
                <DatePicker id="remind-date" value={f.date} onChange={(date) => set({ date })} />
              </div>
              {!f.allDay && (
                <div className="grid gap-1.5">
                  <Label htmlFor="remind-time">{D.time}</Label>
                  <Input
                    id="remind-time"
                    inputMode="text"
                    autoComplete="off"
                    placeholder="14:00"
                    value={f.time}
                    aria-invalid={clockField(f.time) === null}
                    onChange={(e) => set({ time: e.target.value })}
                    onBlur={() => {
                      const time = clockField(f.time);
                      if (time) set({ time });
                    }}
                  />
                </div>
              )}
              {f.kind === 'event' && !f.allDay && (
                <div className="grid gap-1.5">
                  <Label htmlFor="remind-end">{D.end}</Label>
                  <Input
                    id="remind-end"
                    inputMode="text"
                    autoComplete="off"
                    placeholder="15:00"
                    value={f.endTime}
                    aria-invalid={f.endTime.trim() !== '' && clockField(f.endTime) === null}
                    onChange={(e) => set({ endTime: e.target.value })}
                    onBlur={() => {
                      const time = clockField(f.endTime);
                      if (time) set({ endTime: time });
                    }}
                  />
                </div>
              )}
            </div>
            {f.kind === 'event' && (
              <div className="flex items-center gap-2">
                <Switch
                  id="remind-all-day"
                  checked={f.allDay}
                  onCheckedChange={(v) => set({ allDay: v })}
                />
                <Label htmlFor="remind-all-day">{D.allDay}</Label>
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label>{D.repeat}</Label>
                <Select value={f.repeat} onValueChange={(v) => set({ repeat: v as RepeatChoice })}>
                  <SelectTrigger aria-label={D.repeat}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REPEAT_CHOICES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {REMINDERS.repeat[c]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {f.kind === 'event' && (
                <div className="grid gap-1.5">
                  <Label>{D.notice}</Label>
                  <Select
                    value={String(f.notice)}
                    onValueChange={(v) => set({ notice: Number(v) })}
                  >
                    <SelectTrigger aria-label={D.notice}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {NOTICE_MINUTES.map((m) => (
                        <SelectItem key={m} value={String(m)}>
                          {REMINDERS.notice(m)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="remind-url">{D.link}</Label>
              <Input
                id="remind-url"
                type="url"
                value={f.url}
                placeholder={D.linkPlaceholder}
                onChange={(e) => set({ url: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="remind-notes">{D.notes}</Label>
              <Textarea
                id="remind-notes"
                value={f.notes}
                maxLength={2000}
                rows={3}
                onChange={(e) => set({ notes: e.target.value })}
              />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={closeRemind}>
            {D.cancel}
          </Button>
          <Button
            type="submit"
            disabled={
              busy ||
              (!details && !editing && !(parsed && !('error' in parsed))) ||
              (details && !f.title.trim())
            }
          >
            {D.save}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
