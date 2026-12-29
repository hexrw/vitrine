// Reminders and events (src/core/reminders.ts) fired by the scheduler's one clock
// (src/server/scheduler.ts) with an injected clock: a reminder due lands in To do and is noted
// once in the Inbox; Done; each Snooze; a repeat's next occurrence; an event's notification at its
// start or its notice ahead, with its span; lateness after the clock stopped; the routes.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { type Db, open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { listInbox } from '../src/core/inbox.ts';
import { archive } from '../src/core/lifecycle.ts';
import { waitForAnswers } from '../src/core/questions.ts';
import { createRecord, getRecord, updateRecord } from '../src/core/records.ts';
import {
  agenda,
  cancelReminder,
  createReminder,
  doneReminder,
  dueReminders,
  editReminder,
  getReminder,
  matchReminders,
  type NewReminder,
  reminderRefusal,
  snoozeReminder,
} from '../src/core/reminders.ts';
import { removeSessions } from '../src/core/removal.ts';
import { ensureSession } from '../src/core/store.ts';
import {
  bringBackTodo,
  closeOlder,
  closeTodo,
  DAY_MS,
  expiringSoon,
  listTodo,
  putOffTodo,
  reopenTodo,
  sweepTodo,
  todoCounts,
} from '../src/core/todo.ts';
import { reminderRoutes } from '../src/server/reminder-routes.ts';
import { Scheduler, type SchedulerDaemon } from '../src/server/scheduler.ts';
import { snoozeUntil } from '../src/shared/repeat.ts';
import type { ReminderEntry } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-reminders-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db: Db = open();
const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = new Date(2026, 11, 16, 12, 0).getTime(); // Wed 16 Dec 12:00, local
const clock = { now: T0 };
let state = 0;

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const daemon: SchedulerDaemon = {
  list: async () => [],
  prompt: async () => {
    throw new Error('no prompts here');
  },
  stop: async () => null,
  read: async () => ({ draft: null }),
  create: async () => {
    throw new Error('no creates here');
  },
  send: async () => null,
};

const scheduler = () =>
  new Scheduler({
    db,
    notify: () => {},
    daemon,
    now: () => clock.now,
    stateFile: join(HOME, `scheduler-${state++}.json`),
    settleMs: 1,
  });

/** Two ticks a normal interval apart: the first records the clock, the second fires. */
async function tickAt(s: Scheduler, at: number) {
  clock.now = at;
  return s.tick();
}

/** Arriving at a time after a jump: the tick that sees the gap fires nothing, the next one does. */
async function arrive(s: Scheduler, at: number) {
  await tickAt(s, at - 15_000);
  return tickAt(s, at);
}

const make = (r: Partial<NewReminder> & { title: string; at: number }) =>
  createReminder(
    db,
    { kind: 'reminder', createdBy: 'owner', createdVia: 'page', ...r } as NewReminder,
    clock.now,
  );

const inbox = (kind: string) =>
  listInbox(db, null, clock.now).notifications.filter((n) => n.kind === kind);

beforeEach(() => {
  clock.now = T0;
  db.sqlite.exec(
    'DELETE FROM reminders; DELETE FROM schedule_runs; DELETE FROM schedules; DELETE FROM clock_gaps; DELETE FROM notification_raises; DELETE FROM notifications;',
  );
});

