// The calendar's logic (docs/scheduling.md, "The calendar"): the month's grid of weeks, the days a
// view shows and its steps, placing entries in the time grid and its all-day band, what each layer
// contributes, the focus the arrow keys move, the period's title. Pure: no DOM, local time, tested
// in calendar.test.ts.
import { nextOccurrence } from '@shared/repeat';
import { clockText, dateText, type TimePrefs } from '@shared/time-format';
import type { HostedSession, ReminderEntry, TodoItem } from '@shared/types';
import { comesAt } from './agenda';
import { isoDay } from './days';

export type CalendarView = 'agenda' | 'month' | 'week' | 'day';
export const CALENDAR_VIEWS: readonly CalendarView[] = ['agenda', 'month', 'week', 'day'];
export type GridView = Exclude<CalendarView, 'agenda'>;

const MINUTE = 60_000;
const DAY = 86_400_000;
const DAY_MINUTES = 1440;
/** The time grid's slot: what a click or the arrow keys pick. */
export const SLOT_MINUTES = 30;
export const SLOTS = DAY_MINUTES / SLOT_MINUTES;
/** How tall a moment (a reminder, a wake-up) is drawn in the time grid. */
export const MOMENT_MINUTES = 30;

/** A day of the calendar, local: from its midnight to the next (23 or 25 hours across a change). */
export interface CalendarDay {
  /** YYYY-MM-DD. */
  key: string;
  start: number;
  end: number;
  y: number;
  m: number;
  d: number;
  /** 0 Sunday to 6 Saturday. */
  weekday: number;
  /** In the month the grid shows; the neighbours' days are dimmed. */
  inMonth: boolean;
}

/** The day holding `ms`; `month` names the grid's month when there is one. */
export function dayOf(ms: number, month?: { y: number; m: number }): CalendarDay {
  const t = new Date(ms);
  const start = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  const y = start.getFullYear();
  const m = start.getMonth();
  const d = start.getDate();
  return {
    key: isoDay(start.getTime()),
    start: start.getTime(),
    end: new Date(y, m, d + 1).getTime(),
    y,
    m,
    d,
    weekday: start.getDay(),
    inMonth: !month || (month.y === y && month.m === m),
  };
}

/** Midnight of the day `n` days from the one holding `ms`, by the calendar (not 24 h steps). */
export function addDays(ms: number, n: number): number {
  const t = new Date(ms);
  return new Date(t.getFullYear(), t.getMonth(), t.getDate() + n).getTime();
}

/** The same day `n` months on, or the month's last when it has no such day (31 Jan → 28 Feb). */
export function addMonths(ms: number, n: number): number {
  const t = new Date(ms);
  const last = new Date(t.getFullYear(), t.getMonth() + n + 1, 0).getDate();
  return new Date(t.getFullYear(), t.getMonth() + n, Math.min(t.getDate(), last)).getTime();
}

/** Midnight of the first day of the week holding `ms`, the week starting on `weekStart`. */
export function weekOf(ms: number, weekStart: 0 | 1): number {
  return addDays(ms, -((new Date(ms).getDay() - weekStart + 7) % 7));
}

/** The weeks a month's grid shows (four to six), each of seven days from `weekStart`. */
export function monthGrid(y: number, m: number, weekStart: 0 | 1): CalendarDay[][] {
  const lead = (new Date(y, m, 1).getDay() - weekStart + 7) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const weeks: CalendarDay[][] = [];
  for (let w = 0; w < Math.ceil((lead + days) / 7); w++) {
    const week: CalendarDay[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(dayOf(new Date(y, m, 1 - lead + w * 7 + i).getTime(), { y, m }));
    }
    weeks.push(week);
  }
  return weeks;
}

/** The days a time grid shows: the week (three days from the anchor on a phone) or the day. */
export function viewDays(
  view: 'week' | 'day',
  anchor: number,
  weekStart: 0 | 1,
  narrow: boolean,
): CalendarDay[] {
  if (view === 'day') return [dayOf(anchor)];
  const first = narrow ? dayOf(anchor).start : weekOf(anchor, weekStart);
  return Array.from({ length: narrow ? 3 : 7 }, (_, i) => dayOf(addDays(first, i)));
}

