// Reminders and events (docs/scheduling.md, "Reminders and events"): the `reminders` rows and their
// occurrences. Each occurrence is one `schedules` entry (kind reminder or event, action notify,
// target the reminder, id `<reminder>:<its time>`), so the scheduler's one clock fires it and its
// gaps say why one came late. A reminder that fires is held in To do until Done or Snooze; an event
// that fires raises an Inbox notification at its start (or its notice ahead) and is done. A repeat
// makes its next occurrence as one comes due (or is done early); one not done by the time the next
// comes passes. Written by the server (the pages, the helper) and by `vitrine remind`.
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne } from 'drizzle-orm';
import {
  instantOf,
  localZone,
  nextOccurrence,
  type Repeat,
  readRepeat,
  wallOf,
} from '../shared/repeat.ts';
import { clockText, type TimePrefs, whenText } from '../shared/time-format.ts';
import type { AppSettings, ReminderEntry, ReminderKind, ReminderState } from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { getHosted } from './hosted.ts';
import { sayHere } from './say.ts';
import { MINUTE } from './schedule.ts';
import {
  addRun,
  cancelEntry,
  gapAround,
  moveEntry,
  type RunRow,
  type ScheduleRow,
  updateRun,
} from './schedule-store.ts';
import * as t from './schema.ts';
import { getSession } from './store.ts';
import { LATER_VIA } from './todo-later.ts';

export type ReminderRow = typeof t.reminders.$inferSelect;

/** How late an occurrence still counts as on time. */
export const REMINDER_LATE_MS = 15 * MINUTE;
export const TITLE_MAX = 200;
export const NOTES_MAX = 2000;
/** The notices an event may give ahead of its start: 5, 15, 60 minutes, a day. */
export const NOTICES_MS = [5 * MINUTE, 15 * MINUTE, 60 * MINUTE, 24 * 60 * MINUTE] as const;
const KINDS = ['reminder', 'event'] as const;
const OPEN = ['active', 'held'] as const;

export const newReminderId = (): string => `m-${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
const occurrenceId = (reminderId: string, at: number) => `${reminderId}:${at}`;

export interface NewReminder {
  kind: ReminderKind;
  title: string;
  notes?: string | null;
  at: number;
  end?: number | null;
  allDay?: boolean;
  repeat?: Repeat | null;
  tz?: string | null;
  notifyBeforeMs?: number | null;
  sessionId?: string | null;
  hostedId?: string | null;
  projectId?: string | null;
  url?: string | null;
  /** A To do item it brings back, with `createdVia` LATER_VIA (todo-later.ts). */
  todoId?: string | null;
  createdBy: 'owner' | 'session' | 'helper';
  createdByRef?: string | null;
  createdVia: string;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Why a new reminder or event cannot be made as given, in words; null when it can. */
export function reminderRefusal(r: NewReminder, now: number): string | null {
  const title = oneLine(r.title);
  if (!title) return 'give a title: what to do, or what happens';
  if (title.length > TITLE_MAX) return `the title is longer than ${TITLE_MAX} characters`;
  if ((r.notes ?? '').length > NOTES_MAX)
    return `the notes are longer than ${NOTES_MAX} characters`;
  if (!Number.isFinite(r.at)) return 'give a time';
  if (r.at <= now && !r.repeat) return 'that time has passed';
  if (r.end !== undefined && r.end !== null) {
    if (r.kind !== 'event') return 'only an event has an end (--event)';
    if (!Number.isFinite(r.end) || r.end <= r.at) return 'the end must come after the start';
  }
  if (r.notifyBeforeMs !== undefined && r.notifyBeforeMs !== null) {
    if (r.kind !== 'event') return 'only an event gives a notice ahead';
    if (!(NOTICES_MS as readonly number[]).includes(r.notifyBeforeMs)) {
      return 'a notice ahead is 5, 15 or 60 minutes or a day';
    }
  }
  if (r.url && !/^https?:\/\/\S+$/i.test(r.url)) return 'a link is an http or https address';
  if (r.tz) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: r.tz });
    } catch {
      return `no time zone ${r.tz}`;
    }
  }
  return null;
}

/** A day as YYYY-MM-DD in a zone. */
const dayText = (ms: number, tz: string) => {
  const w = wallOf(ms, tz);
  return `${w.y}-${String(w.m + 1).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
};