describe('a reminder', () => {
  test('due: it lands in To do (and the agenda’s overdue first) and the Inbox notes it once', async () => {
    const r = make({ title: 'Review the release notes', at: T0 + HOUR });
    const s = scheduler();
    await tickAt(s, T0);
    expect(dueReminders(db)).toEqual([]);
    expect(agenda(db, clock.now)).toMatchObject([{ reminderId: r.id, state: 'upcoming' }]);
    await arrive(s, T0 + HOUR + 5 * MIN);
    const due = dueReminders(db);
    expect(due).toMatchObject([
      { reminderId: r.id, title: 'Review the release notes', state: 'due', late: null },
    ]);
    expect(listTodo(db, 'open').reminders).toMatchObject([{ reminderId: r.id }]);
    await tickAt(s, T0 + HOUR + 6 * MIN);
    const notes = inbox('reminder-due');
    expect(notes).toHaveLength(1);
    expect(notes[0]?.title).toBe('Reminder: Review the release notes');
    expect(notes[0]?.body).toContain('It waits in To do until you mark it done or snooze it.');
  });

  test('Done takes it out of To do', async () => {
    const r = make({ title: 'Pay the invoice', at: T0 + MIN });
    const s = scheduler();
    await tickAt(s, T0 + 2 * MIN);
    expect(dueReminders(db)).toHaveLength(1);
    expect(doneReminder(db, r.id, clock.now)).toEqual({ entry: null });
    expect(dueReminders(db)).toEqual([]);
    expect(doneReminder(db, r.id, clock.now)).toMatchObject({ status: 404 });
  });

  test.each(['10m', '1h', 'evening', 'morning'] as const)(
    'Snooze %s: out of To do until then, then back',
    async (choice) => {
      const r = make({ title: 'Call the bank', at: T0 + MIN });
      const s = scheduler();
      await tickAt(s, T0 + 2 * MIN);
      const until = snoozeUntil(choice, clock.now) as number;
      expect(snoozeReminder(db, r.id, until, clock.now)).toMatchObject({
        entry: { nextAt: until },
      });
      expect(dueReminders(db)).toEqual([]);
      expect(agenda(db, clock.now)).toMatchObject([{ state: 'snoozed', snoozedUntil: until }]);
      await tickAt(s, until - MIN);
      expect(dueReminders(db)).toEqual([]);
      await tickAt(s, until + MIN);
      expect(dueReminders(db)).toMatchObject([{ reminderId: r.id, state: 'due' }]);
    },
  );

  test('a snooze must end ahead of now; an event cannot be snoozed or done', () => {
    const r = make({ title: 'Call', at: T0 + MIN });
    expect(snoozeReminder(db, r.id, T0 - 1, clock.now)).toMatchObject({ status: 400 });
    const e = make({ kind: 'event', title: 'Release window', at: T0 + HOUR });
    expect(snoozeReminder(db, e.id, T0 + 2 * HOUR, clock.now)).toMatchObject({ status: 409 });
    expect(doneReminder(db, e.id, clock.now)).toMatchObject({ status: 409 });
  });

  test('a daily repeat: the next occurrence comes as one comes due; one not done passes', async () => {
    const r = make({ title: 'Standup notes', at: T0 + HOUR, repeat: { unit: 'day', n: 1 } });
    const s = scheduler();
    await tickAt(s, T0 + HOUR + MIN);
    expect(agenda(db, clock.now).map((v) => [v.state, v.at])).toEqual([
      ['due', T0 + HOUR],
      ['upcoming', new Date(2026, 11, 17, 13, 0).getTime()],
    ]);
    // Not done by the next day's: it passes; only the new one is in To do.
    await arrive(s, new Date(2026, 11, 17, 13, 1).getTime());
    expect(dueReminders(db).map((v) => v.at)).toEqual([new Date(2026, 11, 17, 13, 0).getTime()]);
    // Done: the one after is already there.
    expect(doneReminder(db, r.id, clock.now)).toMatchObject({
      entry: { rule: String(new Date(2026, 11, 18, 13, 0).getTime()) },
    });
  });

  test('Done early on a weekly repeat makes the next week’s', () => {
    const r = make({ title: 'Weekly review', at: T0 + HOUR, repeat: { unit: 'week', n: 1 } });
    expect(doneReminder(db, r.id, clock.now)).toMatchObject({
      entry: { rule: String(new Date(2026, 11, 23, 13, 0).getTime()) },
    });
  });

  test('came due while the Mac slept: shown late with why, never dropped', async () => {
    const r = make({ title: 'Water the plants', at: T0 + HOUR });
    const s = scheduler();
    await tickAt(s, T0);
    // The clock stops for three hours (no tick), then two ticks.
    await tickAt(s, T0 + 4 * HOUR);
    expect(dueReminders(db)).toEqual([]);
    await tickAt(s, T0 + 4 * HOUR + 15_000);
    expect(dueReminders(db)).toMatchObject([{ reminderId: r.id, late: 'asleep' }]);
    expect(inbox('reminder-due')[0]?.body).toContain('shown late: the Mac was asleep at the time');
  });

  test('Edit moves the occurrence to come; Cancel takes it away', () => {
    const r = make({ title: 'Renew', at: T0 + HOUR });
    expect(
      editReminder(db, r.id, { at: T0 + 3 * HOUR, title: 'Renew the domain' }, clock.now),
    ).toMatchObject({ entry: { nextAt: T0 + 3 * HOUR, note: 'Renew the domain' } });
    expect(agenda(db, clock.now)).toHaveLength(1);
    expect(editReminder(db, r.id, { at: T0 - HOUR }, clock.now)).toMatchObject({
      error: 'that time has passed',
    });
    expect(cancelReminder(db, r.id, 'owner', clock.now)).toEqual({ entry: null });
    expect(agenda(db, clock.now)).toEqual([]);
  });

  test('refusals in words', () => {
    const base: NewReminder = {
      kind: 'reminder',
      title: 'x',
      at: T0 + HOUR,
      createdBy: 'owner',
      createdVia: 'page',
    };
    expect(reminderRefusal({ ...base, title: '  ' }, T0)).toBe(
      'give a title: what to do, or what happens',
    );
    expect(reminderRefusal({ ...base, at: T0 - 1 }, T0)).toBe('that time has passed');
    expect(reminderRefusal({ ...base, end: T0 + 2 * HOUR }, T0)).toBe(
      'only an event has an end (--event)',
    );
    expect(reminderRefusal({ ...base, kind: 'event', end: T0 }, T0)).toBe(
      'the end must come after the start',
    );
    expect(reminderRefusal({ ...base, kind: 'event', notifyBeforeMs: 7 * MIN }, T0)).toBe(
      'a notice ahead is 5, 15 or 60 minutes or a day',
    );
    expect(reminderRefusal({ ...base, url: 'javascript:alert(1)' }, T0)).toBe(
      'a link is an http or https address',
    );
  });
});