/** Previous (-1) or next (1): a month, a week (three days on a phone), a day. */
export function shiftAnchor(
  view: CalendarView,
  anchor: number,
  dir: number,
  narrow: boolean,
): number {
  if (view === 'month') return addMonths(anchor, dir);
  if (view === 'week') return addDays(anchor, dir * (narrow ? 3 : 7));
  if (view === 'day') return addDays(anchor, dir);
  return dayOf(anchor).start;
}

/** The time a slot of a day starts, by the wall clock. */
export function slotTime(day: CalendarDay, slot: number): number {
  const minutes = slot * SLOT_MINUTES;
  return new Date(day.y, day.m, day.d, Math.floor(minutes / 60), minutes % 60).getTime();
}

// ------------------------------------------------------------------ the layers

export type LayerId = 'reminders' | 'wakeUps' | 'expiry';

/** What an entry opens: the reminder's Edit, the session, To do. */
export type ItemRef =
  | { kind: 'reminder'; entry: ReminderEntry }
  | { kind: 'session'; hostedId: string }
  | { kind: 'todo'; id: string };

export interface CalendarItem {
  id: string;
  layer: LayerId;
  title: string;
  start: number;
  /** Null: a moment (a reminder, a wake-up). */
  end: number | null;
  allDay: boolean;
  /** A reminder due and not done: red. */
  overdue: boolean;
  /** A repeat's later occurrence, drawn from its rule (not made yet). */
  projected: boolean;
  ref: ItemRef;
  /** A wake-up's note. */
  note?: string | null;
}

/** What the layers draw from: the agenda, the hosted sessions, To do's open items. */
export interface CalendarSources {
  reminders: readonly ReminderEntry[];
  sessions: readonly HostedSession[];
  todo: readonly TodoItem[];
}

/**
 * The layers, in the header's order, each on or off by default; read-only ones open what they
 * show elsewhere. A new layer is one line here and one in CONTRIBUTE (routine runs and plan-limit
 * resets join when the store has them).
 */
export const LAYERS: readonly { id: LayerId; on: boolean; readOnly: boolean }[] = [
  { id: 'reminders', on: true, readOnly: false },
  { id: 'wakeUps', on: true, readOnly: true },
  { id: 'expiry', on: false, readOnly: true },
];

const ends = (i: CalendarItem): number => (i.end !== null && i.end > i.start ? i.end : i.start + 1);
const within = (i: CalendarItem, from: number, to: number) => i.start < to && ends(i) > from;
const byStart = (a: CalendarItem, b: CalendarItem) => a.start - b.start;

/** Reminders and events in [from, to): each as the agenda places it, and its repeats ahead. */
export function reminderItems(
  entries: readonly ReminderEntry[],
  from: number,
  to: number,
  tz: string,
): CalendarItem[] {
  const out: CalendarItem[] = [];
  for (const e of entries) {
    if (e.state === 'cancelled') continue;
    const length = e.end !== null && e.end > e.at ? e.end - e.at : null;
    const base = {
      layer: 'reminders' as const,
      title: e.title,
      allDay: e.allDay,
      ref: { kind: 'reminder' as const, entry: e },
    };
    const start = comesAt(e);
    out.push({
      ...base,
      id: e.id,
      start,
      end: length === null ? null : start + length,
      overdue: e.state === 'due',
      projected: false,
    });
    if (!e.repeat) continue;
    let t = Math.max(e.at, from - (length ?? 0) - 1);
    for (let i = 0; i < 1000; i++) {
      const next = nextOccurrence(e.repeat, e.at, t, tz);
      if (next === null || next <= t || next >= to) break;
      t = next;
      out.push({
        ...base,
        id: `${e.reminderId}:${next}`,
        start: next,
        end: length === null ? null : next + length,
        overdue: false,
        projected: true,
      });
    }
  }
  return out.filter((i) => within(i, from, to)).sort(byStart);
}

const folderName = (cwd: string) => cwd.split('/').filter(Boolean).at(-1) ?? cwd;

