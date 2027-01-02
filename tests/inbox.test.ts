// The Inbox: raising a notification, folding by key, once, muted kinds, expiry on a set clock,
// what a session or the outside may send (kinds, keys scoped to the sender, the rate limit,
// untrusted text capped and kept as text, what it is about looked up), the owner's marks, the
// counts the board carries, the API's checks, and `vitrine notify` inside a session and outside.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createCarryOn } from '../src/core/after-sleep-store.ts';
import { giveAnswer, sendFailed } from '../src/core/answers.ts';
import { type Db, open } from '../src/core/db.ts';
import { toHosted } from '../src/core/hosted.ts';
import {
  BODY_MAX,
  DAY_MS,
  dismiss,
  foldTogether,
  getNotification,
  InboxError,
  inboxSummary,
  LIST_MAX,
  listInbox,
  markRead,
  PAGE_MAX,
  RATE_MAX,
  RATE_WINDOW_MS,
  raiseNotification,
  restoreMarks,
  sendNotification,
  sessionInboxMarks,
  settleInbox,
  sweepInbox,
  TITLE_MAX,
} from '../src/core/inbox.ts';
import { createRecord } from '../src/core/records.ts';
import { createReminder, doneReminder, fireReminders } from '../src/core/reminders.ts';
import {
  acceptProposal,
  addRoutineRun,
  createRoutine,
  deleteRoutine,
  dismissProposal,
  pauseRoutine,
  resumeRoutine,
  skipNext,
  updateRoutineRun,
} from '../src/core/routines.ts';
import { cancelEntry, createWake, moveEntry } from '../src/core/schedule-store.ts';
import * as t from '../src/core/schema.ts';
import {
  getSettings,
  parseSettingsPatch,
  resetSettings,
  setSettings,
} from '../src/core/settings.ts';
import * as store from '../src/core/store.ts';
import { createTeam, dissolveTeam } from '../src/core/teams.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import {
  CacheWatch,
  FinishedWatch,
  InboxEvents,
  noteDaemon,
  noteHerdr,
  noteLifecycle,
  notePluginUpdates,
  noteResumed,
  noteSchema,
} from '../src/server/inbox-events.ts';
import { ACT_ROUTES, actMethod, forDevice } from '../src/server/inbox-routes.ts';
import { routeAnswer } from '../src/server/mac-only.ts';
import { NO_SESSION_MARKS, NO_SESSION_SETS, toPage } from '../src/server/owner-table.ts';
import type {
  BoardResponse,
  ChatRequest,
  HostedSession,
  InboxAct,
  InboxChangeResponse,
  InboxResponse,
  InboxSendResponse,
  RoutineWhen,
} from '../src/shared/types.ts';
import { deviceRequest, LOOPBACK } from './device-request.ts';
import { makeCli } from './run-cli.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-inbox-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');

let db: Db;
let app: ReturnType<typeof createApp>;
/** The Claude Code session the next request is traced to; null for a person's browser. */
let session: string | null = null;
const hub = new ChangeHub(1);
const told: (string[] | null)[] = [];
/** The test's clock. */
const T0 = Date.UTC(2026, 0, 1, 9);
const PROJECT = '01900000-0000-7000-8000-000000000001';

beforeAll(() => {
  db = open();
  for (const id of ['cart', 'docs', 'sender', 'api', 'quiet']) store.ensureSession(db, id);
  db.insert(t.projects).values({ id: PROJECT, name: 'shop', createdAt: 1, updatedAt: 1 }).run();
  store.setSession(db, 'cart', { name: 'Fix the cart total', ticket: 'SHOP-7' });
  db.update(t.sessions).set({ projectId: PROJECT }).run();
  app = createApp({
    db,
    hub,
    webRoot: join(HOME, 'web'),
    findSession: async () => (session ? { sessionId: session, cwd: null, pid: 2 } : null),
  });
  hub.subscribe((_at, sessions) => {
    told.push(sessions);
  });
});