describe('a To do item put off', () => {
  const SID = 's-later';
  const item = (text: string, kind: 'action' | 'question' = 'action', at = clock.now) => {
    const record = createRecord(db, SID, { kind, text }, 'agent', { now: at });
    if (!record) throw new Error('no record');
    return record.id;
  };
  const list = () => listTodo(db, 'open', clock.now);
  const open = () => list().items.map((i) => i.record.id);
  const away = () => (list().later ?? []).map((i) => [i.record.id, i.laterUntil]);
  const links = () =>
    db.sqlite
      .query<{ link_todo_id: string | null }, []>('SELECT link_todo_id FROM reminders')
      .all()
      .map((row) => row.link_todo_id);

  beforeEach(() => {
    db.sqlite.exec('DELETE FROM question_waits; DELETE FROM work_records;');
    ensureSession(db, SID, {});
  });

  test('is away until its time and in no list of reminders, then back, and nothing is raised', async () => {
    const [id, other] = [item('Reply to the review'), item('Rotate the key')];
    expect(putOffTodo(db, [id], T0 + HOUR, clock.now)).toEqual({ ids: [id], sessions: [SID] });
    expect(open()).toEqual([other]);
    expect(away()).toEqual([[id, T0 + HOUR]]);
    expect(todoCounts(db, clock.now)).toMatchObject({ reminders: 0, later: 1 });
    expect(agenda(db, clock.now)).toEqual([]);
    expect(matchReminders(db, 'm-')).toEqual([]);

    const s = scheduler();
    await arrive(s, T0 + HOUR - MIN);
    expect(away()).toHaveLength(1);
    await tickAt(s, T0 + HOUR + 10_000);
    expect(away()).toEqual([]);
    expect(open().sort()).toEqual([id, other].sort());
    const back = () => list().items.find((i) => i.record.id === id);
    expect(back()?.backAt).toBe(T0 + HOUR + 10_000);
    expect(list().items.find((i) => i.record.id === other)?.backAt).toBeUndefined();
    expect(todoCounts(db, clock.now)).toMatchObject({ reminders: 0, later: 0 });
    expect(dueReminders(db)).toEqual([]);
    expect(listInbox(db, null, clock.now).notifications).toEqual([]);
    // Changed since: it says so no more.
    updateRecord(db, id, { draft: 'Fixed.' }, 'agent', { now: clock.now + MIN });
    expect(back()?.backAt).toBeUndefined();
  });

  test('a time that passed while the clock had stopped: back on the next settled tick', async () => {
    const id = item('Read the report');
    putOffTodo(db, [id], T0 + HOUR, clock.now);
    const s = scheduler();
    await tickAt(s, T0);
    await tickAt(s, T0 + 9 * HOUR);
    expect(away()).toHaveLength(1);
    await tickAt(s, T0 + 9 * HOUR + 15_000);
    expect(list().items).toMatchObject([{ record: { id }, backAt: T0 + 9 * HOUR + 15_000 }]);
    expect(listInbox(db, null, clock.now).notifications).toEqual([]);
  });

  test('another time moves its one reminder; Back brings it back before; off again later', () => {
    const id = item('Call the bank');
    putOffTodo(db, [id], T0 + HOUR, clock.now);
    putOffTodo(db, [id], T0 + 3 * HOUR, clock.now);
    expect(away()).toEqual([[id, T0 + 3 * HOUR]]);
    expect(links()).toEqual([id]);
    expect(bringBackTodo(db, [id, 'nope'], clock.now)).toEqual({ ids: [id], sessions: [SID] });
    expect(list().items).toMatchObject([{ record: { id } }]);
    expect(list().items[0]?.backAt).toBeUndefined();
    expect(bringBackTodo(db, [id], clock.now)).toEqual({ ids: [], sessions: [] });
    putOffTodo(db, [id], T0 + 2 * HOUR, clock.now);
    expect(away()).toEqual([[id, T0 + 2 * HOUR]]);
  });

  test('its session changes it: back at once; the same words again, or the owner’s edit: not', () => {
    const id = item('Post the note');
    putOffTodo(db, [id], T0 + HOUR, clock.now);
    updateRecord(db, id, { text: 'Post the note' }, 'agent', { now: clock.now });
    updateRecord(db, id, { why: 'They asked' }, 'owner', { now: clock.now });
    expect(away()).toHaveLength(1);
    updateRecord(db, id, { draft: 'Shipped.' }, 'agent', { now: clock.now });
    expect(away()).toEqual([]);
    expect(open()).toEqual([id]);
  });

  test('a call starts to wait on it: back at once, and it cannot be put off meanwhile', async () => {
    const id = item('Blue or green?', 'question');
    putOffTodo(db, [id], Date.now() + HOUR);
    const stop = new AbortController();
    const waited = waitForAnswers(db, [id], { seconds: 60, signal: stop.signal, pollMs: 5 });
    await Bun.sleep(10);
    expect(away()).toEqual([]);
    expect(putOffTodo(db, [id], Date.now() + HOUR)).toEqual({ ids: [], sessions: [] });
    stop.abort();
    await waited;
    expect(putOffTodo(db, [id], Date.now() + HOUR).ids).toEqual([id]);
  });

  test('closing it, by the owner or its session, ends that; reopened, it is on the list', async () => {
    const [mine, theirs] = [item('One'), item('Two')];
    putOffTodo(db, [mine, theirs], T0 + HOUR, clock.now);
    closeTodo(db, [mine], 'dropped', 'owner', { now: clock.now });
    updateRecord(db, theirs, { state: 'done' }, 'agent', { now: clock.now });
    expect(todoCounts(db, clock.now).later).toBe(0);
    reopenTodo(db, [mine], { now: clock.now });
    expect(open()).toEqual([mine]);
    await arrive(scheduler(), T0 + HOUR + MIN);
    expect(list().items[0]?.backAt).toBeUndefined();
    expect(putOffTodo(db, [theirs], T0 + 2 * HOUR, clock.now).ids).toEqual([]);
  });

  test('it does not expire while away, nor in the three days after; older ones leave it alone', async () => {
    const id = item('Plan the move');
    const until = T0 + 40 * DAY_MS;
    putOffTodo(db, [id], until, clock.now);
    clock.now = T0 + 35 * DAY_MS;
    expect(list().later?.[0]?.expiresAt).toBe(until + 3 * DAY_MS);
    expect(expiringSoon(db, SID, clock.now)).toEqual([]);
    expect(sweepTodo(db, clock.now).expired).toEqual([]);
    expect(closeOlder(db, 7, clock.now).closed).toBe(0);

    await arrive(scheduler(), until);
    expect(list().items).toMatchObject([{ record: { id }, expiresAt: until + 3 * DAY_MS }]);
    expect(expiringSoon(db, SID, until).map((r) => r.id)).toEqual([id]);
    expect(sweepTodo(db, until + 2.9 * DAY_MS).expired).toEqual([]);
    expect(sweepTodo(db, until + 3.1 * DAY_MS).expired.map((r) => r.id)).toEqual([id]);

    // Brought back by hand past its day: the same three days.
    clock.now = T0;
    const other = item('Tidy the board');
    putOffTodo(db, [other], until, clock.now);
    bringBackTodo(db, [other], T0 + 35 * DAY_MS);
    expect(sweepTodo(db, T0 + 37 * DAY_MS).expired).toEqual([]);
    expect(sweepTodo(db, T0 + 39 * DAY_MS).expired.map((r) => r.id)).toEqual([other]);
  });

  test('twenty at once, soonest back first', async () => {
    const ids = Array.from({ length: 20 }, (_, n) => item(`Item ${n}`));
    putOffTodo(db, ids.slice(0, 10), T0 + 2 * HOUR, clock.now);
    putOffTodo(db, ids.slice(10), T0 + HOUR, clock.now);
    expect(away().map(([, until]) => until)).toEqual([
      ...Array(10).fill(T0 + HOUR),
      ...Array(10).fill(T0 + 2 * HOUR),
    ]);
    expect(todoCounts(db, clock.now).later).toBe(20);
    expect(open()).toEqual([]);
    await arrive(scheduler(), T0 + 2 * HOUR + MIN);
    expect(open()).toHaveLength(20);
    expect(listInbox(db, null, clock.now).notifications).toEqual([]);
  });

  test('a session removed for good: the link is cleared, and what is left says and raises nothing', async () => {
    const gone = item('Ask about the invoice 4711');
    putOffTodo(db, [gone], T0 + HOUR, clock.now);
    archive(db, [SID], 'owner');
    db.sqlite.query("UPDATE sessions SET status = 'ended' WHERE id = ?").run(SID);
    expect(removeSessions(db, [SID]).sessions).toEqual([SID]);
    expect(getRecord(db, gone)).toBeNull();
    expect(links()).toEqual([null]);
    // Had its entry still been to come.
    db.sqlite.exec(
      "UPDATE schedules SET state = 'active', next_at = 1; UPDATE reminders SET deleted_at = NULL",
    );
    expect(JSON.stringify(db.sqlite.query('SELECT * FROM reminders').all())).not.toContain('4711');
    expect(agenda(db, clock.now)).toEqual([]);
    await tickAt(scheduler(), T0 + MIN);
    expect(dueReminders(db)).toEqual([]);
    expect(listInbox(db, null, clock.now).notifications).toEqual([]);
  });
});