/** Makes a reminder or event and its first occurrence. Check reminderRefusal first. */
export function createReminder(db: Db, r: NewReminder, now = Date.now()): ReminderRow {
  const tz = r.tz ?? localZone();
  let at = r.at;
  let end = r.end ?? null;
  if (r.allDay) {
    const w = wallOf(at, tz);
    at = instantOf({ y: w.y, m: w.m, d: w.d, h: 0, min: 0 }, tz);
    if (end !== null) {
      const e = wallOf(end, tz);
      end = instantOf({ y: e.y, m: e.m, d: e.d, h: 0, min: 0 }, tz);
    }
  }
  // A repeating one whose first time has passed starts at its next occurrence (its end moves too).
  const given = at;
  // A repeat on chosen weekdays starts on the first of them.
  if (r.repeat) at = nextOccurrence(r.repeat, at, Math.max(at - 1, now), tz) ?? at;
  const row: ReminderRow = {
    id: newReminderId(),
    kind: r.kind,
    title: oneLine(r.title).slice(0, TITLE_MAX),
    notes: r.notes?.trim() ? r.notes.trim().slice(0, NOTES_MAX) : null,
    startAt: at,
    endAt: end !== null ? end + (at - given) : null,
    allDay: r.allDay ? 1 : 0,
    startDay: r.allDay ? dayText(at, tz) : null,
    endDay: r.allDay && end !== null ? dayText(end, tz) : null,
    repeat: r.repeat ? JSON.stringify(r.repeat) : null,
    tz: r.tz ?? null,
    notifyBeforeMs: r.kind === 'event' ? (r.notifyBeforeMs ?? null) : null,
    linkSessionId: r.sessionId ?? null,
    linkHostedId: r.hostedId ?? null,
    linkProjectId: r.projectId ?? null,
    linkTicket: null,
    linkTodoId: r.todoId ?? null,
    linkUrl: r.url ?? null,
    createdBy: r.createdBy,
    createdByRef: r.createdByRef ?? null,
    createdVia: r.createdVia,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  atomic(db, () => {
    db.insert(t.reminders).values(row).run();
    addOccurrence(db, row, at, now);
  });
  return row;
}

export function getReminder(db: Db, id: string): ReminderRow | null {
  return db.select().from(t.reminders).where(eq(t.reminders.id, id)).get() ?? null;
}

const zoneOf = (r: ReminderRow) => r.tz ?? localZone();
/** It only brings a To do item back: no list shows it, and it raises nothing. */
const bringsBack = (r: ReminderRow) => r.createdVia === LATER_VIA;
const occurrenceOf = (entry: ScheduleRow) => Number(entry.rule);

/** When an occurrence fires: an event's notice ahead of its start, else its time. */
const fireAt = (r: ReminderRow, at: number) =>
  r.kind === 'event' && r.notifyBeforeMs ? at - r.notifyBeforeMs : at;

/** Adds an occurrence's entry; one already there for that time is left as it is. */
function addOccurrence(db: Db, r: ReminderRow, at: number, now: number): void {
  db.insert(t.schedules)
    .values({
      id: occurrenceId(r.id, at),
      kind: r.kind,
      action: 'notify',
      payload: null,
      targetKind: 'reminder',
      targetId: r.id,
      sessionId: r.linkSessionId,
      ruleKind: 'once',
      rule: String(at),
      tz: r.tz,
      followMacTz: 0,
      nextAt: fireAt(r, at),
      lastAt: null,
      state: 'active',
      why: null,
      missed: 'late-once',
      lateMs: REMINDER_LATE_MS,
      note: r.title,
      chain: 0,
      condition: null,
      machine: '',
      createdBy: r.createdBy,
      createdByRef: r.createdByRef,
      createdVia: r.createdVia,
      createdAt: now,
      updatedAt: now,
      cancelledAt: null,
      cancelledBy: null,
    })
    .onConflictDoNothing()
    .run();
}

/** The entries of a reminder, oldest occurrence first. */
function entriesOf(db: Db, reminderId: string, states?: readonly string[]): ScheduleRow[] {
  return db
    .select()
    .from(t.schedules)
    .where(
      and(
        eq(t.schedules.targetKind, 'reminder'),
        eq(t.schedules.targetId, reminderId),
        states ? inArray(t.schedules.state, [...states]) : undefined,
      ),
    )
    .all()
    .sort((a, b) => occurrenceOf(a) - occurrenceOf(b));
}

/** The latest run of an entry. */
function lastRun(db: Db, entryId: string): RunRow | null {
  return (
    db
      .select()
      .from(t.scheduleRuns)
      .where(eq(t.scheduleRuns.scheduleId, entryId))
      .orderBy(desc(t.scheduleRuns.attempt), desc(t.scheduleRuns.id))
      .get() ?? null
  );
}

/** A repeat's next occurrence after this one, unless a later one is already there. */
function ensureNext(db: Db, r: ReminderRow, at: number, now: number): void {
  const rule = readRepeat(r.repeat);
  if (!rule || r.deletedAt !== null || r.startAt === null) return;
  if (entriesOf(db, r.id, OPEN).some((e) => occurrenceOf(e) > at)) return;
  const next = nextOccurrence(rule, r.startAt, Math.max(at, now), zoneOf(r));
  if (next !== null) addOccurrence(db, r, next, now);
}

/** Earlier occurrences not done when a later one comes: they pass. */
function passEarlier(db: Db, r: ReminderRow, at: number, now: number): void {
  for (const e of entriesOf(db, r.id, OPEN)) {
    if (occurrenceOf(e) >= at) continue;
    if (!moveEntry(db, e.id, OPEN, 'done', { why: 'passed', lastAt: now }, now)) continue;
    const run = lastRun(db, e.id);
    if (run && run.endedAt === null) updateRun(db, run.id, { outcome: 'passed', endedAt: now });
    else addRun(db, { scheduleId: e.id, dueAt: occurrenceOf(e), outcome: 'passed', endedAt: now });
  }
}

export interface Raised {
  kind: 'reminder-due' | 'event-start';
  title: string;
  body: string;
  about: { type: 'session' | 'page'; id: string } | null;
  key: string;
}

const LATE_WORDS = {
  asleep: sayHere('shown late: the Mac was asleep at the time'),
  down: 'shown late: Vitrine was not running at the time',
} as const;

/** The span of an event's occurrence: "Fri 18 Dec 14:00 to 16:00", all day: "Fri 18 Dec, all day". */
export function spanText(r: ReminderRow, at: number, prefs: TimePrefs, now: number): string {
  const end = occurrenceEnd(r, at);
  if (r.allDay) return `${whenText(at, prefs, now).replace(/ \S+$/, '')}, all day`;
  if (end === null) return whenText(at, prefs, now);
  const sameDay = new Date(at).toDateString() === new Date(end).toDateString();
  return `${whenText(at, prefs, now)} to ${sameDay ? clockText(end, prefs) : whenText(end, prefs, now)}`;
}

const occurrenceEnd = (r: ReminderRow, at: number): number | null =>
  r.endAt !== null && r.startAt !== null ? at + (r.endAt - r.startAt) : null;

/**
 * Fires the occurrences whose time has come: a reminder is held for To do and noted once in the
 * Inbox; an event's notification is raised and the entry done. Nothing fires on a tick that saw a
 * gap (`settled` false), as for wake-ups; one that came due while the clock had stopped is shown
 * late with why, never dropped. One that brings a To do item back is done with that, unsaid.
 * Returns how many fired.
 */
export function fireReminders(
  db: Db,
  now: number,
  settled: boolean,
  raise: (n: Raised) => void,
  prefs: TimePrefs = {},
): number {
  if (!settled) return 0;
  const due = db
    .select()
    .from(t.schedules)
    .where(
      and(
        inArray(t.schedules.kind, [...KINDS]),
        eq(t.schedules.state, 'active'),
        lte(t.schedules.nextAt, now),
      ),
    )
    .orderBy(asc(t.schedules.nextAt))
    .all();
  let fired = 0;
  for (const entry of due) {
    const r = entry.targetId ? getReminder(db, entry.targetId) : null;
    if (!r || r.deletedAt !== null) {
      cancelEntry(db, entry.id, 'vitrine', 'gone', now);
      continue;
    }
    const at = occurrenceOf(entry);
    const dueAt = entry.nextAt ?? at;
    const late = now - dueAt > entry.lateMs;
    const gap = late ? gapAround(db, dueAt) : null;
    const attempt = db
      .select()
      .from(t.scheduleRuns)
      .where(eq(t.scheduleRuns.scheduleId, entry.id))
      .all().length;
    const claimed = atomic(db, () => {
      const to = r.kind === 'reminder' && !bringsBack(r) ? 'held' : 'done';
      if (!moveEntry(db, entry.id, ['active'], to, { lastAt: now, why: null }, now)) return false;
      addRun(db, {
        scheduleId: entry.id,
        dueAt,
        firedAt: now,
        outcome: late ? 'late' : 'fired',
        why: gap?.why ?? null,
        attempt: attempt + 1,
      });
      if (r.kind === 'reminder') passEarlier(db, r, at, now);
      ensureNext(db, r, at, now);
      return true;
    });
    if (!claimed) continue;
    fired++;
    if (bringsBack(r)) continue;
    const lateLine = late ? ` (${LATE_WORDS[gap?.why ?? 'down']})` : '';
    const notes = r.notes ? `\n\n${r.notes}` : '';
    const link = r.linkUrl ? `\n\n${r.linkUrl}` : '';
    if (r.kind === 'reminder') {
      raise({
        kind: 'reminder-due',
        title: `Reminder: ${r.title}`,
        body: `Due ${whenText(at, prefs, now)}${lateLine}. It waits in To do until you mark it done or snooze it.${notes}${link}`,
        about: { type: 'page', id: 'todo' },
        key: `reminder-due:${entry.id}`,
      });
    } else {
      const ahead = at > now;
      const title = ahead
        ? `${r.title} starts at ${clockText(at, prefs)}`
        : at < now - entry.lateMs
          ? `${r.title} started at ${clockText(at, prefs)}`
          : `${r.title} starts now`;
      const session = r.linkSessionId && getSession(db, r.linkSessionId) ? r.linkSessionId : null;
      raise({
        kind: 'event-start',
        title,
        body: `${spanText(r, at, prefs, now)}${lateLine}.${notes}${link}`,
        about: session ? { type: 'session', id: session } : { type: 'page', id: 'agenda' },
        key: `event-start:${entry.id}`,
      });
    }
  }
  return fired;
}

// ------------------------------------------------------------------ the owner's actions

/** The entry a reference names: an occurrence's id, or a reminder's (its due one, else the next). */
export function findOccurrence(db: Db, ref: string): ScheduleRow | null {
  const id = ref.trim();
  if (id.includes(':')) {
    const e = db.select().from(t.schedules).where(eq(t.schedules.id, id)).get();
    return e && e.targetKind === 'reminder' ? e : null;
  }
  const open = entriesOf(db, id, OPEN);
  return open.find((e) => e.state === 'held') ?? open[0] ?? null;
}

/** The reminders a reference may name by a prefix of its id (as `vitrine remind --done 3f2a`). */
export function matchReminders(db: Db, ref: string, createdByRef?: string | null): ReminderRow[] {
  const id = ref.trim().replace(/:.*$/, '');
  const want = id.startsWith('m-') ? id : `m-${id}`;
  return db
    .select()
    .from(t.reminders)
    .where(
      and(
        isNull(t.reminders.deletedAt),
        ne(t.reminders.createdVia, LATER_VIA),
        createdByRef ? eq(t.reminders.createdByRef, createdByRef) : undefined,
      ),
    )
    .all()
    .filter((r) => r.id === want || r.id.startsWith(want));
}

export type ActionResult =
  | { entry: ScheduleRow | null }
  | { error: string; status: 400 | 404 | 409 };

/**
 * Done: the occurrence leaves To do (one not due yet may be done early); a repeat's next occurrence
 * comes. An event has nothing to tick.
 */
export function doneReminder(db: Db, ref: string, now = Date.now()): ActionResult {
  const entry = findOccurrence(db, ref);
  if (!entry) return { error: `no reminder ${ref} open`, status: 404 };
  if (entry.kind === 'event') return { error: 'an event has nothing to mark done', status: 409 };
  const r = entry.targetId ? getReminder(db, entry.targetId) : null;
  if (!r) return { error: `no reminder ${ref}`, status: 404 };
  const at = occurrenceOf(entry);
  const ok = atomic(db, () => {
    if (!moveEntry(db, entry.id, OPEN, 'done', { lastAt: now, why: null }, now)) return false;
    const run = lastRun(db, entry.id);
    if (run && run.endedAt === null) updateRun(db, run.id, { outcome: 'done', endedAt: now });
    else addRun(db, { scheduleId: entry.id, dueAt: at, outcome: 'done', endedAt: now });
    ensureNext(db, r, at, now);
    return true;
  });
  if (!ok) return { error: 'it was done or cancelled already', status: 409 };
  return { entry: entriesOf(db, r.id, OPEN)[0] ?? null };
}

/** Snooze: a due (or snoozed, or upcoming) reminder comes again at `until`. */
export function snoozeReminder(db: Db, ref: string, until: number, now = Date.now()): ActionResult {
  const entry = findOccurrence(db, ref);
  if (!entry) return { error: `no reminder ${ref} open`, status: 404 };
  if (entry.kind === 'event')
    return { error: 'an event cannot be snoozed: edit its time', status: 409 };
  if (!Number.isFinite(until) || until <= now)
    return { error: 'snooze until a time ahead', status: 400 };
  const ok = atomic(db, () => {
    if (!moveEntry(db, entry.id, OPEN, 'active', { nextAt: until, why: null }, now)) return false;
    const run = lastRun(db, entry.id);
    if (run && run.endedAt === null) {
      updateRun(db, run.id, { outcome: 'snoozed', snoozedUntil: until, endedAt: now });
    } else {
      addRun(db, {
        scheduleId: entry.id,
        dueAt: occurrenceOf(entry),
        outcome: 'snoozed',
        snoozedUntil: until,
        endedAt: now,
      });
    }
    return true;
  });
  if (!ok) return { error: 'it was done or cancelled already', status: 409 };
  return { entry: db.select().from(t.schedules).where(eq(t.schedules.id, entry.id)).get() ?? null };
}

/** Cancel: the reminder or event goes, with every occurrence still open. */
export function cancelReminder(
  db: Db,
  ref: string,
  by: 'owner' | 'session' | 'vitrine' = 'owner',
  now = Date.now(),
): ActionResult {
  const id = ref.trim().replace(/:.*$/, '');
  const r = getReminder(db, id);
  if (!r || r.deletedAt !== null) return { error: `no reminder ${ref}`, status: 404 };
  atomic(db, () => {
    db.update(t.reminders)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(t.reminders.id, id))
      .run();
    for (const e of entriesOf(db, id, OPEN)) {
      cancelEntry(db, e.id, by, by === 'session' ? 'session' : 'owner', now);
    }
  });
  return { entry: null };
}