afterAll(() => {
  hub.close();
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const clear = () => {
  db.delete(t.notifications).run();
  db.delete(t.notificationRaises).run();
};

describe('raising', () => {
  test('stores a notification with its kind, severity, about and times, unread', () => {
    clear();
    const r = raiseNotification(
      db,
      {
        kind: 'master-checkin',
        title: 'shop-tools 1.3 is out',
        body: 'From 1.2.',
        about: { type: 'plugin', id: 'shop-tools@acme' },
      },
      { now: T0 },
    );
    expect(r.outcome).toBe('added');
    const n = getNotification(db, r.id ?? '');
    expect(n).toMatchObject({
      kind: 'master-checkin',
      title: 'shop-tools 1.3 is out',
      body: 'From 1.2.',
      severity: 'info',
      from: 'vitrine',
      count: 1,
      createdAt: T0,
      latestAt: T0,
      readAt: null,
      about: { type: 'plugin', label: 'shop-tools', path: '/skills/plugins/shop-tools%40acme' },
    });
  });

  test('a second raise with the key folds: count, latest time, unread and back from dismissed', () => {
    clear();
    const input = { kind: 'done', title: 'Store at schema 18', key: 'store:18' };
    const first = raiseNotification(db, input, { now: T0 });
    markRead(db, [first.id ?? ''], true, T0 + 1);
    dismiss(db, [first.id ?? ''], T0 + 2);
    const again = raiseNotification(
      db,
      { ...input, title: 'Store at schema 18, again' },
      { now: T0 + 60_000 },
    );
    expect(again).toMatchObject({ outcome: 'folded', id: first.id });
    expect(listInbox(db).notifications).toHaveLength(1);
    expect(getNotification(db, first.id ?? '')).toMatchObject({
      count: 2,
      createdAt: T0,
      latestAt: T0 + 60_000,
      readAt: null,
      title: 'Store at schema 18, again',
    });
    // once: a raise for a state that still holds changes nothing.
    expect(raiseNotification(db, input, { now: T0 + 120_000, once: true }).outcome).toBe('kept');
    expect(getNotification(db, first.id ?? '')?.count).toBe(2);
  });

  test('after a start, one notice per kind: the second of a kind folds the first into it', () => {
    clear();
    const raise = (kind: string, title: string, now: number) =>
      raiseNotification(db, { kind, title, key: `${kind}:${title}` }, { now, once: true });
    const shown = () =>
      listInbox(db)
        .notifications.map((n) => `${n.title} x${n.count}`)
        .sort();
    foldTogether(db, 'start-1', T0 + 60_000);
    expect(raise('wake-held', 'Wake-up held: Cart', T0).outcome).toBe('added');
    expect(raise('store', 'The store moved', T0).outcome).toBe('added');
    expect(raise('wake-held', 'Wake-up held: Docs', T0 + 1).outcome).toBe('folded');
    expect(shown()).toEqual(['2 wake-ups held x2', 'The store moved x1']);
    expect(raise('wake-held', 'Wake-up held: Api', T0 + 2).outcome).toBe('folded');
    // Told once each, though they are folded away.
    expect(raise('wake-held', 'Wake-up held: Cart', T0 + 3).outcome).toBe('kept');
    expect(shown()).toEqual(['3 wake-ups held x3', 'The store moved x1']);
    // Remote access's notices always stand alone; what comes after the window does too.
    raise('remote-access', 'Phone paired', T0 + 4);
    raise('remote-access', 'Tablet paired', T0 + 5);
    raise('remote-device', 'Phone revoked', T0 + 6);
    raise('remote-device', 'Tablet revoked', T0 + 7);
    raise('wake-held', 'Wake-up held: Later', T0 + 61_000);
    expect(shown()).toEqual([
      '3 wake-ups held x3',
      'Phone paired x1',
      'Phone revoked x1',
      'Tablet paired x1',
      'Tablet revoked x1',
      'The store moved x1',
      'Wake-up held: Later x1',
    ]);
    foldTogether(db, 'over', 0);
  });

  test('several folded into one: each it names keeps its own page, however different', () => {
    clear();
    const raise = (
      title: string,
      about: Parameters<typeof raiseNotification>[1]['about'],
      at: number,
    ) =>
      raiseNotification(
        db,
        { kind: 'wake-held', title, about, key: `wake-held:${at}` },
        { now: at },
      );
    foldTogether(db, 'pages', T0 + 60_000);
    raise('Held: Cart', { type: 'session', id: 'cart' }, T0);
    expect(listInbox(db).notifications[0]?.members).toBeUndefined();
    raise('Held: shop', { type: 'project', id: PROJECT }, T0 + 1);
    raise('Held: nothing', null, T0 + 2);
    // One title twice: each line has its own page.
    raise('Held: Cart', { type: 'session', id: 'docs' }, T0 + 3);
    const [folded, ...others] = listInbox(db).notifications;
    expect(others).toHaveLength(0);
    // Their pages differ, so the notice itself has none.
    expect(folded).toMatchObject({ count: 4, about: null });
    expect(folded?.members).toEqual([
      { title: 'Held: Cart', path: '/s/cart' },
      { title: 'Held: shop', path: `/p/${PROJECT}` },
      { title: 'Held: nothing', path: null },
      { title: 'Held: Cart', path: '/s/docs' },
    ]);
    // Beyond eight the body counts the rest, which have no line and no link.
    for (let i = 4; i < 10; i += 1) raise(`Held: ${i}`, { type: 'session', id: 'api' }, T0 + i);
    const more = listInbox(db).notifications[0];
    expect(more?.body?.split('\n').at(-1)).toBe('and 2 more');
    expect(more?.members).toHaveLength(8);
    expect(more?.members?.at(-1)).toEqual({ title: 'Held: 7', path: '/s/api' });
    foldTogether(db, 'over', 0);
  });

  test('a muted kind keeps nothing; unmuted it comes in again', () => {
    clear();
    setSettings(db, { inboxMuted: ['store'] });
    expect(raiseNotification(db, { kind: 'store', title: 'Muted' }).outcome).toBe('muted');
    expect(listInbox(db).notifications).toHaveLength(0);
    resetSettings(db, ['inboxMuted']);
    // The cache kind is off by default.
    expect(raiseNotification(db, { kind: 'cache', title: 'Off by default' }).outcome).toBe('muted');
    expect(raiseNotification(db, { kind: 'store', title: 'On' }).outcome).toBe('added');
  });

  test('what it is about must be there; its link is built from what was found', () => {
    clear();
    expect(() =>
      raiseNotification(db, { kind: 'note', title: 'x', about: { type: 'session', id: 'nobody' } }),
    ).toThrow(InboxError);
    expect(() =>
      raiseNotification(db, { kind: 'note', title: 'x', about: { type: 'page', id: 'evil' } }),
    ).toThrow(/no page evil/);
    expect(() =>
      raiseNotification(db, {
        kind: 'note',
        title: 'x',
        about: { type: 'plugin', id: '../../x@y' },
      }),
    ).toThrow(InboxError);
    const ids = [
      raiseNotification(db, { kind: 'note', title: 's', about: { type: 'session', id: 'cart' } }),
      raiseNotification(db, { kind: 'note', title: 'p', about: { type: 'project', id: PROJECT } }),
      raiseNotification(db, {
        kind: 'note',
        title: 'k',
        about: { type: 'setting', id: 'helperDailyBudgetUsd' },
      }),
      raiseNotification(db, { kind: 'note', title: 'g', about: { type: 'page', id: 'usage' } }),
    ].map((r) => r.id ?? '');
    expect(ids.map((id) => getNotification(db, id)?.about)).toEqual([
      { type: 'session', id: 'cart', label: 'SHOP-7 Fix the cart total', path: '/s/cart' },
      { type: 'project', id: PROJECT, label: 'shop', path: `/p/${PROJECT}` },
      {
        type: 'setting',
        id: 'helperDailyBudgetUsd',
        label: 'Daily limit',
        path: '/settings?q=Daily%20limit',
      },
      { type: 'page', id: 'usage', label: 'Usage', path: '/usage' },
    ]);
    expect(getNotification(db, ids[0] ?? '')?.sessionId).toBe('cart');
  });

  test('an Inbox nothing ever came to says so; one with every notice dismissed does not', () => {
    clear();
    expect(listInbox(db)).toMatchObject({ notifications: [], unread: 0, nothingYet: true });
    raiseNotification(db, { kind: 'note', title: 'one' }, { now: T0 });
    expect(listInbox(db).nothingYet).toBeUndefined();
    // About one session with none: the Inbox itself is not new.
    expect(listInbox(db, 'quiet')).toMatchObject({ notifications: [] });
    expect(listInbox(db, 'quiet').nothingYet).toBeUndefined();
    db.update(t.notifications).set({ dismissedAt: T0 }).run();
    expect(listInbox(db).notifications).toEqual([]);
    expect(listInbox(db).nothingYet).toBeUndefined();
  });

  test('the sweep removes what was last raised longer ago than the days kept', () => {
    clear();
    setSettings(db, { inboxKeepDays: 7 });
    raiseNotification(db, { kind: 'note', title: 'old' }, { now: T0 });
    raiseNotification(db, { kind: 'note', title: 'kept', key: 'k' }, { now: T0 });
    raiseNotification(db, { kind: 'note', title: 'kept', key: 'k' }, { now: T0 + 5 * DAY_MS });
    expect(sweepInbox(db, T0 + 8 * DAY_MS)).toBe(1);
    expect(listInbox(db).notifications.map((n) => n.title)).toEqual(['kept']);
    resetSettings(db, ['inboxKeepDays']);
  });
});

const routine = (
  name: string,
  proposedBy: string | null = null,
  when: RoutineWhen = { kind: 'demand' },
) =>
  createRoutine(
    db,
    {
      name,
      action: 'start',
      prompt: 'Review what merged',
      cwd: '/Users/me/shop',
      when,
      createdBy: proposedBy ? 'session' : 'owner',
      createdByRef: proposedBy,
      createdVia: 'command',
      state: proposedBy ? 'proposed' : 'active',
    },
    T0,
  );

/** A run of a routine, `minutes` after T0. */
const ran = (routineId: string, outcome: string, minutes = 0, scheduleId?: string) =>
  addRoutineRun(db, {
    routineId,
    scheduleId: scheduleId ?? null,
    trigger: 'schedule',
    dueAt: T0 + minutes * 60_000,
    outcome,
  });

/** A held wake-up of a session Vitrine runs, or a held carry-on after the Mac slept. */
let made = 0;
const heldWake = (hostedId: string | null = 'h1') => {
  const id = `w-${String(++made).padStart(8, '0')}`;
  const action = hostedId ? 'wake' : 'notify';
  createWake(
    db,
    { id, action, hostedId, sessionId: 'cart', at: T0, note: 'x', chain: 0, payload: null },
    T0,
  );
  moveEntry(db, id, ['active'], 'held', { why: 'missed' }, T0);
  return id;
};
const heldCarryOn = (hostedId: string, stopKey: string, at = T0) => {
  const payload = { stopKey, stopAt: at, apiError: null, tokens: null, coldUsd: null, model: null };
  const row = createCarryOn(
    db,
    { hostedId, sessionId: 'cart', state: 'held', why: 'missed', payload },
    at,
  );
  return row?.id ?? '';
};

/** Raises one of a kind under its own key; its id. */
const keyed = (kind: string, key: string, more: object = {}, now = T0) =>
  raiseNotification(db, { kind, title: `${kind} ${key}`, key, ...more }, { now }).id ?? '';

describe('what can be done about one', () => {
  const acts = (id: string) => getNotification(db, id)?.acts;

  test('missed: Run now while the missed run is still the newest', () => {
    clear();
    const r = routine('Nightly');
    ran(r.id, 'missed', 0, `${r.id}:1`);
    const id = keyed('routine-missed', `routine-missed:${r.id}:1`);
    expect(acts(id)).toEqual([{ act: 'run', id: r.id }]);
    // The next one was missed too: its own notice has the button.
    ran(r.id, 'missed', 60, `${r.id}:2`);
    const next = keyed('routine-missed', `routine-missed:${r.id}:2`);
    expect(acts(id)).toEqual([]);
    expect(acts(next)).toEqual([{ act: 'run', id: r.id }]);
    ran(r.id, 'done', 61);
    expect(acts(next)).toEqual([]);
    const gone = routine('Gone');
    ran(gone.id, 'missed', 0, `${gone.id}:1`);
    const last = keyed('routine-missed', `routine-missed:${gone.id}:1`);
    deleteRoutine(db, gone.id, T0);
    expect(acts(last)).toEqual([]);
  });

  test('paused by failures: Resume, until it is resumed; a later pause has its own notice', () => {
    clear();
    const r = routine('Weekly');
    pauseRoutine(db, r.id, 'failures', T0);
    const id = keyed('routine-paused', `routine-paused:${r.id}:${T0}`);
    expect(acts(id)).toEqual([{ act: 'resume', id: r.id }]);
    resumeRoutine(db, r.id, T0 + 1);
    expect(acts(id)).toEqual([]);
    pauseRoutine(db, r.id, 'owner', T0 + 2);
    expect(acts(id)).toEqual([]);
    resumeRoutine(db, r.id, T0 + 3);
    pauseRoutine(db, r.id, 'failures', T0 + 4);
    expect(acts(id)).toEqual([]);
    expect(acts(keyed('routine-paused', `routine-paused:${r.id}:${T0 + 4}`))).toHaveLength(1);
  });

  test('proposed: Accept then Decline, until either is done', () => {
    for (const settle of [acceptProposal, dismissProposal]) {
      clear();
      const r = routine('Proposed', 'docs');
      const id = keyed('routine-proposed', `routine-proposed:${r.id}`);
      expect(acts(id)).toEqual([
        { act: 'accept', id: r.id },
        { act: 'decline', id: r.id },
      ]);
      settle(db, r.id, T0 + 1);
      expect(acts(id)).toEqual([]);
    }
  });

  test('failed, refused or stopped at a limit: Run now while the routine is active', () => {
    clear();
    const r = routine('Hourly');
    const ids = ['routine-failed', 'routine-limit', 'routine-refused'].map((word) =>
      keyed('routine-failed', `${word}:${ran(r.id, 'failed').id}`),
    );
    expect(ids.map(acts)).toEqual(ids.map(() => [{ act: 'run', id: r.id }]));
    pauseRoutine(db, r.id, 'owner', T0);
    expect(ids.map(acts)).toEqual([[], [], []]);
  });

  test('a held wake-up: Wake now; a held carry-on: Carry on; none once it is held no more', () => {
    clear();
    const wake = heldWake();
    const id = keyed('wake-held', `wake-held:${wake}`);
    expect(acts(id)).toEqual([{ act: 'wake', id: wake }]);
    cancelEntry(db, wake, 'owner', 'owner', T0 + 1);
    expect(acts(id)).toEqual([]);
    // One for a session Vitrine does not run cannot be woken from here.
    expect(acts(keyed('wake-held', `wake-held:${heldWake(null)}`))).toEqual([]);

    // Its notice is the session's: the newest stop still held is the one to carry on.
    heldCarryOn('h2', 'one');
    const newest = heldCarryOn('h2', 'two', T0 + 5);
    const carry = keyed('after-sleep', 'after-sleep:h2');
    expect(acts(carry)).toEqual([{ act: 'carryOn', id: newest }]);
    db.delete(t.schedules).run();
    expect(acts(carry)).toEqual([]);
  });

  test('no other kind has any, nor one that stands for several', () => {
    clear();
    expect(getNotification(db, keyed('store', 'store:18'))).not.toHaveProperty('acts');
    foldTogether(db, 'acts', T0 + 60_000);
    keyed('wake-held', `wake-held:${heldWake()}`);
    const folded = keyed('wake-held', `wake-held:${heldWake()}`);
    foldTogether(db, 'over', 0);
    expect(getNotification(db, folded)?.count).toBe(2);
    expect(getNotification(db, folded)).not.toHaveProperty('acts');
    db.delete(t.schedules).run();
  });

  test('team-made: ends the team, on a paired device too, until it is ended', async () => {
    clear();
    const id = createTeam(db, { name: 'Checkout' }, { by: 'session', move: false, most: 12 });
    const made = keyed('team-made', `team-made:${id}`);
    expect(acts(made)).toEqual([{ act: 'endTeam', id }]);
    const res = await app.fetch(deviceRequest('/api/inbox'), LOOPBACK);
    const [n] = ((await res.json()) as InboxResponse).notifications;
    expect(n?.acts).toEqual([{ act: 'endTeam', id }]);
    dissolveTeam(db, id, 'owner');
    expect(acts(made)).toEqual([]);
    db.delete(t.teams).run();
  });

  test('a paired device gets the acts whose routes it may use', async () => {
    clear();
    const r = routine('Phone', 'docs');
    const id = keyed('routine-proposed', `routine-proposed:${r.id}`);
    const res = await app.fetch(deviceRequest('/api/inbox'), LOOPBACK);
    const [n] = ((await res.json()) as InboxResponse).notifications;
    expect(n).toMatchObject({ id, acts: [{ act: 'accept' }, { act: 'decline' }] });
    // Every act calls a route that has an answer for a device.
    for (const act of Object.keys(ACT_ROUTES) as InboxAct['act'][]) {
      expect([act, routeAnswer(actMethod(act), ACT_ROUTES[act]('x-1'))]).not.toEqual([act, null]);
    }
    if (!n) throw new Error('no notification');
    const noAccept = forDevice(n, (_method, path) => path.endsWith('/accept'));
    expect(noAccept.acts).toEqual([{ act: 'decline', id: r.id }]);
    // None left is not a settled matter.
    expect(forDevice(n, () => true)).not.toHaveProperty('acts');
    expect(forDevice({ ...n, acts: [] }, () => true).acts).toEqual([]);
  });
});

describe('about a routine', () => {
  const raise = (kind: string, id: string, at = T0) =>
    raiseNotification(
      db,
      { kind, title: `${kind} ${id}`, about: { type: 'routine', id }, key: `${kind}:${id}` },
      { now: at },
    ).id;
  const shown = (id: string | null) => (id ? getNotification(db, id) : null);

  test.each(['routine-missed', 'routine-paused', 'routine-failed', 'routine-proposed'])(
    '%s leads to its runs, and nowhere once the routine is deleted or declined',
    (kind) => {
      clear();
      const r = routine('Daily review');
      const id = raise(kind, r.id);
      const path = `/routines?runs=${r.id}`;
      expect(shown(id)?.about).toEqual({ type: 'routine', id: r.id, label: 'Daily review', path });
      for (const state of ['deleted', 'dismissed']) {
        db.update(t.routines).set({ state }).where(eq(t.routines.id, r.id)).run();
        expect(shown(id)?.about).toMatchObject({ label: 'Daily review', path: null });
      }
      // A run that ends after its routine was deleted is told all the same.
      expect(raise(kind, r.id, T0 + 1)).toBe(id);
      expect(shown(id)?.count).toBe(2);
    },
  );

  test('a proposal shows on the session that made it too; any other is about no session', () => {
    clear();
    expect(shown(raise('routine-proposed', routine('Weekly', 'docs').id))?.sessionId).toBe('docs');
    // The session is gone from the store.
    expect(shown(raise('routine-proposed', routine('Other', 'gone').id))?.sessionId).toBeNull();
    expect(shown(raise('routine-paused', routine('Mine').id))?.sessionId).toBeNull();
  });

  test('several missed at once lead to the Routines page, each title to its own', () => {
    clear();
    const [a, b] = [routine('One'), routine('Two')];
    foldTogether(db, 'missed', T0 + 60_000);
    raise('routine-missed', a.id);
    raise('routine-missed', b.id, T0 + 1);
    foldTogether(db, 'over', 0);
    const [folded, ...others] = listInbox(db).notifications;
    expect(others).toHaveLength(0);
    expect(folded?.about).toMatchObject({ type: 'page', id: 'routines', path: '/routines' });
    expect(folded?.members?.map((m) => m.path)).toEqual([
      `/routines?runs=${a.id}`,
      `/routines?runs=${b.id}`,
    ]);
  });

  test('one that never was is refused, and a session names none itself', () => {
    clear();
    expect(() => raise('routine-missed', 'r-00000000')).toThrow(/no routine r-00000000/);
    expect(() =>
      sendNotification(db, { title: 'x', about: `routine:${routine('Mine').id}` }, 'docs', T0),
    ).toThrow(/about:/);
  });
});

describe('the settings of what counts', () => {
  test('housekeeping is quiet by default; a kind only the owner clears cannot be', () => {
    const { inboxQuiet, inboxMutedSessions, inboxFinishedAfterMinutes } = getSettings(db);
    expect([...(inboxQuiet ?? [])].sort()).toEqual(
      ['archived', 'slept', 'resumed', 'plugin-update', 'store', 'daemon', 'import'].sort(),
    );
    expect(inboxMutedSessions).toEqual([]);
    expect(inboxFinishedAfterMinutes).toBe(10);
    expect(() => parseSettingsPatch({ inboxQuiet: ['remote-access'] })).toThrow(/inboxQuiet/);
    expect(() => parseSettingsPatch({ inboxMutedSessions: ['a,b'] })).toThrow(/session ids/);
    expect(parseSettingsPatch({ inboxFinishedAfterMinutes: 0 })).toEqual({
      inboxFinishedAfterMinutes: 0,
    });
  });
});

describe('quiet kinds', () => {
  const marks = (id: string) =>
    db
      .select({ readAt: t.notifications.readAt, dismissedAt: t.notifications.dismissedAt })
      .from(t.notifications)
      .where(eq(t.notifications.id, id))
      .get();

  test('one arrives read: listed, and counted nowhere; a warning of the kind counts', () => {
    clear();
    const about = { type: 'session', id: 'cart' };
    const id = keyed('resumed', 'resumed:1', { about });
    expect(listInbox(db).notifications.map((n) => n.id)).toEqual([id]);
    expect(marks(id)).toEqual({ readAt: T0, dismissedAt: null });
    expect(listInbox(db).unread).toBe(0);
    expect(inboxSummary(db, T0)).toEqual({ unread: 0, recent: [] });
    expect(sessionInboxMarks(db).size).toBe(0);
    keyed('resumed', 'resumed:2', { about, severity: 'warning' });
    expect(inboxSummary(db, T0)).toMatchObject({ unread: 1, recent: [{ kind: 'resumed' }] });
    expect(sessionInboxMarks(db).get('cart')).toEqual({ unread: 1, warning: true });
  });

  test('a fold leaves the marks: read stays read, dismissed stays away, unread stays unread', () => {
    clear();
    const id = keyed('archived', 'a');
    keyed('archived', 'a', {}, T0 + 1);
    expect(marks(id)).toEqual({ readAt: T0, dismissedAt: null });
    expect(getNotification(db, id)).toMatchObject({ count: 2, latestAt: T0 + 1 });
    dismiss(db, [id], T0 + 2);
    keyed('archived', 'a', {}, T0 + 3);
    expect(listInbox(db).notifications).toEqual([]);
    expect(getNotification(db, id)?.count).toBe(3);
    // A warning brings it back, and the next quiet one leaves that unread.
    keyed('archived', 'a', { severity: 'warning' }, T0 + 4);
    expect(marks(id)).toEqual({ readAt: null, dismissedAt: null });
    keyed('archived', 'a', {}, T0 + 5);
    expect(marks(id)).toEqual({ readAt: null, dismissedAt: null });
  });

  test('several folded into one are quiet too, unless one of them is a warning', () => {
    clear();
    foldTogether(db, 'quiet', T0 + 60_000);
    keyed('resumed', 'resumed:1');
    keyed('resumed', 'resumed:2', {}, T0 + 1);
    const [n] = listInbox(db).notifications;
    expect(n).toMatchObject({ count: 2, readAt: T0 });
    dismiss(db, [n?.id ?? ''], T0 + 2);
    keyed('resumed', 'resumed:3', {}, T0 + 3);
    expect(listInbox(db).notifications).toEqual([]);
    keyed('resumed', 'resumed:4', { severity: 'warning' }, T0 + 4);
    expect(listInbox(db)).toMatchObject({ unread: 1, notifications: [{ count: 4 }] });
    foldTogether(db, 'over', 0);
  });

  test('the owner’s choice of kinds counts from then on; muted keeps nothing', () => {
    clear();
    const before = keyed('done', 'before');
    setSettings(db, { inboxQuiet: ['done', 'slept'] });
    const quiet = sendNotification(db, { title: 'Shipped', kind: 'done' }, 'sender', T0);
    expect(quiet).toMatchObject({ outcome: 'added', notification: { readAt: T0 } });
    // What was there keeps its mark; a kind taken off the list counts again.
    expect(marks(before)?.readAt).toBeNull();
    expect(marks(keyed('archived', 'loud'))?.readAt).toBeNull();
    // In both lists (as slept is by default): muted wins.
    expect(raiseNotification(db, { kind: 'slept', title: 'x' }).outcome).toBe('muted');
    resetSettings(db, ['inboxQuiet']);
  });
});

describe('a muted session', () => {
  test('what is about it or from it arrives read; its warnings and other sessions’ do not', () => {
    clear();
    setSettings(db, { inboxMutedSessions: ['cart'] });
    const read = (id: string | null | undefined) =>
      getNotification(db, id ?? '')?.readAt !== null ? 'read' : 'unread';
    const about = { type: 'session', id: 'cart' };
    expect(read(keyed('work-finished', 'work-finished:cart', { about }))).toBe('read');
    const sent = (session: string, more: object = {}) =>
      read(sendNotification(db, { title: 'x', ...more }, session, T0).notification?.id);
    expect(sent('cart')).toBe('read');
    // From it, about nothing of its own; and about it, from another.
    expect(sent('cart', { about: 'page:usage' })).toBe('read');
    expect(sent('cart', { kind: 'problem' })).toBe('unread');
    expect(sent('docs')).toBe('unread');
    const r = routine('Muted', 'cart');
    const proposed = keyed('routine-proposed', `routine-proposed:${r.id}`, {
      about: { type: 'routine', id: r.id },
    });
    expect(read(proposed)).toBe('read');
    expect(sessionInboxMarks(db).get('cart')).toEqual({ unread: 1, warning: true });
    resetSettings(db, ['inboxMutedSessions']);
    expect(sent('cart')).toBe('unread');
  });

  test('one whose session is gone leaves the list with the sweep', () => {
    clear();
    setSettings(db, { inboxMutedSessions: ['cart', 'gone', 'docs'] });
    sweepInbox(db, T0);
    expect(getSettings(db).inboxMutedSessions).toEqual(['cart', 'docs']);
    resetSettings(db, ['inboxMutedSessions']);
  });
});

describe('settled is read', () => {
  const unread = () =>
    listInbox(db)
      .notifications.filter((n) => n.readAt === null)
      .map((n) => n.kind);
  const settle = (at = T0 + 1000, behind: string[] = []) =>
    settleInbox(db, at, () => new Set(behind)).changed;
  const viewed = (id: string, at: number | null) =>
    db.update(t.sessions).set({ viewedAt: at }).where(eq(t.sessions.id, id)).run();
  const cart = { about: { type: 'session', id: 'cart' } };

  test('a missed run is not over while a time skipped after it is still ahead', () => {
    clear();
    const r = routine('Settle: skipped next', null, {
      kind: 'repeat',
      first: T0 + DAY_MS,
      repeat: { unit: 'day', n: 1 },
    });
    ran(r.id, 'missed', 0, `${r.id}:1`);
    keyed('routine-missed', `routine-missed:${r.id}:1`);
    expect(skipNext(db, r.id, T0)).toHaveProperty('routine');
    expect([settle(), unread()]).toEqual([0, ['routine-missed']]);
    expect([settle(T0 + DAY_MS), unread()]).toEqual([1, []]);
  });

  test('a routine’s: proposed, paused, missed and waiting, each once it is over', () => {
    clear();
    const proposal = routine('Settle: proposed', 'docs');
    keyed('routine-proposed', `routine-proposed:${proposal.id}`);
    const paused = routine('Settle: paused');
    pauseRoutine(db, paused.id, 'failures', T0);
    keyed('routine-paused', `routine-paused:${paused.id}:${T0}`);
    const missed = routine('Settle: missed');
    ran(missed.id, 'missed', 0, `${missed.id}:1`);
    keyed('routine-missed', `routine-missed:${missed.id}:1`);
    const waits = ran(routine('Settle: waits').id, 'waiting');
    keyed('routine-waiting', `routine-waiting:${waits.id}`);
    expect(settle()).toBe(0);
    acceptProposal(db, proposal.id, T0 + 1);
    expect([settle(), unread().sort()]).toEqual([
      1,
      ['routine-missed', 'routine-paused', 'routine-waiting'],
    ]);
    resumeRoutine(db, paused.id, T0 + 1);
    ran(missed.id, 'done', 5);
    updateRoutineRun(db, waits.id, { outcome: 'running' });
    expect([settle(), unread()]).toEqual([3, []]);
    // Read, never dismissed; and a second pass writes nothing.
    expect(listInbox(db).notifications).toHaveLength(4);
    expect(settle()).toBe(0);
  });

  test('a reminder done, a wake-up and a carry-on no longer held', () => {
    clear();
    const made = createReminder(
      db,
      {
        kind: 'reminder',
        title: 'Renew the certificate',
        at: T0,
        createdBy: 'owner',
        createdVia: 'page',
      },
      T0 - 1000,
    );
    fireReminders(db, T0, true, (n) => raiseNotification(db, n, { now: T0 }));
    const wake = heldWake();
    keyed('wake-held', `wake-held:${wake}`);
    // Held for a session Vitrine does not run: nothing to press, and still not over.
    keyed('wake-held', `wake-held:${heldWake(null)}`);
    const stop = heldCarryOn('h3', 'one');
    keyed('after-sleep', 'after-sleep:h3');
    expect([settle(), unread().length]).toEqual([0, 4]);
    doneReminder(db, made.id, T0 + 1);
    cancelEntry(db, wake, 'owner', 'owner', T0 + 1);
    cancelEntry(db, stop, 'owner', 'owner', T0 + 1);
    expect([settle(), unread()]).toEqual([3, ['wake-held']]);
    db.delete(t.schedules).run();
  });

  test('a plugin that is current; its files are read only for an unread one', () => {
    clear();
    let asked = 0;
    const behind = (ids: string[]) => () => {
      asked++;
      return new Set(ids);
    };
    const about = { type: 'plugin', id: 'kit@lantern-market' };
    // Quiet, as it is by default: read already, so nothing is asked.
    keyed('plugin-update', 'plugin-update:kit:1', { about });
    settleInbox(db, T0, behind([]));
    expect(asked).toBe(0);
    setSettings(db, { inboxQuiet: [] });
    keyed('plugin-update', 'plugin-update:kit:2', { about });
    expect(settleInbox(db, T0, behind(['kit@lantern-market'])).changed).toBe(0);
    // Without the plugins at hand it is left.
    expect(settleInbox(db, T0).changed).toBe(0);
    expect(settleInbox(db, T0, behind([])).changed).toBe(1);
    expect(asked).toBe(2);
    resetSettings(db, ['inboxQuiet']);
  });

  test('what is about a session, once it was looked at since; a warning about it stays', () => {
    clear();
    setSettings(db, { inboxQuiet: [] });
    viewed('cart', T0);
    const kinds = ['done', 'note', 'resumed', 'work-finished'];
    for (const kind of kinds) keyed(kind, `${kind}:cart`, cart);
    keyed('problem', 'problem:cart', cart);
    keyed('note', 'loud', { ...cart, severity: 'warning' });
    keyed('note', 'elsewhere');
    keyed('session-sent', 'sent:cart', cart);
    // Looked at before it came.
    expect(settle()).toBe(0);
    viewed('cart', T0 + 1);
    expect(settle()).toBe(4);
    expect(unread().sort()).toEqual(['note', 'note', 'problem', 'session-sent']);
    // Raised again since: news again.
    keyed('done', 'done:cart', cart, T0 + 2);
    expect(settle()).toBe(0);
    // Seen where Vitrine runs it counts as looked at.
    db.insert(t.hostedSessions)
      .values({
        id: 'h-cart',
        cwd: '/work/cart',
        claudeSessionId: 'cart',
        state: 'running',
        origin: 'new',
        createdAt: 1,
        updatedAt: 1,
      })
      .run();
    db.insert(t.readMarks)
      .values({ hostedId: 'h-cart', seenAt: T0 + 3 })
      .run();
    expect(settle()).toBe(1);
    db.delete(t.readMarks).run();
    db.delete(t.hostedSessions).run();
    viewed('cart', null);
    resetSettings(db, ['inboxQuiet']);
  });

  test('one that stands for several, once each of them is over', () => {
    clear();
    const wakes = [heldWake(), heldWake()];
    foldTogether(db, 'settle', T0 + 60_000);
    for (const [i, id] of wakes.entries()) keyed('wake-held', `wake-held:${id}`, {}, T0 + i);
    foldTogether(db, 'over', 0);
    const end = (i: number) => cancelEntry(db, wakes[i] ?? '', 'owner', 'owner', T0 + 10);
    end(0);
    expect([settle(), unread()]).toEqual([0, ['wake-held']]);
    end(1);
    expect([settle(), unread()]).toEqual([1, []]);
    db.delete(t.schedules).run();
  });

  test('the server looks only when the store changed, its own writes included', () => {
    clear();
    let tells = 0;
    const events = new InboxEvents(db, {
      schema: 1,
      plugins: () => [],
      daemonStart: async () => null,
      notify: () => tells++,
      onClients: () => () => {},
      clients: () => 0,
      settleMs: 3_600_000,
    });
    const wake = heldWake();
    keyed('wake-held', `wake-held:${wake}`);
    events.settle(T0);
    events.settle(T0);
    expect(tells).toBe(0);
    cancelEntry(db, wake, 'owner', 'owner', T0 + 1);
    events.settle(T0 + 2);
    events.settle(T0 + 3);
    expect([tells, unread()]).toEqual([1, []]);
    events.stop();
    db.delete(t.schedules).run();
    db.delete(t.settings).where(eq(t.settings.key, 'inboxSchemaSeen')).run();
  });
});

describe('finding one again', () => {
  const titles = (find: Parameters<typeof listInbox>[3], sessionId: string | null = null) =>
    listInbox(db, sessionId, T0, find).notifications.map((n) => n.title);
  const add = (title: string, at: number, more: object = {}) =>
    raiseNotification(db, { kind: 'note', title, ...more }, { now: at }).id ?? '';

  test('unread, all and dismissed; no view is the Inbox as it stands', () => {
    clear();
    add('new', T0 + 3);
    markRead(db, [add('read', T0 + 2)], true, T0 + 4);
    const gone = add('gone', T0 + 1);
    dismiss(db, [gone], T0 + 5);
    expect(titles({})).toEqual(['new', 'read']);
    expect(titles({ view: 'all' })).toEqual(['new', 'read']);
    expect(titles({ view: 'unread' })).toEqual(['new']);
    const [n, ...others] = listInbox(db, null, T0, { view: 'dismissed' }).notifications;
    expect(others).toEqual([]);
    // Unread until it was dismissed: both marks are of one moment.
    expect(n).toMatchObject({ id: gone, dismissedAt: T0 + 5, readAt: T0 + 5 });
    expect(listInbox(db).notifications[0]).not.toHaveProperty('dismissedAt');
    // Bring back.
    restoreMarks(db, [{ id: gone, readAt: null, dismissedAt: null }]);
    expect(titles({ view: 'dismissed' })).toEqual([]);
    expect(titles({ view: 'unread' })).toEqual(['new', 'gone']);
  });

  test('those folded into one that stands for several are not dismissed ones', () => {
    clear();
    dismiss(db, [keyed('wake-held', 'wake-held:own', {}, T0 - 10)], T0 - 5);
    foldTogether(db, 'find', T0 + 60_000);
    for (const i of [1, 2, 3]) keyed('wake-held', `wake-held:f${i}`, {}, T0 + i);
    foldTogether(db, 'over', 0);
    expect(titles({ view: 'dismissed' })).toEqual(['wake-held wake-held:own']);
    // Dismissed itself, it is one row; words find what it stands for too.
    dismiss(db, [listInbox(db).notifications[0]?.id ?? ''], T0 + 100);
    expect(titles({ view: 'dismissed' })).toEqual(['3 wake-ups held', 'wake-held wake-held:own']);
    expect(titles({ q: 'wake-held:f2' }).sort()).toEqual([
      '3 wake-ups held',
      'wake-held wake-held:f2',
    ]);
  });

  test('words: in the title, the body or the session’s title, any case, dismissed ones too', () => {
    clear();
    add('CI is red', T0 + 5, { body: 'The cart test fails since 9:40.' });
    add('Deployed', T0 + 4, { about: { type: 'session', id: 'cart' } });
    add('Čistý sklad', T0 + 3);
    dismiss(db, [add('Old cart note', T0 + 2)], T0 + 9);
    add('100% done_now', T0 + 1);
    expect(titles({ q: 'CART' })).toEqual(['CI is red', 'Deployed', 'Old cart note']);
    expect(titles({ q: 'cart', view: 'all' })).toEqual(['CI is red', 'Deployed']);
    expect(titles({ q: 'cart', view: 'dismissed' })).toEqual(['Old cart note']);
    expect(titles({ q: 'cart' }, 'cart')).toEqual(['Deployed']);
    // Each word anywhere: one in the title, one in the session's.
    expect(titles({ q: 'shop-7 deployed' })).toEqual(['Deployed']);
    expect(titles({ q: 'čistý' })).toEqual(['Čistý sklad']);
    // A database's wildcards are plain letters.
    expect(titles({ q: '0%' })).toEqual(['100% done_now']);
    expect(titles({ q: 'e_n' })).toEqual(['100% done_now']);
    expect(titles({ q: 'c%t' })).toEqual([]);
  });

  test('page by page with no gap and none twice, though many share a moment', () => {
    clear();
    const total = LIST_MAX + PAGE_MAX + 30;
    // Every 20 share a moment, and the cuts at 100 and at 500 fall inside one.
    const at = (i: number) => T0 - Math.floor((i + 7) / 20);
    db.transaction(() => {
      for (let i = 0; i < total; i++) add(`n${i}`, at(i));
    });
    for (const find of [{}, { view: 'unread' }, { q: 'note' }, { q: 'n' }] as const) {
      const seen: string[] = [];
      let before: number | undefined;
      let pages = 0;
      for (;;) {
        const page = listInbox(db, null, T0, { ...find, before });
        seen.push(...page.notifications.map((n) => n.title));
        pages++;
        if (!page.more) break;
        before = page.notifications.at(-1)?.latestAt;
      }
      const all = 'q' in find && find.q === 'note' ? 0 : total;
      expect([find, seen.length, new Set(seen).size]).toEqual([find, all, all]);
      expect(pages).toBe(all === 0 ? 1 : 'view' in find || 'q' in find ? 7 : 3);
    }
    // The Inbox as it stands ends at its limit, and says so.
    const first = listInbox(db);
    expect(first.more).toBe(true);
    expect(first.notifications.length).toBeGreaterThanOrEqual(LIST_MAX);
    expect(first.notifications.length).toBeLessThan(LIST_MAX + 20);
    clear();
    add('one', T0);
    expect(listInbox(db)).not.toHaveProperty('more');
  });
});

describe('sent by a session or from outside', () => {
  test('only the kinds sessions send, with the kind’s severity unless it says', () => {
    clear();
    expect(() => sendNotification(db, { title: 'x', kind: 'store' }, 'sender', T0)).toThrow(
      /kind: note, done, problem/,
    );
    expect(() => sendNotification(db, { title: '  ' }, 'sender', T0)).toThrow(/title/);
    const problem = sendNotification(db, { title: 'CI is red', kind: 'problem' }, 'sender', T0);
    expect(problem.notification).toMatchObject({
      kind: 'problem',
      severity: 'warning',
      from: 'session',
      fromSession: { id: 'sender' },
      about: { type: 'session', id: 'sender' },
      sessionId: 'sender',
    });
    const outside = sendNotification(db, { title: 'Backup done', kind: 'done' }, null, T0);
    expect(outside.notification).toMatchObject({ from: 'outside', about: null, sessionId: null });
  });

  test('untrusted text: one line, capped, hidden marks gone, kept as text', () => {
    clear();
    const title = `<img src=x onerror=alert(1)>\n[click](https://evil.example)\u202e${'x'.repeat(300)}`;
    const body = `line one\u0000\u200b\n\n\n\nline two ${'y'.repeat(2000)}`;
    const n = sendNotification(db, { title, body }, 'sender', T0).notification;
    expect(
      n?.title.startsWith('<img src=x onerror=alert(1)> [click](https://evil.example) x'),
    ).toBe(true);
    expect(n?.title.length).toBe(TITLE_MAX);
    expect(n?.title).not.toContain('\u202e');
    expect(n?.body?.startsWith('line one\n\nline two')).toBe(true);
    expect(n?.body?.length).toBe(BODY_MAX);
  });

  test('a key folds only into the sender’s own notification', () => {
    clear();
    const a = sendNotification(db, { title: 'Deploying', key: 'deploy' }, 'sender', T0);
    const b = sendNotification(db, { title: 'Deployed', key: 'deploy' }, 'sender', T0 + 1);
    const other = sendNotification(db, { title: 'Mine', key: 'deploy' }, 'docs', T0 + 2);
    expect(b.outcome).toBe('folded');
    expect(b.notification?.id).toBe(a.notification?.id ?? '');
    expect(b.notification).toMatchObject({ title: 'Deployed', count: 2 });
    expect(other.outcome).toBe('added');
    // A session cannot reach Vitrine's own keys.
    raiseNotification(db, { kind: 'store', title: 'Vitrine', key: 'store:18' }, { now: T0 });
    sendNotification(db, { title: 'Spoof', key: 'store:18' }, 'docs', T0 + 3);
    expect(listInbox(db).notifications.find((n) => n.kind === 'store')?.title).toBe('Vitrine');
    expect(() => sendNotification(db, { title: 'x', key: 'a b' }, 'docs', T0)).toThrow(/key/);
  });

  test('about: the session, its project, its a1, a setting, a page; a REF of another session is not found', () => {
    clear();
    const a1 = createRecord(db, 'sender', { kind: 'action', text: 'Post the reply' }, 'agent');
    const about = (text: string, sid: string | null = 'sender') =>
      sendNotification(db, { title: text, about: text }, sid, T0).notification?.about;
    expect(about('project')).toMatchObject({ type: 'project', id: PROJECT });
    expect(about('todo:a1')).toMatchObject({ type: 'todo', id: a1?.id, label: 'Post the reply' });
    expect(about('setting:inboxToasts')).toMatchObject({ label: 'Show new warnings' });
    expect(about('page:todo')).toMatchObject({ path: '/todo' });
    expect(about('none')).toBeNull();
    expect(() => about('todo:a1', 'docs')).toThrow(/no a1 in this session/);
    expect(() => about('project', null)).toThrow(/only from inside a session/);
    expect(() => about('https://evil.example')).toThrow(/about:/);
    expect(() => about('setting:nope')).toThrow(/no setting nope/);
  });

  test(`at most ${RATE_MAX} in the window per sender, folds counted; the next window opens again`, () => {
    clear();
    for (let i = 0; i < RATE_MAX; i++) {
      sendNotification(db, { title: `n${i}`, key: 'same' }, 'quiet', T0 + i);
    }
    let refused: unknown = null;
    try {
      sendNotification(db, { title: 'one more' }, 'quiet', T0 + 100);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(InboxError);
    expect((refused as InboxError).status).toBe(429);
    // Another session has its own allowance.
    expect(sendNotification(db, { title: 'other' }, 'docs', T0 + 100).outcome).toBe('added');
    expect(
      sendNotification(db, { title: 'later' }, 'quiet', T0 + RATE_WINDOW_MS + 100).outcome,
    ).toBe('added');
    expect(listInbox(db).notifications.find((n) => n.title === 'n9')?.count).toBe(RATE_MAX);
  });
});

describe('the owner’s marks and the counts', () => {
  test('read, unread, dismiss, dismiss every read one; the sidebar count and the session marks follow', () => {
    clear();
    const now = Date.now();
    const w = raiseNotification(db, {
      kind: 'problem',
      title: 'Cart broke',
      about: { type: 'session', id: 'cart' },
    });
    const i = raiseNotification(db, {
      kind: 'note',
      title: 'Cart note',
      about: { type: 'session', id: 'cart' },
    });
    raiseNotification(db, { kind: 'note', title: 'Docs', about: { type: 'session', id: 'docs' } });
    raiseNotification(db, { kind: 'problem', title: 'Old warning' }, { now: now - DAY_MS });
    expect(inboxSummary(db).unread).toBe(4);
    expect(inboxSummary(db).recent.map((r) => r.title)).toEqual(['Cart broke']);
    expect(inboxSummary(db).recent[0]?.path).toBe('/s/cart');
    expect(sessionInboxMarks(db).get('cart')).toEqual({ unread: 2, warning: true });

    expect(markRead(db, [w.id ?? ''], true).changed).toBe(1);
    expect(sessionInboxMarks(db).get('cart')).toEqual({ unread: 1, warning: false });
    expect(inboxSummary(db).recent).toEqual([]);
    markRead(db, [w.id ?? ''], false);
    expect(inboxSummary(db).unread).toBe(4);
    markRead(db, [w.id ?? '', i.id ?? ''], true);
    const all = dismiss(db, null);
    expect(all).toEqual({ changed: 2, sessions: ['cart'] });
    expect(sessionInboxMarks(db).has('cart')).toBe(false);
    expect(
      listInbox(db)
        .notifications.map((n) => n.title)
        .sort(),
    ).toEqual(['Docs', 'Old warning']);
    expect(listInbox(db, 'docs').notifications.map((n) => n.title)).toEqual(['Docs']);
    // The board's cards carry their marks.
    const docs = store.listSessions(db).find((s) => s.id === 'docs');
    expect(docs?.inbox).toEqual({ unread: 1, warning: false });
  });
});

describe('the first kinds, each raised once by its event', () => {
  const kinds = (kind: string) => listInbox(db).notifications.filter((n) => n.kind === kind);

  test('store: a newer schema than this server last saw; the first run only remembers', () => {
    clear();
    expect(noteSchema(db, 19, T0)).toBe(false);
    expect(noteSchema(db, 19, T0)).toBe(false);
    expect(noteSchema(db, 20, T0)).toBe(true);
    expect(noteSchema(db, 20, T0)).toBe(false);
    expect(kinds('store').map((n) => n.title)).toEqual(['The store moved to schema 20']);
  });

  test('daemon: a new start time; the same one again is nothing', () => {
    clear();
    expect(noteDaemon(db, null, T0)).toBe(false);
    expect(noteDaemon(db, 1000, T0)).toBe(false);
    expect(noteDaemon(db, 1000, T0)).toBe(false);
    expect(noteDaemon(db, 2000, T0)).toBe(true);
    expect(noteDaemon(db, 2000, T0)).toBe(false);
    expect(kinds('daemon')).toHaveLength(1);
    expect(kinds('daemon')[0]?.about?.path).toBe('/sessions');
  });

  test('resumed: each session the daemon resumed in the last day, a warning when it was cut off', () => {
    clear();
    const now = T0 + DAY_MS;
    const hosted = (id: string, claude: string | null, resumedAt: number, cut: number) =>
      db
        .insert(t.hostedSessions)
        .values({
          id,
          cwd: `/work/${id}`,
          title: `Session ${id}`,
          claudeSessionId: claude,
          state: 'running',
          origin: 'new',
          startedAt: resumedAt,
          restartResumedAt: resumedAt,
          cutBusy: cut,
          createdAt: 1,
          updatedAt: 1,
        })
        .run();
    hosted('h-cut', 'cart', now - 60_000, 1);
    hosted('h-calm', null, now - 60_000, 0);
    hosted('h-old', null, now - 2 * DAY_MS, 0);
    expect(noteResumed(db, now).sort()).toEqual(['cart', 'h-calm']);
    expect(noteResumed(db, now)).toEqual([]);
    // Two at once are one notice, as loud as the loudest, naming both.
    const facts = () =>
      kinds('resumed').map((n) => [n.title, n.severity, n.about?.path, n.count, n.readAt]);
    expect(facts()).toEqual([
      ['Resumed 2 sessions after a restart', 'warning', '/sessions', 2, null],
    ]);
    expect(kinds('resumed')[0]?.body?.split('\n').sort()).toEqual([
      'Interrupted while working: Session h-cut',
      'Resumed after a restart: Session h-calm',
    ]);
    // One the same daemon resumes later joins it, unread again.
    hosted('h-late', null, now, 0);
    expect(noteResumed(db, now + 60_000)).toEqual(['h-late']);
    expect(facts()).toEqual([
      ['Resumed 3 sessions after a restart', 'warning', '/sessions', 3, null],
    ]);
    // One alone keeps its own words and its session.
    clear();
    db.delete(t.hostedSessions).run();
    hosted('h-cut', 'cart', now - 60_000, 1);
    expect(noteResumed(db, now)).toEqual(['cart']);
    expect(facts()).toEqual([
      ['Interrupted while working: Session h-cut', 'warning', '/s/cart', 1, null],
    ]);
    db.delete(t.hostedSessions).run();
  });

  test('slept and archived: one notification per sweep each; slept is off by default', () => {
    clear();
    const swept = {
      slept: ['cart'],
      archived: [
        { id: 'docs', why: 'untouched' as const },
        { id: 'quiet', why: 'gone' as const },
      ],
    };
    expect(noteLifecycle(db, swept, { sleepHours: 6, archiveDays: 30 }, T0)).toBe(1);
    expect(kinds('archived')[0]).toMatchObject({
      title:
        'Archived 1 session nobody touched for 30 days and 1 session whose temporary folder is gone',
      body: 'Untouched: docs.\nFolder gone: quiet.\nNothing is deleted: Bring back, or a prompt sent to one, brings it back.',
    });
    setSettings(db, { inboxMuted: [] });
    expect(
      noteLifecycle(db, { slept: ['cart'], archived: [] }, { sleepHours: 6, archiveDays: 30 }, T0),
    ).toBe(1);
    expect(kinds('slept')[0]?.title).toBe('Put 1 session to sleep after 6 h idle');
    expect(
      noteLifecycle(db, { slept: [], archived: [] }, { sleepHours: 6, archiveDays: 30 }, T0),
    ).toBe(0);
    resetSettings(db, ['inboxMuted']);
  });

  test('plugin-update: once per plugin and version offered', () => {
    clear();
    const plugin = (version: string, update: boolean) => ({
      id: 'lamp-kit@lantern-market',
      name: 'lamp-kit',
      displayName: null,
      version,
      update,
      installs: [
        {
          scope: 'user' as const,
          projectPath: null,
          version: '1.0.0',
          path: '/x',
          enabled: true,
          project: null,
          updatedAt: null,
          update,
        },
      ],
    });
    expect(notePluginUpdates(db, [plugin('1.0.0', false)], T0)).toBe(0);
    expect(notePluginUpdates(db, [plugin('1.1.0', true)], T0)).toBe(1);
    expect(notePluginUpdates(db, [plugin('1.1.0', true)], T0 + DAY_MS)).toBe(0);
    expect(notePluginUpdates(db, [plugin('1.2.0', true)], T0 + DAY_MS)).toBe(1);
    expect(kinds('plugin-update').map((n) => n.title)).toEqual([
      'lamp-kit 1.2.0 is available',
      'lamp-kit 1.1.0 is available',
    ]);
    expect(kinds('plugin-update')[0]?.body).toBe('Installed: 1.0.0. The Plugins page updates it.');
    // Several new ones at once: one notice; the next hour they are told already.
    clear();
    const many = Array.from({ length: 10 }, (_, i) => ({
      ...plugin('2.0.0', true),
      id: `kit-${i}@lantern-market`,
      name: `kit-${i}`,
    }));
    expect(notePluginUpdates(db, many, T0)).toBe(10);
    expect(notePluginUpdates(db, many, T0 + 3_600_000)).toBe(0);
    const told = kinds('plugin-update');
    expect(told.map((n) => [n.title, n.count, n.about?.path])).toEqual([
      ['10 plugin updates are available', 10, '/skills/plugins'],
    ]);
    const lines = told[0]?.body?.split('\n') ?? [];
    expect(lines).toHaveLength(9);
    expect(lines[0]).toBe('kit-0 2.0.0 is available');
    expect(lines.at(-1)).toBe('and 2 more');
  });

  test('herdr: its sessions to import, said the first time there are any, never again', () => {
    clear();
    const forget = () => db.delete(t.settings).where(eq(t.settings.key, 'inboxHerdrOffered')).run();
    forget();
    const pane = (title: string, action = 'add') => ({ title, action });
    // No herdr on the machine, or none of its panes to bring over: nothing, and asked again later.
    expect(noteHerdr(db, null, T0)).toBe(false);
    expect(noteHerdr(db, [pane('Shell', 'no Claude session')], T0)).toBe(false);
    expect(kinds('import')).toEqual([]);
    expect(noteHerdr(db, [pane('Cart fix'), pane('Docs', 'hosted already'), pane('Tax')], T0)).toBe(
      true,
    );
    const [note] = kinds('import');
    expect(note?.title).toBe('herdr runs 2 Claude sessions you can bring over');
    expect(note?.body).toBe(
      'Cart fix, Tax. Import from herdr in Settings makes each one a sleeping session here; herdr is only read.',
    );
    expect(note?.about).toMatchObject({ label: 'Import from herdr', path: '/settings?q=herdr' });
    // Dismissed, expired or not: never raised again, however many there are later.
    clear();
    expect(noteHerdr(db, [pane('Cart fix'), pane('Tax'), pane('Search')], T0 + DAY_MS)).toBe(false);
    expect(kinds('import')).toEqual([]);
    // A store where a session came from herdr already: nothing, and that is remembered too.
    forget();
    db.insert(t.hostedSessions)
      .values({
        id: 'h-herdr',
        cwd: '/work/cart',
        title: 'Cart fix',
        state: 'sleeping',
        origin: 'herdr',
        createdAt: 1,
        updatedAt: 1,
      })
      .run();
    expect(noteHerdr(db, [pane('Tax')], T0)).toBe(false);
    db.delete(t.hostedSessions).run();
    expect(noteHerdr(db, [pane('Tax')], T0)).toBe(false);
    expect(kinds('import')).toEqual([]);
  });

  test('cache: a waiting session with less than ten minutes left, once per expiry, folded by day', () => {
    clear();
    setSettings(db, { inboxMuted: [] });
    const now = Date.UTC(2026, 0, 2, 12);
    db.update(t.sessions).set({ status: 'waiting' }).where(eq(t.sessions.id, 'docs')).run();
    const cache = (at: number) =>
      db
        .insert(t.activity)
        .values({
          sessionId: 'docs',
          version: 1,
          cacheAt: at,
          cacheLifetime: 300_000,
          cacheTokens: 9,
        })
        .onConflictDoUpdate({ target: t.activity.sessionId, set: { cacheAt: at } })
        .run();
    cache(now - 60_000);
    const watch = new CacheWatch();
    expect(watch.check(db, now)).toEqual(['docs']);
    expect(watch.check(db, now + 60_000)).toEqual([]);
    cache(now + 600_000);
    expect(watch.check(db, now + 660_000)).toEqual(['docs']);
    expect(kinds('cache')).toHaveLength(1);
    expect(kinds('cache')[0]).toMatchObject({ count: 2, about: { path: '/s/docs' } });
    db.update(t.sessions).set({ status: 'idle' }).where(eq(t.sessions.id, 'docs')).run();
    expect(watch.check(db, now + 700_000)).toEqual([]);
    resetSettings(db, ['inboxMuted']);
  });

  test('answer: an answer that could not be sent, about its question, folded per question', () => {
    clear();
    const q = createRecord(db, 'docs', { kind: 'question', text: 'Which coupon wins?' }, 'agent');
    giveAnswer(db, q?.id ?? '', 'The bigger one', 'now');
    sendFailed(db, q?.id ?? '', 'the session is not hosted by Vitrine');
    // Only a failure of an answer being sent counts.
    sendFailed(db, q?.id ?? '', 'again');
    const [n, ...rest] = kinds('answer');
    expect(rest).toEqual([]);
    expect(n).toMatchObject({
      title: 'Could not send the answer to “Which coupon wins?”',
      body: 'the session is not hosted by Vitrine. It waits for the session’s next prompt.',
      severity: 'warning',
      sessionId: 'docs',
      count: 1,
      about: { type: 'todo', path: '/todo?view=closed' },
    });
  });
});

describe('finished work', () => {
  const MIN = 60_000;
  type Reply = { at: number | null; text: string } | null;
  let reply: Reply = null;
  let watch = new FinishedWatch(() => reply);
  let requests: ChatRequest[] = [];

  /** The hosted session of `cart` as the daemon lists it, in a status since `at`. */
  const listed = (status: HostedSession['status'], at: number): HostedSession => {
    // The board's mirror of its status, as syncLive writes it.
    db.update(t.sessions).set({ status, statusAt: at }).where(eq(t.sessions.id, 'cart')).run();
    const row = db.select().from(t.hostedSessions).where(eq(t.hostedSessions.id, 'h-cart')).get();
    if (!row) throw new Error('no hosted session');
    return toHosted(row, { status });
  };
  const look = (status: HostedSession['status'], at: number, now = at) =>
    watch.look(db, [listed(status, at)], { requests }, now);
  /** A turn of `minutes` from `from`, looked at as it begins, as it ends and two minutes later. */
  const turn = (minutes: number, from = T0) => {
    look('busy', from);
    const end = from + minutes * MIN;
    look('idle', end);
    return look('idle', end, end + 2 * MIN);
  };
  const told = () => listInbox(db).notifications.filter((n) => n.kind === 'work-finished');

  beforeEach(() => {
    clear();
    watch = new FinishedWatch(() => reply);
    reply = null;
    requests = [];
    db.update(t.sessions).set({ viewedAt: null }).run();
    db.delete(t.hostedSessions).run();
    db.insert(t.hostedSessions)
      .values({
        id: 'h-cart',
        cwd: '/work/cart',
        claudeSessionId: 'cart',
        state: 'running',
        origin: 'new',
        createdAt: 1,
        updatedAt: 1,
      })
      .run();
  });
  afterAll(() => {
    db.delete(t.hostedSessions).run();
    db.update(t.sessions).set({ status: null, statusAt: null }).run();
  });

  test('eleven minutes of work are told, nine are not; the setting moves the line, 0 is off', () => {
    expect(turn(9)).toEqual([]);
    expect(turn(11, T0 + 60 * MIN)).toEqual(['cart']);
    expect(told()).toHaveLength(1);
    expect(told()[0]).toMatchObject({
      title: 'Fix the cart total finished, 11 min',
      body: null,
      severity: 'info',
      readAt: null,
      about: { path: '/s/cart' },
      sessionId: 'cart',
    });
    clear();
    setSettings(db, { inboxFinishedAfterMinutes: 30 });
    expect(turn(29, T0 + 120 * MIN)).toEqual([]);
    expect(turn(125, T0 + 180 * MIN)).toEqual(['cart']);
    expect(told()[0]?.title).toBe('Fix the cart total finished, 2 h 5 min');
    setSettings(db, { inboxFinishedAfterMinutes: 0 });
    expect(turn(500, T0 + 400 * MIN)).toEqual([]);
    resetSettings(db, ['inboxFinishedAfterMinutes']);
  });

  test('told after two idle minutes, once; not when prompted again in between', () => {
    look('busy', T0);
    const end = T0 + 20 * MIN;
    look('idle', end);
    expect(look('idle', end, end + 2 * MIN - 1)).toEqual([]);
    expect(look('idle', end, end + 2 * MIN)).toEqual(['cart']);
    expect(look('idle', end, end + 10 * MIN)).toEqual([]);
    clear();
    look('busy', end + 20 * MIN);
    look('idle', end + 40 * MIN);
    look('busy', end + 41 * MIN);
    expect(look('busy', end + 41 * MIN, end + 45 * MIN)).toEqual([]);
    // That turn is short: what counts is the work since the last prompt.
    look('idle', end + 46 * MIN);
    expect(look('idle', end + 46 * MIN, end + 50 * MIN)).toEqual([]);
    // A prompt answered whole between two looks: the owner was there.
    look('busy', end + 60 * MIN);
    look('idle', end + 80 * MIN);
    expect(look('idle', end + 81 * MIN, end + 81 * MIN)).toEqual([]);
    expect(look('idle', end + 81 * MIN, end + 90 * MIN)).toEqual([]);
    expect(told()).toEqual([]);
  });

  test('time waiting on the owner is not work; a turn that goes on after it is one', () => {
    look('busy', T0);
    look('waiting', T0 + 6 * MIN);
    look('busy', T0 + 60 * MIN);
    const end = T0 + 66 * MIN;
    look('idle', end);
    expect(look('idle', end, end + 2 * MIN)).toEqual(['cart']);
    expect(told()[0]?.title).toBe('Fix the cart total finished, 12 min');
  });

  test('a turn that ended before the first look is never told; one under way then is', () => {
    expect(look('idle', T0, T0 + 5 * MIN)).toEqual([]);
    expect(look('idle', T0, T0 + 30 * MIN)).toEqual([]);
    watch = new FinishedWatch(() => reply);
    expect(look('busy', T0 + 40 * MIN, T0 + 60 * MIN)).toEqual([]);
    look('idle', T0 + 61 * MIN);
    expect(look('idle', T0 + 61 * MIN, T0 + 63 * MIN)).toEqual(['cart']);
    expect(told()[0]?.title).toBe('Fix the cart total finished, 21 min');
  });

  test('a status whose time is not known, or is an older one’s, begins as it is seen', () => {
    look('busy', T0);
    // Idle by the daemon's word, with the time of an idle from before this turn.
    look('idle', T0 - 60 * MIN, T0 + 15 * MIN);
    expect(look('idle', T0 - 60 * MIN, T0 + 17 * MIN)).toEqual(['cart']);
    expect(told()[0]?.title).toBe('Fix the cart total finished, 15 min');
    // The board still mirrors the status before: its time is not taken.
    clear();
    const behind = (status: 'busy' | 'idle', now: number) => {
      const h = listed(status, 0);
      db.update(t.sessions).set({ status: 'waiting', statusAt: T0 }).run();
      return watch.look(db, [h], { requests }, now);
    };
    behind('busy', T0 + 60 * MIN);
    behind('idle', T0 + 72 * MIN);
    expect(behind('idle', T0 + 74 * MIN)).toEqual(['cart']);
    expect(told()[0]?.title).toBe('Fix the cart total finished, 12 min');
  });

  test('not when somebody looked since it ended', () => {
    const viewed = (at: number) =>
      db.update(t.sessions).set({ viewedAt: at }).where(eq(t.sessions.id, 'cart')).run();
    viewed(T0 + 20 * MIN);
    expect(turn(20)).toEqual([]);
    // Looked at while it worked: how it ended is news.
    viewed(T0 + 40 * MIN);
    expect(turn(20, T0 + 30 * MIN)).toEqual(['cart']);
    clear();
    db.insert(t.readMarks)
      .values({ hostedId: 'h-cart', seenAt: T0 + 121 * MIN })
      .run();
    expect(turn(20, T0 + 100 * MIN)).toEqual([]);
    db.delete(t.readMarks).run();
  });

  test('not with a question, a held request or a draft waiting', () => {
    const q = createRecord(db, 'cart', { kind: 'question', text: 'Which one?' }, 'agent');
    expect(turn(20)).toEqual([]);
    giveAnswer(db, q?.id ?? '', 'The first', 'next');
    requests = [{ id: 'r1', sessionId: 'cart' } as ChatRequest];
    expect(turn(20, T0 + 60 * MIN)).toEqual([]);
    requests = [{ id: 'r1', sessionId: 'docs' } as ChatRequest];
    db.insert(t.chatDrafts).values({ hostedId: 'h-cart', text: 'And then', textAt: T0 }).run();
    expect(turn(20, T0 + 120 * MIN)).toEqual([]);
    db.delete(t.chatDrafts).run();
    expect(turn(20, T0 + 180 * MIN)).toEqual(['cart']);
  });

  test('not a routine’s run nor a branch; the owner’s own turn after the run is told', () => {
    const run = ran(routine('Runs in it').id, 'running');
    updateRoutineRun(db, run.id, { hostedId: 'h-cart', startedAt: T0 });
    expect(turn(20)).toEqual([]);
    updateRoutineRun(db, run.id, { outcome: 'done', endedAt: T0 + 21 * MIN });
    expect(turn(20, T0 + 60 * MIN)).toEqual(['cart']);
    clear();
    const link = (kind: string) =>
      db
        .insert(t.sessionLinks)
        .values({ sessionId: 'cart', parentId: 'docs', rootId: 'docs', kind })
        .onConflictDoUpdate({ target: t.sessionLinks.sessionId, set: { kind } })
        .run();
    link('branch');
    expect(turn(20, T0 + 120 * MIN)).toEqual([]);
    link('rewind');
    expect(turn(20, T0 + 180 * MIN)).toEqual(['cart']);
    db.delete(t.sessionLinks).run();
    db.delete(t.routineRuns).run();
  });

  test('its last words, then what it made since the prompt; two turns are one row', () => {
    const made = (kind: string, at: number, trashedAt: number | null = null) =>
      db.insert(t.items).values({ sessionId: 'cart', kind, createdAt: at, trashedAt }).run();
    made('image', T0 - 1);
    for (const at of [1, 2, 3]) made('image', T0 + at);
    made('image', T0 + 4, T0 + 5);
    made('video', T0 + 6);
    made('pdf', T0 + 7);
    for (const [number, at, created] of [
      [11, T0 - 1, true],
      [12, T0 + 8, true],
      [13, T0 + 9, false],
    ] as const) {
      const id = `pr-${number}`;
      db.insert(t.pullRequests)
        .values({
          id,
          forge: 'github',
          host: 'github.com',
          repoPath: 'acme/shop',
          number,
          url: `https://github.com/acme/shop/pull/${number}`,
          createdAt: at,
          updatedAt: at,
        })
        .run();
      db.insert(t.sessionPullRequests)
        .values({ sessionId: 'cart', pullRequestId: id, created, source: 'x', createdAt: at })
        .run();
    }
    reply = { at: T0 + 19 * MIN, text: 'I looked at it.\n\n**Result:** the total is right again.' };
    expect(turn(20)).toEqual(['cart']);
    expect(told()[0]?.body).toBe('the total is right again.\n3 pictures, 1 video, 1 file, PR #12');
    const id = told()[0]?.id ?? '';
    dismiss(db, [id], T0 + 30 * MIN);
    // The next turn made nothing, and wrote nothing the transcript shows yet.
    expect(turn(15, T0 + 60 * MIN)).toEqual(['cart']);
    expect(told()).toHaveLength(1);
    expect(told()[0]).toMatchObject({
      id,
      count: 2,
      title: 'Fix the cart total finished, 15 min',
      body: null,
      readAt: null,
    });
    db.delete(t.items).run();
    db.delete(t.pullRequests).run();
  });

  test('the server asks the daemon only while it is on, and waits out one that is down', async () => {
    let asked = 0;
    const events = new InboxEvents(db, {
      schema: 1,
      plugins: () => [],
      daemonStart: async () => null,
      notify: () => {},
      onClients: () => () => {},
      clients: () => 0,
      hosted: async () => {
        asked++;
        throw new Error('the daemon is not running');
      },
      finishedMs: 3_600_000,
      settleMs: 3_600_000,
    });
    await events.finished();
    expect(asked).toBe(1);
    setSettings(db, { inboxFinishedAfterMinutes: 0 });
    await events.finished();
    expect(asked).toBe(1);
    events.stop();
    resetSettings(db, ['inboxFinishedAfterMinutes']);
    db.delete(t.settings).where(eq(t.settings.key, 'inboxSchemaSeen')).run();
  });
});

describe('the API', () => {
  const LOCAL = { requestIP: () => ({ address: '127.0.0.1' }) };
  const send = async <T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
    env: object = LOCAL,
  ): Promise<{ status: number; body: T }> => {
    const res = await app.request(
      path,
      {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
    );
    return { status: res.status, body: (await res.json()) as T };
  };

  test('sending from this machine adds one, tells the pages, and the board counts it', async () => {
    clear();
    told.length = 0;
    const sent = await send<InboxSendResponse>('POST', '/api/inbox', {
      title: 'Nightly backup failed',
      kind: 'problem',
      session: 'api',
    });
    expect(sent.status).toBe(201);
    expect(sent.body.notification).toMatchObject({ from: 'session', sessionId: 'api' });
    await Bun.sleep(10);
    expect(told).toContainEqual(['api']);
    const board = await send<BoardResponse>('GET', '/api/sessions');
    expect(board.body.inbox?.unread).toBe(1);
    expect(board.body.inbox?.recent[0]?.title).toBe('Nightly backup failed');
    expect(board.body.sessions.find((s) => s.id === 'api')?.inbox).toEqual({
      unread: 1,
      warning: true,
    });
    const list = await send<InboxResponse>('GET', '/api/inbox');
    expect(list.body.unread).toBe(1);
  });

  // A name that is not this server's in Host: the gate refuses it first (tests/gate.test.ts).
  test('another site, another machine or a proxy is refused; bad input is 400', async () => {
    clear();
    const write = (
      headers: Record<string, string>,
      env: object = LOCAL,
      body: unknown = { title: 'x' },
    ) => send<{ error: string }>('POST', '/api/inbox', body, headers, env);
    expect((await write({ Origin: 'http://evil.example', Host: 'localhost:4747' })).status).toBe(
      403,
    );
    expect((await write({ 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await write({}, { requestIP: () => ({ address: '192.168.1.20' }) })).status).toBe(403);
    expect((await write({ 'X-Forwarded-For': '10.0.0.2' })).status).toBe(403);
    expect(listInbox(db).notifications).toHaveLength(0);
    expect((await write({}, LOCAL, { title: 'x', html: '<b>' })).status).toBe(400);
    expect((await write({}, LOCAL, { title: 3 })).status).toBe(400);
    expect((await write({}, LOCAL, { title: 'x', session: 'nobody' })).status).toBe(404);
    expect((await write({}, LOCAL, { title: 'x', about: 'page:evil' })).status).toBe(400);
  });

  test('the owner’s read and dismiss, with their checks', async () => {
    clear();
    const a = raiseNotification(db, {
      kind: 'note',
      title: 'a',
      about: { type: 'session', id: 'docs' },
    });
    const b = raiseNotification(db, { kind: 'note', title: 'b' });
    const read = await send<InboxChangeResponse>('POST', '/api/inbox/read', {
      ids: [a.id, b.id],
      read: true,
    });
    expect(read.body).toEqual({ changed: 2 });
    expect((await send('POST', '/api/inbox/read', { ids: [a.id] })).status).toBe(400);
    expect((await send('POST', '/api/inbox/read', { ids: ['../x'], read: true })).status).toBe(400);
    const one = await send<InboxChangeResponse>('POST', '/api/inbox/dismiss', { ids: [a.id] });
    expect(one.body).toEqual({ changed: 1 });
    const rest = await send<InboxChangeResponse>('POST', '/api/inbox/dismiss', { read: true });
    expect(rest.body).toEqual({ changed: 1 });
    expect((await send('POST', '/api/inbox/dismiss', { read: false })).status).toBe(400);
    expect(
      (await send('POST', '/api/inbox/dismiss', { read: true }, { Origin: 'http://evil.example' }))
        .status,
    ).toBe(403);
    expect((await send<InboxResponse>('GET', '/api/inbox')).body.notifications).toEqual([]);
  });

  test('remote access’s own notices: cleared only by the owner on the page, never muted', async () => {
    clear();
    db.delete(t.notifications).run();
    const raised = raiseNotification(db, { kind: 'remote-access', title: 'It was turned on' });
    const id = raised.id ?? '';
    const note = raiseNotification(db, { kind: 'note', title: 'a' }).id ?? '';
    expect(raised.outcome).toBe('added');
    expect(getNotification(db, id)?.severity).toBe('warning');
    const page = { 'Sec-Fetch-Site': 'same-origin' };
    const dismissing = (body: object, headers: Record<string, string> = {}) =>
      send<{ error?: string; changed?: number }>('POST', '/api/inbox/dismiss', body, headers);
    // A command's request, as a session makes it: refused, by name or among others.
    expect((await dismissing({ ids: [id] })).status).toBe(403);
    expect((await dismissing({ ids: [note, id] })).status).toBe(403);
    expect((await send('POST', '/api/inbox/read', { ids: [id], read: true })).status).toBe(403);
    const marks = [{ id, readAt: 1, dismissedAt: 1 }];
    expect((await send('POST', '/api/inbox/restore', { marks })).status).toBe(403);
    // Vitrine's own agents mark through the core: it leaves the notice alone.
    expect(dismiss(db, [id]).changed).toBe(0);
    expect(markRead(db, [id], true).changed).toBe(0);
    // Every read one: a command's leaves it, the page's takes it.
    markRead(db, [note], true);
    markRead(db, [id], true, Date.now(), true);
    expect((await dismissing({ read: true })).body.changed).toBe(1);
    expect(listInbox(db).notifications.map((n) => n.id)).toEqual([id]);
    // A command below a Claude Code session that writes the page's header is still a session's.
    session = 'c0ffee00-0000-4000-8000-000000000001';
    expect((await dismissing({ ids: [id] }, page)).status).toBe(403);
    session = null;
    expect((await dismissing({ read: true }, page)).body.changed).toBe(1);
    expect(listInbox(db).notifications).toEqual([]);
  });

  test('a session clears and mutes nothing, what it did by itself least; the owner does, anywhere', async () => {
    const sent = (kind: 'session-sent' | 'auto-accepted') =>
      raiseNotification(db, { kind, title: `A ${kind}` }).id ?? '';
    const asking = (path: string, body: object, headers: Record<string, string> = {}) =>
      send<{ error?: string; changed?: number }>('POST', `/api/inbox/${path}`, body, headers);
    const mute = (kinds: string[]) =>
      send<{ error?: string }>('PATCH', '/api/settings', { inboxMuted: kinds });
    const page = { 'Sec-Fetch-Site': 'same-origin' };
    for (const kind of ['session-sent', 'auto-accepted'] as const) {
      clear();
      const id = sent(kind);
      session = 'c0ffee00-0000-4000-8000-000000000001';
      try {
        const marks = [{ id, readAt: 1, dismissedAt: 1 }];
        for (const [path, body] of [
          ['read', { ids: [id], read: true }],
          ['dismiss', { ids: [id] }],
          ['restore', { marks }],
        ] as const) {
          const no = await asking(path, body, page);
          expect([path, no.status, no.body.error]).toEqual([path, 403, toPage(NO_SESSION_MARKS)]);
        }
        expect(await mute([kind])).toMatchObject({
          status: 403,
          body: { error: NO_SESSION_SETS },
        });
        markRead(db, [id], true, T0, true);
        expect((await asking('dismiss', { read: true })).body.error).toBe(NO_SESSION_MARKS);
        // Vitrine's own agents mark through the core: it leaves the notice alone.
        expect(dismiss(db, [id]).changed).toBe(0);
      } finally {
        session = null;
      }
      // What it was refused twice is told as what blocks it (docs/blocked.md); the notice stays.
      const left = listInbox(db).notifications.filter((n) => n.kind !== 'blocked');
      expect(left.map((n) => n.id)).toEqual([id]);
      // The owner at a shell of their own, on the page, and on a paired device.
      expect((await asking('dismiss', { ids: [id] })).body.changed).toBe(1);
      const next = sent(kind);
      expect((await asking('dismiss', { ids: [next] }, page)).body.changed).toBe(1);
      const last = sent(kind);
      const device = await app.fetch(
        deviceRequest('/api/inbox/dismiss', { method: 'POST', body: { ids: [last] } }),
        LOOPBACK,
      );
      expect(await device.json()).toEqual({ changed: 1 });
      expect((await mute([kind])).status).toBe(200);
      expect(raiseNotification(db, { kind, title: 'again' }).outcome).toBe('muted');
      resetSettings(db, ['inboxMuted']);
    }
  });

  test('the list takes a view, words and a time; anything else is 400', async () => {
    clear();
    const a = raiseNotification(db, { kind: 'note', title: 'The cart' }, { now: T0 }).id ?? '';
    raiseNotification(db, { kind: 'note', title: 'The docs' }, { now: T0 + 1 });
    dismiss(db, [a], T0 + 2);
    const list = async (query: string) => {
      const { status, body } = await send<InboxResponse>('GET', `/api/inbox?${query}`);
      return status === 200 ? body.notifications.map((n) => n.title) : status;
    };
    expect(await list('view=dismissed')).toEqual(['The cart']);
    expect(await list('view=unread')).toEqual(['The docs']);
    expect(await list('q=THE')).toEqual(['The docs', 'The cart']);
    expect(await list(`q=the&before=${T0 + 1}`)).toEqual(['The cart']);
    for (const bad of ['view=old', 'q=x', `q=${'x'.repeat(101)}`, 'before=soon', 'before=-1']) {
      expect([bad, await list(bad)]).toEqual([bad, 400]);
    }
  });

  test('Undo after Dismiss puts a notification back as it was, read or not', async () => {
    clear();
    const a = raiseNotification(db, { kind: 'note', title: 'a' });
    expect(
      (await send<InboxChangeResponse>('POST', '/api/inbox/dismiss', { ids: [a.id] })).body,
    ).toEqual({ changed: 1 });
    expect((await send<InboxResponse>('GET', '/api/inbox')).body.notifications).toEqual([]);
    const back = await send<InboxChangeResponse>('POST', '/api/inbox/restore', {
      marks: [{ id: a.id, readAt: null, dismissedAt: null }],
    });
    expect(back.body).toEqual({ changed: 1 });
    const [again] = (await send<InboxResponse>('GET', '/api/inbox')).body.notifications;
    expect(again).toMatchObject({ id: a.id, readAt: null });
    expect((await send('POST', '/api/inbox/restore', { marks: [{ id: a.id }] })).status).toBe(400);
    expect((await send('POST', '/api/inbox/restore', { ids: [a.id] })).status).toBe(400);
  });
});

describe('vitrine notify', () => {
  const cli = makeCli('vitrine-notify-cli-', 'notify-session');
  afterAll(() => rmSync(cli.home, { recursive: true, force: true }));

  test('inside a session: about it, folded by key, muted kinds kept out', async () => {
    const first = await cli.run([
      'notify',
      'Deployed to staging',
      '--kind',
      'done',
      '--key',
      'deploy',
    ]);
    expect(first.code).toBe(0);
    expect(first.out).toContain('added "Deployed to staging" (done, info, about session');
    expect(first.out).toMatch(/^inbox: .*\/inbox$/m);
    const again = await cli.run(['notify', 'Deployed to staging again', '--key', 'deploy']);
    expect(again.out).toContain('folded into "Deployed to staging again" (2 times');
    const local = open(join(cli.home, 'vitrine.db'));
    try {
      const rows = listInbox(local).notifications;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ sessionId: 'notify-session', from: 'session', count: 2 });
      setSettings(local, { inboxMuted: ['note'] });
    } finally {
      local.sqlite.close();
    }
    const muted = await cli.run(['notify', 'Quiet please']);
    expect(muted.code).toBe(0);
    expect(muted.out).toContain('muted');
  });

  test('outside a session: from outside, about nothing; bad input and too many fail', async () => {
    const env = { CLAUDE_CODE_SESSION_ID: '' };
    const out = await cli.run(['notify', 'Backup done', '--kind', 'done', '--body', '-'], {
      env,
      stdin: 'All 3 stores.\n',
    });
    expect(out.code).toBe(0);
    expect(out.out).toContain('added "Backup done" (done, info)');
    const bad = await cli.run(['notify', 'x', '--about', 'project'], { env });
    expect(bad.code).toBe(2);
    expect(bad.err).toContain('only from inside a session');
    for (let i = 1; i < RATE_MAX; i++)
      await cli.run(['notify', `n${i}`, '--kind', 'done'], { env });
    const over = await cli.run(['notify', 'too many', '--kind', 'done'], { env });
    expect(over.code).toBe(1);
    expect(over.err).toContain('too many notifications');
  }, 60_000);
});