describe('an event', () => {
  test('raises an Inbox notification at its notice ahead, with its span, and stays on the agenda today', async () => {
    ensureSession(db, 's-ev', {});
    const e = make({
      kind: 'event',
      title: 'Release window',
      at: T0 + 2 * HOUR,
      end: T0 + 4 * HOUR,
      notifyBeforeMs: 15 * MIN,
      sessionId: 's-ev',
    });
    const s = scheduler();
    await tickAt(s, T0 + 2 * HOUR - 20 * MIN);
    expect(inbox('event-start')).toEqual([]);
    await arrive(s, T0 + 2 * HOUR - 14 * MIN);
    const [n] = inbox('event-start');
    expect(n?.title).toBe('Release window starts at 14:00');
    expect(n?.body).toContain('14:00 to 16:00');
    expect(n?.about).toMatchObject({ type: 'session', id: 's-ev' });
    expect(dueReminders(db)).toEqual([]);
    await arrive(s, T0 + 3 * HOUR);
    expect(agenda(db, clock.now)).toMatchObject([{ reminderId: e.id, state: 'started' }]);
  });

  test('without a notice: at its start, pointing at the agenda', async () => {
    make({ kind: 'event', title: 'Offsite', at: T0 + HOUR });
    const s = scheduler();
    await tickAt(s, T0 + HOUR + 10_000);
    expect(inbox('event-start')[0]).toMatchObject({
      title: 'Offsite starts now',
      about: { type: 'page', id: 'agenda' },
    });
  });
});

