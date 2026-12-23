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
import {
  agenda,
  cancelReminder,
  createReminder,
  doneReminder,
  dueReminders,
  editReminder,
  getReminder,
  type NewReminder,
  reminderRefusal,
  snoozeReminder,
} from '../src/core/reminders.ts';
import { ensureSession } from '../src/core/store.ts';
import { listTodo } from '../src/core/todo.ts';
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