export interface ReminderPatch {
  title?: string;
  notes?: string | null;
  at?: number;
  end?: number | null;
  allDay?: boolean;
  repeat?: Repeat | null;
  notifyBeforeMs?: number | null;
  url?: string | null;
}

/**
 * Edit: the reminder's fields change; a new time, repeat or notice moves the occurrence still to
 * come (one due in To do stays there, under its new title).
 */
export function editReminder(
  db: Db,
  ref: string,
  patch: ReminderPatch,
  now = Date.now(),
): ActionResult {
  const id = ref.trim().replace(/:.*$/, '');
  const r = getReminder(db, id);
  if (!r || r.deletedAt !== null) return { error: `no reminder ${ref}`, status: 404 };
  const at = patch.at ?? r.startAt ?? now;
  const next: NewReminder = {
    kind: r.kind as ReminderKind,
    title: patch.title ?? r.title,
    notes: patch.notes === undefined ? r.notes : patch.notes,
    at,
    end:
      patch.end !== undefined
        ? patch.end
        : r.endAt !== null && r.startAt !== null
          ? at + (r.endAt - r.startAt)
          : null,
    allDay: patch.allDay ?? r.allDay === 1,
    repeat: patch.repeat === undefined ? readRepeat(r.repeat) : patch.repeat,
    tz: r.tz,
    notifyBeforeMs: patch.notifyBeforeMs === undefined ? r.notifyBeforeMs : patch.notifyBeforeMs,
    url: patch.url === undefined ? r.linkUrl : patch.url,
    createdBy: r.createdBy as NewReminder['createdBy'],
    createdVia: r.createdVia,
  };
  const timeMoved =
    patch.at !== undefined || patch.repeat !== undefined || patch.notifyBeforeMs !== undefined;
  const refused = reminderRefusal(
    { ...next, at: timeMoved ? next.at : Math.max(next.at, now + 1) },
    now,
  );
  if (refused) return { error: refused, status: 400 };
  const updated: ReminderRow = {
    ...r,
    title: oneLine(next.title),
    notes: next.notes?.trim() ? next.notes.trim() : null,
    startAt: at,
    endAt: next.end ?? null,
    allDay: next.allDay ? 1 : 0,
    repeat: next.repeat ? JSON.stringify(next.repeat) : null,
    notifyBeforeMs: next.notifyBeforeMs ?? null,
    linkUrl: next.url ?? null,
    updatedAt: now,
  };
  atomic(db, () => {
    db.update(t.reminders).set(updated).where(eq(t.reminders.id, id)).run();
    db.update(t.schedules)
      .set({ note: updated.title, updatedAt: now })
      .where(and(eq(t.schedules.targetId, id), inArray(t.schedules.state, [...OPEN])))
      .run();
    if (!timeMoved) return;
    // The occurrence to come moves: pending ones (not due, not snoozed) give way to the new time.
    for (const e of entriesOf(db, id, ['active'])) {
      if (lastRun(db, e.id)?.outcome === 'snoozed') continue;
      db.delete(t.schedules).where(eq(t.schedules.id, e.id)).run();
    }
    const rule = readRepeat(updated.repeat);
    const first = at > now || !rule ? at : nextOccurrence(rule, at, now, zoneOf(updated));
    if (first !== null) addOccurrence(db, updated, first, now);
  });
  return { entry: entriesOf(db, id, OPEN)[0] ?? null };
}