/** Sessions' pending wake-ups in [from, to), each opening its session. */
export function wakeUpItems(
  sessions: readonly HostedSession[],
  from: number,
  to: number,
): CalendarItem[] {
  return sessions
    .flatMap((s) =>
      (s.wakeUps ?? []).map(
        (w): CalendarItem => ({
          id: w.id,
          layer: 'wakeUps',
          title: s.title || folderName(s.cwd),
          start: w.at,
          end: null,
          allDay: false,
          overdue: false,
          projected: false,
          ref: { kind: 'session', hostedId: s.id },
          note: w.note,
        }),
      ),
    )
    .filter((i) => within(i, from, to))
    .sort(byStart);
}

/** Open action items' expiry in [from, to), as all-day marks opening To do. */
export function expiryItems(todo: readonly TodoItem[], from: number, to: number): CalendarItem[] {
  return todo
    .flatMap((t): CalendarItem[] =>
      t.record.kind === 'action' && t.expiresAt !== null
        ? [
            {
              id: `expiry:${t.record.id}`,
              layer: 'expiry',
              title: t.record.text,
              start: dayOf(t.expiresAt).start,
              end: null,
              allDay: true,
              overdue: false,
              projected: false,
              ref: { kind: 'todo', id: t.record.id },
            },
          ]
        : [],
    )
    .filter((i) => within(i, from, to))
    .sort(byStart);
}

const CONTRIBUTE: Record<
  LayerId,
  (s: CalendarSources, from: number, to: number, tz: string) => CalendarItem[]
> = {
  reminders: (s, from, to, tz) => reminderItems(s.reminders, from, to, tz),
  wakeUps: (s, from, to) => wakeUpItems(s.sessions, from, to),
  expiry: (s, from, to) => expiryItems(s.todo, from, to),
};

/** Every entry the layers that are on contribute to [from, to), soonest first. */
export function calendarItems(
  on: ReadonlySet<LayerId>,
  sources: CalendarSources,
  from: number,
  to: number,
  tz: string,
): CalendarItem[] {
  return LAYERS.filter((l) => on.has(l.id))
    .flatMap((l) => CONTRIBUTE[l.id](sources, from, to, tz))
    .sort(byStart);
}

// ------------------------------------------------------------------ placing

/** All-day entries and those lasting a day or more sit in the band above the time grid. */
export const inBand = (i: CalendarItem): boolean =>
  i.allDay || (i.end !== null && i.end - i.start >= DAY);

const shownEnd = (i: CalendarItem): number =>
  i.end !== null && i.end > i.start ? i.end : i.start + MOMENT_MINUTES * MINUTE;

/** Minutes from the day's midnight by the wall clock, 0 to 1440. */
function minuteOf(ms: number, day: CalendarDay): number {
  if (ms <= day.start) return 0;
  if (ms >= day.end) return DAY_MINUTES;
  const t = new Date(ms);
  return t.getHours() * 60 + t.getMinutes();
}

export interface Placed {
  item: CalendarItem;
  /** Minutes from the day's top, and how many it covers. */
  top: number;
  height: number;
  /** Its column among the entries it overlaps, and how many columns they take. */
  col: number;
  cols: number;
  startsBefore: boolean;
  endsAfter: boolean;
}

/** A day's timed entries placed by start and length; those that overlap side by side. */
export function placeDay(items: readonly CalendarItem[], day: CalendarDay): Placed[] {
  const placed = items
    .filter((i) => !inBand(i) && i.start < day.end && shownEnd(i) > day.start)
    .map((item): Placed => {
      const top = Math.min(minuteOf(item.start, day), DAY_MINUTES - 15);
      const bottom = Math.min(DAY_MINUTES, Math.max(top + 15, minuteOf(shownEnd(item), day)));
      return {
        item,
        top,
        height: bottom - top,
        col: 0,
        cols: 1,
        startsBefore: item.start < day.start,
        endsAfter: item.end !== null && item.end > day.end,
      };
    })
    .sort((a, b) => a.top - b.top || b.height - a.height);
  let group: Placed[] = [];
  let groupEnd = -1;
  let colEnds: number[] = [];
  const close = () => {
    for (const p of group) p.cols = colEnds.length;
    group = [];
    colEnds = [];
    groupEnd = -1;
  };
  for (const p of placed) {
    if (group.length > 0 && p.top >= groupEnd) close();
    let col = colEnds.findIndex((end) => end <= p.top);
    if (col === -1) {
      col = colEnds.length;
      colEnds.push(0);
    }
    colEnds[col] = p.top + p.height;
    p.col = col;
    group.push(p);
    groupEnd = Math.max(groupEnd, p.top + p.height);
  }
  close();
  return placed;
}

