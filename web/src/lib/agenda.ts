// The agenda's logic (docs/scheduling.md, "Reminders and events"): what is coming, grouped as one
// reads it (overdue first, then today, tomorrow, the rest of this week, later), what each row may
// do, and the form's choices. Pure: no DOM, tested in agenda.test.ts.
import type { ReminderEntry, ReminderRepeat } from '@shared/types';
import { parseClock } from '@shared/when';

export type AgendaGroupKey = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later';
export const AGENDA_GROUPS: readonly AgendaGroupKey[] = [
  'overdue',
  'today',
  'tomorrow',
  'week',
  'later',
];

const DAY = 86_400_000;

/** The start of the local day holding `ms`, `days` days on. */
export function dayStart(ms: number, days = 0): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

/** When an entry comes next as the agenda places it: a snoozed one at its snooze's end. */
export const comesAt = (e: ReminderEntry): number =>
  e.state === 'snoozed' && e.snoozedUntil ? e.snoozedUntil : e.at;

/** The start of the week after the one holding `now`, the week starting on `weekStart` (0 Sunday). */
export function nextWeekStart(now: number, weekStart: 0 | 1): number {
  const dow = new Date(now).getDay();
  const intoWeek = (dow - weekStart + 7) % 7;
  return dayStart(now, 7 - intoWeek);
}

/** Groups the agenda's entries, each soonest first; empty groups are left out. */
export function groupAgenda(
  items: readonly ReminderEntry[],
  now: number,
  weekStart: 0 | 1,
): { key: AgendaGroupKey; items: ReminderEntry[] }[] {
  const tomorrow = dayStart(now, 1);
  const after = dayStart(now, 2);
  const weekEnd = nextWeekStart(now, weekStart);
  const groups = new Map<AgendaGroupKey, ReminderEntry[]>(AGENDA_GROUPS.map((k) => [k, []]));
  for (const e of items) {
    const at = comesAt(e);
    const key: AgendaGroupKey =
      e.state === 'due'
        ? 'overdue'
        : at < tomorrow
          ? 'today'
          : at < after
            ? 'tomorrow'
            : at < weekEnd
              ? 'week'
              : 'later';
    groups.get(key)?.push(e);
  }
  return AGENDA_GROUPS.flatMap((key) => {
    const list = (groups.get(key) ?? []).sort((a, b) => comesAt(a) - comesAt(b));
    return list.length > 0 ? [{ key, items: list }] : [];
  });
}

export type ReminderAction = 'done' | 'snooze' | 'edit' | 'open' | 'cancel';

/** What a row offers: Done and Snooze for a reminder, Open when it links somewhere, Edit, Cancel. */
export function reminderActions(e: ReminderEntry): ReminderAction[] {
  const open = e.links.hostedId || e.links.sessionId || e.links.url ? (['open'] as const) : [];
  if (e.kind === 'event') return [...open, 'edit', 'cancel'];
  return ['done', 'snooze', ...open, 'edit', 'cancel'];
}

/** The repeat choices the form offers, and the rule each stands for. */
export type RepeatChoice = 'none' | 'day' | 'weekdays' | 'week' | 'month' | 'year';
export const REPEAT_CHOICES: readonly RepeatChoice[] = [
  'none',
  'day',
  'weekdays',
  'week',
  'month',
  'year',
];

export function repeatOf(choice: RepeatChoice): ReminderRepeat | null {
  switch (choice) {
    case 'none':
      return null;
    case 'weekdays':
      return { unit: 'week', n: 1, days: [1, 2, 3, 4, 5] };
    default:
      return { unit: choice, n: 1 };
  }
}

/** The form's choice for a stored repeat; a rule it cannot show (every 2 weeks) reads as week. */
export function choiceOf(rule: ReminderRepeat | null): RepeatChoice {
  if (!rule) return 'none';
  if (rule.unit === 'week' && rule.days?.join() === '1,2,3,4,5') return 'weekdays';
  return rule.unit;
}

/** An event's notices ahead, in minutes (0: at its start). */
export const NOTICE_MINUTES = [0, 5, 15, 60, 1440] as const;

/** A date and a clock time from the form's fields (YYYY-MM-DD, HH:MM), local; null when not one. */
export function fromFields(date: string, time: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{1,2}):(\d{2})$/.exec(time || '00:00');
  if (!d || !t) return null;
  const at = new Date(
    Number(d[1]),
    Number(d[2]) - 1,
    Number(d[3]),
    Number(t[1]),
    Number(t[2]),
  ).getTime();
  return Number.isFinite(at) ? at : null;
}

const two = (n: number) => String(n).padStart(2, '0');

/** A typed clock time as the form's HH:MM ("9", "9:30", "2pm", "14:00"); null when not one. */
export function clockField(text: string): string | null {
  const c = parseClock(text);
  return c ? `${two(c.h)}:${two(c.m)}` : null;
}

/** The form's fields for a time. */
export function toFields(ms: number): { date: string; time: string } {
  const d = new Date(ms);
  return {
    date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`,
    time: `${two(d.getHours())}:${two(d.getMinutes())}`,
  };
}

/** The next whole hour from now, the form's default time. */
export const nextHour = (now: number): number => Math.ceil((now + 1) / 3_600_000) * 3_600_000;

export { DAY };