// ------------------------------------------------------------------ views

const startOfToday = (now: number) => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** An occurrence as To do and the agenda show it. */
export function reminderView(db: Db, entry: ScheduleRow, r: ReminderRow): ReminderEntry {
  const at = occurrenceOf(entry);
  const run = lastRun(db, entry.id);
  const fired = db
    .select()
    .from(t.scheduleRuns)
    .where(
      and(
        eq(t.scheduleRuns.scheduleId, entry.id),
        inArray(t.scheduleRuns.outcome, ['fired', 'late']),
      ),
    )
    .orderBy(desc(t.scheduleRuns.attempt))
    .get();
  let state: ReminderState;
  if (entry.state === 'held') state = 'due';
  else if (entry.state === 'active') state = run?.outcome === 'snoozed' ? 'snoozed' : 'upcoming';
  else if (entry.state === 'cancelled') state = 'cancelled';
  else state = r.kind === 'event' && entry.why !== 'passed' ? 'started' : 'done';
  const hosted = r.linkHostedId ? getHosted(db, r.linkHostedId) : null;
  const session = r.linkSessionId ? getSession(db, r.linkSessionId) : null;
  const maker = r.createdBy === 'session' && r.createdByRef ? getSession(db, r.createdByRef) : null;
  return {
    id: entry.id,
    reminderId: r.id,
    kind: r.kind === 'event' ? 'event' : 'reminder',
    title: r.title,
    notes: r.notes,
    at,
    end: occurrenceEnd(r, at),
    allDay: r.allDay === 1,
    state,
    nextAt: entry.state === 'active' ? entry.nextAt : null,
    snoozedUntil: state === 'snoozed' ? entry.nextAt : null,
    late: fired?.outcome === 'late' ? (fired.why === 'asleep' ? 'asleep' : 'down') : null,
    firedAt: fired?.firedAt ?? null,
    repeat: readRepeat(r.repeat),
    notifyBeforeMs: r.notifyBeforeMs,
    links: {
      sessionId: r.linkSessionId,
      hostedId: hosted ? hosted.id : null,
      sessionTitle: hosted?.title ?? session?.name ?? null,
      projectId: r.linkProjectId,
      url: r.linkUrl,
    },
    createdBy:
      r.createdBy === 'session' ? 'session' : r.createdBy === 'helper' ? 'helper' : 'owner',
    createdByTitle: r.createdBy === 'session' ? (maker?.name ?? r.createdByRef ?? null) : null,
  };
}