export interface BandPlaced {
  item: CalendarItem;
  /** The first day's column and how many days it covers within the view. */
  startCol: number;
  span: number;
  row: number;
  startsBefore: boolean;
  endsAfter: boolean;
}

/** The band's entries across the view's days, in rows that do not collide. */
export function placeBand(
  items: readonly CalendarItem[],
  days: readonly CalendarDay[],
): { placed: BandPlaced[]; rows: number } {
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last) return { placed: [], rows: 0 };
  const placed = items
    .filter((i) => inBand(i) && i.start < last.end && ends(i) > first.start)
    .map((item): BandPlaced => {
      const startCol = Math.max(
        0,
        days.findIndex((d) => d.end > item.start),
      );
      let endCol = startCol;
      for (let c = startCol; c < days.length; c++) {
        if ((days[c]?.start ?? Infinity) < ends(item)) endCol = c;
      }
      return {
        item,
        startCol,
        span: endCol - startCol + 1,
        row: 0,
        startsBefore: item.start < first.start,
        endsAfter: ends(item) > last.end,
      };
    })
    .sort((a, b) => a.startCol - b.startCol || b.span - a.span);
  const rowEnds: number[] = [];
  for (const p of placed) {
    let row = rowEnds.findIndex((end) => end < p.startCol);
    if (row === -1) {
      row = rowEnds.length;
      rowEnds.push(-1);
    }
    rowEnds[row] = p.startCol + p.span - 1;
    p.row = row;
  }
  return { placed, rows: rowEnds.length };
}

/** A month day's entries: those in the band first, then by start. */
export function itemsOnDay(items: readonly CalendarItem[], day: CalendarDay): CalendarItem[] {
  return items
    .filter((i) => within(i, day.start, day.end))
    .sort((a, b) => Number(inBand(b)) - Number(inBand(a)) || a.start - b.start);
}

/** What a cell of `max` lines shows: all, or one line fewer and how many more. */
export function fitLines<T>(list: readonly T[], max: number): { shown: T[]; more: number } {
  if (list.length <= max) return { shown: [...list], more: 0 };
  const keep = Math.max(0, max - 1);
  return { shown: list.slice(0, keep), more: list.length - keep };
}

/** Where a time grid opens: an hour before now when today shows, else before the first entry. */
export function scrollMinute(
  placed: readonly Placed[],
  days: readonly CalendarDay[],
  now: number,
): number {
  const today = days.find((d) => now >= d.start && now < d.end);
  if (today) return Math.max(0, minuteOf(now, today) - 60);
  const first = Math.min(...placed.map((p) => p.top));
  return Number.isFinite(first) ? Math.max(0, first - 30) : 7 * 60;
}

// ------------------------------------------------------------------ keys

/** The focused day (its midnight) and, in the time grids, the half-hour slot. */
export interface Focus {
  day: number;
  slot: number;
}

/**
 * Where an arrow key, Home, End, Page Up or Page Down moves the focus; null for other keys. Month:
 * a day, a week, the week's ends, a month. Week and day: left and right a day, up and down a slot.
 */
export function moveFocus(f: Focus, key: string, view: GridView, weekStart: 0 | 1): Focus | null {
  const day = (n: number) => ({ day: addDays(f.day, n), slot: f.slot });
  const slot = (n: number) => ({ day: f.day, slot: Math.min(SLOTS - 1, Math.max(0, n)) });
  const weekFirst = weekOf(f.day, weekStart);
  switch (key) {
    case 'ArrowLeft':
      return day(-1);
    case 'ArrowRight':
      return day(1);
    case 'ArrowUp':
      return view === 'month' ? day(-7) : slot(f.slot - 1);
    case 'ArrowDown':
      return view === 'month' ? day(7) : slot(f.slot + 1);
    case 'Home':
      return view === 'day' ? slot(0) : { day: weekFirst, slot: f.slot };
    case 'End':
      return view === 'day' ? slot(SLOTS - 1) : { day: addDays(weekFirst, 6), slot: f.slot };
    case 'PageUp':
    case 'PageDown': {
      const dir = key === 'PageUp' ? -1 : 1;
      if (view === 'month') return { day: addMonths(f.day, dir), slot: f.slot };
      return day(dir * (view === 'week' ? 7 : 1));
    }
    default:
      return null;
  }
}