describe('the store', () => {
  test('a reminder linked to a hosted session names it', () => {
    const h = createHosted(db, {
      cwd: '/Users/me/Work/shop',
      title: 'Deploy check',
      state: 'running',
      origin: 'new',
      claudeSessionId: null,
    });
    make({ title: 'Look at the deploy', at: T0 + HOUR, hostedId: h.id });
    expect(agenda(db, clock.now)[0]?.links).toMatchObject({
      hostedId: h.id,
      sessionTitle: 'Deploy check',
    });
  });
});

describe('the routes', () => {
  const app = new Hono();
  let notified = 0;
  reminderRoutes(app, db, { notify: () => notified++ });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };

  test('make by a time phrase, list, snooze, edit, done, cancel; refusals in words', async () => {
    const made = await call('POST', '/api/reminders', { title: 'Check the deploy', when: 'in 2h' });
    expect(made.status).toBe(200);
    const reminder = made.json.reminder as ReminderEntry;
    expect(reminder).toMatchObject({
      title: 'Check the deploy',
      state: 'upcoming',
      createdBy: 'owner',
    });
    expect(notified).toBe(1);
    const list = await call('GET', '/api/reminders');
    expect((list.json.items as ReminderEntry[]).map((i) => i.id)).toEqual([reminder.id]);
    const snoozed = await call('POST', `/api/reminders/${reminder.reminderId}/snooze`, {
      choice: '1h',
    });
    expect((snoozed.json.reminder as ReminderEntry).state).toBe('snoozed');
    const edited = await call('PATCH', `/api/reminders/${reminder.reminderId}`, {
      title: 'Check it',
    });
    expect((edited.json.reminder as ReminderEntry).title).toBe('Check it');
    const done = await call('POST', `/api/reminders/${reminder.reminderId}/done`);
    expect(done).toEqual({ status: 200, json: { reminder: null } });
    expect((await call('POST', `/api/reminders/${reminder.reminderId}/cancel`)).status).toBe(200);
    expect((await call('POST', `/api/reminders/${reminder.reminderId}/cancel`)).json).toEqual({
      error: `no reminder ${reminder.reminderId}`,
    });
    expect(
      (await call('POST', '/api/reminders', { title: 'x', when: 'someday' })).json.error,
    ).toContain('not understood: someday');
    expect((await call('POST', '/api/reminders', { title: '', when: 'in 1h' })).json).toEqual({
      error: 'give a title: what to do, or what happens',
    });
    expect(
      (await call('POST', '/api/reminders/m-12345678/snooze', { choice: 'later' })).status,
    ).toBe(400);
    expect((await call('POST', '/api/reminders/nope/done')).status).toBe(400);
  });

  test('an event with an end; a session’s Remind me links it', async () => {
    const h = createHosted(db, {
      cwd: '/Users/me/Work/shop',
      title: 'Fix the cart',
      state: 'running',
      origin: 'new',
      claudeSessionId: 's-cart',
    });
    const ev = await call('POST', '/api/reminders', {
      kind: 'event',
      title: 'Release window',
      when: 'in 3h',
      until: 'in 5h',
      notifyBeforeMs: 15 * MIN,
    });
    expect(ev.json.reminder).toMatchObject({ kind: 'event', notifyBeforeMs: 15 * MIN });
    // Made in another zone, a repeat keeps that zone; one that is none is refused.
    const zoned = await call('POST', '/api/reminders', {
      title: 'Stretch',
      at: T0 + HOUR,
      repeat: { unit: 'day', n: 1 },
      tz: 'America/New_York',
    });
    expect(zoned.status).toBe(200);
    const zonedId = (zoned.json.reminder as ReminderEntry).reminderId;
    expect(getReminder(db, zonedId)?.tz).toBe('America/New_York');
    const nowhere = { title: 'x', at: Date.now() + HOUR, tz: 'Nowhere/Town' };
    expect((await call('POST', '/api/reminders', nowhere)).json).toEqual({
      error: 'no time zone Nowhere/Town',
    });
    const linked = await call('POST', '/api/reminders', {
      title: 'Answer the review',
      when: 'in 1h',
      hostedId: h.id,
      via: 'menu',
    });
    expect((linked.json.reminder as ReminderEntry).links).toMatchObject({
      hostedId: h.id,
      sessionId: 's-cart',
      sessionTitle: 'Fix the cart',
    });
  });
});