function viewsOf(db: Db, entries: ScheduleRow[]): ReminderEntry[] {
  const ids = [...new Set(entries.map((e) => e.targetId).filter((id): id is string => !!id))];
  if (ids.length === 0) return [];
  const rows = new Map(
    db
      .select()
      .from(t.reminders)
      .where(
        and(
          inArray(t.reminders.id, ids),
          isNull(t.reminders.deletedAt),
          ne(t.reminders.createdVia, LATER_VIA),
        ),
      )
      .all()
      .map((r) => [r.id, r]),
  );
  return entries.flatMap((e) => {
    const r = e.targetId ? rows.get(e.targetId) : null;
    return r ? [reminderView(db, e, r)] : [];
  });
}

/** Reminders that came due and are not done, for To do: the oldest due first. */
export function dueReminders(db: Db): ReminderEntry[] {
  const held = db
    .select()
    .from(t.schedules)
    .where(and(eq(t.schedules.kind, 'reminder'), eq(t.schedules.state, 'held')))
    .all()
    .sort((a, b) => occurrenceOf(a) - occurrenceOf(b));
  return viewsOf(db, held);
}

/**
 * The agenda: every occurrence still open (due first, then soonest), and today's events that
 * have begun or are under way.
 */
export function agenda(db: Db, now = Date.now()): ReminderEntry[] {
  const open = db
    .select()
    .from(t.schedules)
    .where(and(inArray(t.schedules.kind, [...KINDS]), inArray(t.schedules.state, [...OPEN])))
    .all();
  const begun = db
    .select()
    .from(t.schedules)
    .where(
      and(
        eq(t.schedules.kind, 'event'),
        eq(t.schedules.state, 'done'),
        gte(t.schedules.lastAt, startOfToday(now) - 86_400_000),
      ),
    )
    .all();
  const views = viewsOf(db, [...open, ...begun]).filter(
    (v) => v.state !== 'started' || v.at >= startOfToday(now) || (v.end ?? 0) >= now,
  );
  const rank = (v: ReminderEntry) => (v.state === 'due' ? 0 : 1);
  return views.sort((a, b) => rank(a) - rank(b) || a.at - b.at);
}