// ------------------------------------------------------------------ words for dates

// biome-ignore format: a list
const LONG_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December',
];
const SHORT_MONTHS = LONG_MONTHS.map((m) => m.slice(0, 3));
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n: number) => String(n).padStart(2, '0');

/** Whether the language writes it: the setting is automatic and a language is known. */
const byLanguage = (prefs: TimePrefs, locale?: string): locale is string =>
  (prefs.dateFormat ?? 'auto') === 'auto' && locale !== undefined;

function monthTitle(ms: number, prefs: TimePrefs, locale?: string): string {
  const t = new Date(ms);
  if (prefs.dateFormat === 'yyyy-MM-dd') return `${t.getFullYear()}-${two(t.getMonth() + 1)}`;
  if (byLanguage(prefs, locale)) {
    return t.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  }
  return `${LONG_MONTHS[t.getMonth()]} ${t.getFullYear()}`;
}

/** A span of days, its last day included: "14–20 Dec 2026", "Dec 14–20, 2026". */
function rangeTitle(from: number, last: number, prefs: TimePrefs, locale?: string): string {
  const a = new Date(from);
  const b = new Date(last);
  if (prefs.dateFormat === 'yyyy-MM-dd') return `${isoDay(from)} – ${isoDay(last)}`;
  if (byLanguage(prefs, locale)) {
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).formatRange(a, b);
  }
  const [da, db] = [a.getDate(), b.getDate()];
  const [ma, mb] = [SHORT_MONTHS[a.getMonth()], SHORT_MONTHS[b.getMonth()]];
  const [ya, yb] = [a.getFullYear(), b.getFullYear()];
  const sameMonth = ya === yb && a.getMonth() === b.getMonth();
  if (prefs.dateFormat === 'MMM d, yyyy') {
    if (sameMonth) return `${ma} ${da}–${db}, ${yb}`;
    if (ya === yb) return `${ma} ${da} – ${mb} ${db}, ${yb}`;
    return `${ma} ${da}, ${ya} – ${mb} ${db}, ${yb}`;
  }
  if (sameMonth) return `${da}–${db} ${mb} ${yb}`;
  if (ya === yb) return `${da} ${ma} – ${db} ${mb} ${yb}`;
  return `${da} ${ma} ${ya} – ${db} ${mb} ${yb}`;
}

/** The header's title for the period a view shows, by the date format. */
export function periodTitle(
  view: CalendarView,
  anchor: number,
  prefs: TimePrefs,
  weekStart: 0 | 1,
  narrow: boolean,
  locale?: string,
): string {
  if (view === 'month') return monthTitle(anchor, prefs, locale);
  if (view === 'week') {
    const days = viewDays('week', anchor, weekStart, narrow);
    return rangeTitle(
      days[0]?.start ?? anchor,
      days[days.length - 1]?.start ?? anchor,
      prefs,
      locale,
    );
  }
  if (view === 'day') return dateText(anchor, prefs, { weekday: true, year: 'always' }, locale);
  return '';
}

/** The weekdays' short names from `weekStart`, for the month's header. */
export function weekdayNames(weekStart: 0 | 1, prefs: TimePrefs, locale?: string): string[] {
  return Array.from({ length: 7 }, (_, i) => {
    const day = (weekStart + i) % 7;
    // 4 Jan 2026 is a Sunday.
    if (byLanguage(prefs, locale)) {
      return new Date(2026, 0, 4 + day).toLocaleDateString(locale, { weekday: 'short' });
    }
    return SHORT_DAYS[day] ?? '';
  });
}

/** The time grid's hour labels: "09:00", "9:00 AM", as the time format says. */
export const hourLabel = (hour: number, prefs: TimePrefs, locale?: string): string =>
  clockText(new Date(2026, 0, 1, hour).getTime(), prefs, locale);