/** The settings that write times, for the server's own texts. */
export const timePrefs = (s: AppSettings): TimePrefs => ({
  timeFormat: s.timeFormat ?? 'auto',
  dateFormat: s.dateFormat ?? 'auto',
  weekStart: s.weekStart ?? 'auto',
});

// ------------------------------------------------------------------ a session's caps

/** Reminders made by sessions since `since`: by this one, and by all together. */
export function madeBySessions(
  db: Db,
  sessionId: string,
  since: number,
): { mine: number; all: number } {
  const rows = db
    .select()
    .from(t.reminders)
    .where(and(eq(t.reminders.createdBy, 'session'), gte(t.reminders.createdAt, since)))
    .all();
  return { mine: rows.filter((r) => r.createdByRef === sessionId).length, all: rows.length };
}

export interface ReminderLimits {
  perSessionDay: number;
  perDay: number;
}

export const reminderLimits = (s: AppSettings): ReminderLimits => ({
  perSessionDay: s.reminderPerSessionDay ?? 10,
  perDay: s.reminderPerDay ?? 30,
});

/** Why a session may not make another reminder today, naming the cap; null when it may. */
export function sessionReminderRefusal(
  made: { mine: number; all: number },
  limits: ReminderLimits,
): { why: string; setting: 'reminderPerSessionDay' | 'reminderPerDay' } | null {
  if (made.mine >= limits.perSessionDay) {
    return {
      why: `this session made ${made.mine} reminders today, the most one session may (${limits.perSessionDay} a day)`,
      setting: 'reminderPerSessionDay',
    };
  }
  if (made.all >= limits.perDay) {
    return {
      why: `sessions made ${made.all} reminders today, the most all sessions together may (${limits.perDay} a day)`,
      setting: 'reminderPerDay',
    };
  }
  return null;
}

/** The start of the local day that holds `now`. */
export const dayStart = startOfToday;
