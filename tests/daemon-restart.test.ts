// The session daemon restarted when nothing works (docs/sessions.md): when it is quiet, the one
// request and who may change it, the wait on a moved clock with a daemon that restarts nothing, and
// its words. No process is started; the service's part is daemon-service.test.ts.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { Input } from '../src/cli/args.ts';
import {
  ask,
  askerOf,
  askRefusal,
  callOff,
  DAEMON,
  restartLines,
  waitOf,
} from '../src/cli/daemon.ts';
import { SESSION } from '../src/cli/session.ts';
import {
  type QuietFacts,
  type QuietSession,
  quietSince,
  waitsFor,
} from '../src/core/daemon-quiet.ts';
import {
  type Asker,
  askRestart,
  beginRestart,
  cancelRestart,
  daemonRestart,
  endRestart,
  pendingRestart,
} from '../src/core/daemon-restart-store.ts';
import { tellAsked } from '../src/core/daemon-restart-told.ts';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, getHosted, toHosted, updateHosted } from '../src/core/hosted.ts';
import { listInbox, markRead } from '../src/core/inbox.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import type { Hello } from '../src/daemon/protocol.ts';
import {
  DaemonRestart,
  daemonRestartRoutes,
  type RestartDaemon,
} from '../src/server/daemon-restart.ts';
import {
  doneLine,
  endLine,
  untilLine,
  waitsLine,
  waitWords,
} from '../src/shared/daemon-restart.ts';
import { settingOf } from '../src/shared/settings-registry.ts';
import type { DaemonWaitWhy, HostedSession, InboxNotification } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-daemon-restart-'));
const ENV = {
  VITRINE_HOME: HOME,
  CLAUDE_CONFIG_DIR: join(HOME, 'claude'),
  // No daemon answers here, whatever runs on this machine.
  VITRINE_SESSIONS_SOCKET: join(HOME, 'none.sock'),
};
const before = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
Object.assign(process.env, ENV);

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const NOW = new Date(2027, 0, 1, 2, 10).getTime();
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const owner: Asker = { by: 'owner' };
const sessionA: Asker = { by: 'session', sessionId: A, title: 'Shop' };
const sessionB: Asker = { by: 'session', sessionId: B, title: 'Docs' };

let db: Db;
beforeAll(() => {
  db = open();
});
beforeEach(() => {
  for (const table of [t.settings, t.notifications, t.hostedSessions, t.schedules, t.activity]) {
    db.delete(table).run();
  }
});
afterAll(() => {
  db.sqlite.close();
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(HOME, { recursive: true, force: true });
});

// ------------------------------------------------------------------ the rule

const idle = (s: Partial<QuietSession> = {}): QuietSession => ({
  name: 'Shop',
  status: 'idle',
  startedAt: NOW - HOUR,
  typedAt: null,
  ...s,
});
const facts = (f: Partial<QuietFacts> = {}): QuietFacts => ({
  sessions: [idle()],
  routines: 0,
  dueAt: null,
  critical: false,
  ...f,
});
const whys = (f: Partial<QuietFacts>): DaemonWaitWhy[] => waitsFor(facts(f), NOW).map((w) => w.why);

describe('when it is quiet', () => {
  test('nothing works: idle sessions, or none at all', () => {
    expect(whys({})).toEqual([]);
    expect(whys({ sessions: [] })).toEqual([]);
  });

  test('a daemon that does not answer is never quiet', () => {
    expect(whys({ sessions: null })).toEqual(['daemon']);
  });

  test('a turn, a prompt that waits, a start, a dialog before Claude is up', () => {
    expect(whys({ sessions: [idle({ status: 'busy' })] })).toEqual(['working']);
    expect(whys({ sessions: [idle({ status: 'waiting' })] })).toEqual(['waits']);
    expect(whys({ sessions: [idle({ status: null, startedAt: NOW - MIN })] })).toEqual([
      'starting',
    ]);
    // No status long after the start: a folder to trust, or a shell's question.
    expect(whys({ sessions: [idle({ status: null })] })).toEqual(['waits']);
    expect(whys({ sessions: [idle({ status: null, startedAt: null })] })).toEqual(['waits']);
  });

  test('keys of the last 2 minutes, text not sent, the background, a move', () => {
    expect(whys({ sessions: [idle({ typedAt: NOW - 2 * MIN + 1 })] })).toEqual(['typed']);
    expect(whys({ sessions: [idle({ typedAt: NOW - 2 * MIN })] })).toEqual([]);
    expect(whys({ sessions: [idle({ draft: 'half a tho' })] })).toEqual(['draft']);
    // An empty box, and one that cannot be read, hold nothing up.
    expect(whys({ sessions: [idle({ draft: '' }), idle({ draft: null })] })).toEqual([]);
    expect(whys({ sessions: [idle({ background: '1 background tasks' })] })).toEqual([
      'background',
    ]);
    expect(whys({ sessions: [idle({ moving: true })] })).toEqual(['moving']);
  });

  test('a routine that runs, one due within 3 minutes, too much load', () => {
    expect(whys({ routines: 1 })).toEqual(['routine']);
    expect(whys({ dueAt: NOW + 3 * MIN })).toEqual(['due']);
    expect(whys({ dueAt: NOW + 3 * MIN + 1 })).toEqual([]);
    expect(whys({ critical: true })).toEqual(['load']);
  });

  test('several are said together, each session once by its plainest reason', () => {
    const waits = waitsFor(
      facts({
        sessions: [
          idle({ name: 'Shop', status: 'busy', typedAt: NOW }),
          idle({ name: 'Docs', status: 'busy' }),
          idle({ name: 'Till', status: 'waiting' }),
        ],
        critical: true,
      }),
      NOW,
    );
    expect(waits).toEqual([
      { why: 'working', count: 2, names: ['Shop', 'Docs'] },
      { why: 'waits', count: 1, names: ['Till'] },
      { why: 'load', count: 1, names: [] },
    ]);
    expect(waitsLine({ state: 'waits', waits })).toBe(
      '2 sessions are working (Shop, Docs), 1 session has a question waiting (Till), this computer is under too much load',
    );
  });

  test('the quiet minute begins with the first quiet look and ends with the first that is not', () => {
    expect(quietSince(null, [], NOW)).toBe(NOW);
    expect(quietSince(NOW - MIN, [], NOW)).toBe(NOW - MIN);
    expect(quietSince(NOW - MIN, [{ why: 'load', count: 1, names: [] }], NOW)).toBeNull();
  });
});

test('every reason has words, and a long list of names is cut', () => {
  const all: DaemonWaitWhy[] = [
    'daemon',
    'working',
    'waits',
    'starting',
    'typed',
    'draft',
    'background',
    'moving',
    'routine',
    'due',
    'load',
  ];
  const said = all.map((why) => waitWords({ why, count: 1, names: [] }));
  expect(new Set(said).size).toBe(all.length);
  expect(waitWords({ why: 'working', count: 5, names: ['a', 'b', 'c', 'd', 'e'] })).toBe(
    '5 sessions are working (a, b, c and 2 more)',
  );
  expect(
    untilLine({ by: 'session', title: 'Shop', askedAt: NOW, until: NOW + HOUR }, NOW, {}),
  ).toBe('asked by “Shop” at 02:10; latest at 03:10');
  expect(doneLine({ at: NOW, how: 'done', resumed: 0, asleep: 0 })).toBe('no session was running');
  expect(doneLine({ at: NOW, how: 'done', resumed: 2, asleep: 1, features: ['sdk-files'] })).toBe(
    '2 sessions were brought back, 1 sleeps until you open it. New in it: sdk-files',
  );
  for (const how of ['done', 'other', 'cancelled', 'expired', 'failed'] as const) {
    expect(endLine({ at: NOW, how }, NOW, {})).toContain('at 02:10');
  }
});

// --------------------------------------------------------------- the request

const made = (asker: Asker, waitMs?: number, now = NOW) => {
  const asked = askRestart(db, asker, waitMs, now);
  if ('refused' in asked) throw new Error(asked.refused);
  return asked;
};

describe('the one request', () => {
  test('waits a day unless it says otherwise, and is asked for once', () => {
    const first = made(owner);
    expect(first).toMatchObject({
      outcome: 'asked',
      request: { by: 'owner', askedAt: NOW, until: NOW + 24 * HOUR },
    });
    const again = made(owner, 2 * HOUR, NOW + MIN);
    expect(again).toMatchObject({
      outcome: 'changed',
      request: { id: first.request.id, askedAt: NOW, until: NOW + MIN + 2 * HOUR },
    });
    expect(pendingRestart(db)).toEqual(again.request);
  });

  test('5 minutes to 7 days', () => {
    expect(askRestart(db, owner, 4 * MIN, NOW)).toEqual({
      refused: 'the latest moment is at least 5 minutes away',
    });
    expect(askRestart(db, owner, 7 * 24 * HOUR + 1, NOW)).toEqual({
      refused: 'the latest moment is at most 7 days away',
    });
    expect(askRestart(db, owner, Number.NaN, NOW)).toHaveProperty('refused');
    expect(pendingRestart(db)).toBeNull();
  });

  test('a session changes and calls off its own alone', () => {
    const mine = made(sessionA).request;
    expect(made(sessionB, HOUR)).toEqual({ outcome: 'kept', request: mine });
    expect(cancelRestart(db, sessionB, NOW)).toEqual({ refused: 'not-yours' });
    // One that cannot say which it is changes nobody's.
    expect(cancelRestart(db, { by: 'session', sessionId: null, title: null }, NOW)).toEqual({
      refused: 'not-yours',
    });
    expect(made(sessionA, HOUR).outcome).toBe('changed');
    expect(cancelRestart(db, sessionA, NOW)).toHaveProperty('cancelled');
    expect(daemonRestart(db)).toEqual({ request: null, last: { at: NOW, how: 'cancelled' } });
    expect(cancelRestart(db, sessionA, NOW)).toEqual({ refused: 'none' });
  });

  test('the owner’s stands against a session, and the owner takes over a session’s', () => {
    const theirs = made(sessionA).request;
    const taken = made(owner, HOUR);
    expect(taken).toMatchObject({
      outcome: 'changed',
      request: { id: theirs.id, by: 'owner', sessionId: null },
    });
    expect(made(sessionA, 5 * MIN)).toEqual({ outcome: 'kept', request: taken.request });
    expect(cancelRestart(db, sessionA, NOW)).toEqual({ refused: 'not-yours' });
  });

  test('once it goes it is neither changed nor called off, and ends once', () => {
    const { request } = made(owner);
    expect(beginRestart(db, { ...request, until: 1 }, NOW)).toBe(false);
    expect(beginRestart(db, request, NOW)).toBe(true);
    expect(made(owner).outcome).toBe('going');
    expect(cancelRestart(db, owner, NOW)).toEqual({ refused: 'going' });
    expect(endRestart(db, 'another', { at: NOW, how: 'done' })).toBe(false);
    expect(endRestart(db, request.id, { at: NOW, how: 'done' })).toBe(true);
    expect(daemonRestart(db)).toEqual({ request: null, last: { at: NOW, how: 'done' } });
  });

  test('a row nobody can read is no request', () => {
    db.insert(t.settings).values({ key: 'daemonRestartAsked', value: '{', updatedAt: NOW }).run();
    expect(daemonRestart(db)).toEqual({ request: null, last: null });
  });
});

// ------------------------------------------------------------------ the wait

const hello = (h: Partial<Hello> = {}): Hello => ({
  protocol: 1,
  pid: 100,
  startedAt: NOW - 30 * HOUR,
  socket: '/tmp/daemon.sock',
  running: 0,
  sessions: 0,
  features: ['wake-queue', 'sdk'],
  ...h,
});

/** A daemon that only says what it was asked; its restart takes the next pid. */
class FakeDaemon implements RestartDaemon {
  now: Hello | null = hello();
  next: Hello | { failed: string } = hello({
    pid: 101,
    startedAt: NOW + HOUR,
    features: ['wake-queue', 'sdk', 'sdk-files'],
  });
  sessions: HostedSession[] = [];
  service = true;
  ends: { draft?: string | null; background: string | null } = { draft: '', background: null };
  restarts: number[] = [];
  woken: string[] = [];
  hello = async () => this.now;
  list = async () => this.sessions;
  looseEnds = () => async () => ({ draft: this.ends.draft, background: this.ends.background });
  wake = async (id: string) => this.woken.push(id);
  served = async () => this.service;
  restart = async (pid: number) => {
    this.restarts.push(pid);
    if ('failed' in this.next) return this.next;
    this.now = this.next;
    return { daemon: this.next };
  };
}

/** A hosted session that runs, with its status. */
const runs = (title: string, claudeSessionId: string, more: Partial<HostedSession> = {}) => {
  const row = createHosted(db, {
    cwd: HOME,
    title,
    claudeSessionId,
    state: 'running',
    origin: 'new',
  });
  updateHosted(db, row.id, { startedAt: NOW - HOUR });
  const stored = getHosted(db, row.id);
  if (!stored) throw new Error('no row');
  return { ...toHosted(stored), status: 'idle' as const, ...more };
};

const waiting = (daemon = new FakeDaemon(), critical = false) => {
  const told: number[] = [];
  const restart = new DaemonRestart({
    db,
    daemon,
    critical: () => critical,
    builtAt: () => NOW - HOUR,
    now: () => NOW,
    notify: () => told.push(1),
  });
  /** Ticks every 15 s from `from` until `to`. */
  const ticks = async (from: number, to: number) => {
    for (let at = from; at <= to; at += 15 * SEC) await restart.tick(at);
  };
  return { restart, daemon, ticks, told };
};

const notices = (): InboxNotification[] =>
  listInbox(db, null, NOW, { view: 'all' }).notifications.filter(
    (n) => n.kind === 'daemon-restart',
  );

describe('the wait', () => {
  test('nothing asked: nothing is looked at, and nothing restarts', async () => {
    const { restart, daemon } = waiting();
    daemon.list = () => Promise.reject(new Error('asked'));
    expect(await restart.tick(NOW)).toBe(false);
    expect(daemon.restarts).toEqual([]);
  });

  test('restarts after a quiet minute, once, and says what came of it', async () => {
    const { daemon, ticks, restart } = waiting();
    daemon.sessions = [runs('Shop', A), runs('Docs', B)];
    made(owner);
    await ticks(NOW, NOW + 45 * SEC);
    expect(daemon.restarts).toEqual([]);
    expect(await restart.tick(NOW + MIN)).toBe(true);
    expect(daemon.restarts).toEqual([100]);
    expect(daemonRestart(db)).toEqual({
      request: null,
      last: { at: NOW + MIN, how: 'done', resumed: 0, asleep: 2, features: ['sdk-files'] },
    });
    expect(notices()).toMatchObject([
      {
        title: 'The session daemon was restarted at 03:10 while nothing worked',
        body: '2 sessions sleep until you open them. New in it: sdk-files.',
      },
    ]);
    await ticks(NOW + 2 * MIN, NOW + 5 * MIN);
    expect(daemon.restarts).toEqual([100]);
  });

  test('a session that works begins the minute anew, and so does a gap in the clock', async () => {
    const { daemon, ticks, restart } = waiting();
    const shop = runs('Shop', A);
    daemon.sessions = [shop];
    made(owner);
    await ticks(NOW, NOW + 45 * SEC);
    daemon.sessions = [{ ...shop, status: 'busy' }];
    await restart.tick(NOW + MIN);
    daemon.sessions = [shop];
    await ticks(NOW + 75 * SEC, NOW + 120 * SEC);
    expect(daemon.restarts).toEqual([]);
    await restart.tick(NOW + 125 * SEC, false);
    await ticks(NOW + 130 * SEC, NOW + 175 * SEC);
    expect(daemon.restarts).toEqual([]);
    await restart.tick(NOW + 190 * SEC);
    expect(daemon.restarts).toEqual([100]);
  });

  test('what is costly to read is read last, and holds it up too', async () => {
    const { daemon, ticks, restart } = waiting();
    daemon.sessions = [runs('Shop', A)];
    daemon.ends = { draft: 'half a tho', background: null };
    made(owner);
    await ticks(NOW, NOW + 3 * MIN);
    expect(daemon.restarts).toEqual([]);
    expect((await restart.view(NOW + 3 * MIN)).waits).toEqual([
      { why: 'draft', count: 1, names: ['Shop'] },
    ]);
  });

  test('a list that cannot be read is no quiet moment', async () => {
    const { daemon, ticks } = waiting();
    daemon.list = () => Promise.reject(new Error('gone'));
    made(owner);
    const error = console.error;
    console.error = () => {};
    await ticks(NOW, NOW + 3 * MIN);
    console.error = error;
    expect(daemon.restarts).toEqual([]);
  });

  test('a session that begins to work at the last moment holds it, and so does a list gone by then', async () => {
    for (const late of ['busy', 'unread'] as const) {
      const { daemon, ticks } = waiting();
      const shop = runs(`Shop ${late}`, late === 'busy' ? A : B);
      daemon.sessions = [shop];
      made(owner);
      await ticks(NOW, NOW + 45 * SEC);
      // The look finds nothing; while it reads what the sessions hold, one starts a turn.
      const error = console.error;
      console.error = () => {};
      daemon.looseEnds = () => async () => {
        if (late === 'busy') daemon.sessions = [{ ...shop, status: 'busy' }];
        else daemon.list = () => Promise.reject(new Error('gone'));
        return { draft: '', background: null };
      };
      await ticks(NOW + MIN, NOW + 3 * MIN);
      console.error = error;
      expect([late, daemon.restarts]).toEqual([late, []]);
      expect(daemonRestart(db).request?.goingAt).toBeUndefined();
      cancelRestart(db, owner, NOW);
    }
  });

  test('a critical load holds it', async () => {
    const { daemon, ticks } = waiting(new FakeDaemon(), true);
    made(owner);
    await ticks(NOW, NOW + 3 * MIN);
    expect(daemon.restarts).toEqual([]);
  });

  test('past the latest moment it is given up and told once', async () => {
    const { daemon, ticks } = waiting();
    daemon.sessions = [runs('Shop', A, { status: 'busy' })];
    made(owner, 5 * MIN);
    await ticks(NOW, NOW + 8 * MIN);
    expect(daemon.restarts).toEqual([]);
    expect(daemonRestart(db).last).toEqual({ at: NOW + 5 * MIN, how: 'expired' });
    expect(notices()).toMatchObject([
      {
        title: 'The session daemon was not restarted: no quiet moment came',
        body: 'At 02:15, the latest moment, 1 session is working (Shop). Ask again, or restart it yourself.',
        count: 1,
      },
    ]);
  });

  test('a quiet minute that ends at the latest moment still counts', async () => {
    const { daemon, ticks } = waiting();
    const shop = runs('Shop', A);
    daemon.sessions = [{ ...shop, status: 'busy' }];
    made(owner, 5 * MIN);
    await ticks(NOW, NOW + 4 * MIN - 15 * SEC);
    daemon.sessions = [shop];
    await ticks(NOW + 4 * MIN, NOW + 5 * MIN);
    expect(daemon.restarts).toEqual([100]);
  });

  test('Restart anyway is off by default, and the owner’s alone', async () => {
    expect(settingOf('daemonRestartAnyway')).toMatchObject({ default: false, helper: 'never' });
    setSettings(db, { daemonRestartAnyway: true });
    const { daemon, ticks } = waiting();
    daemon.sessions = [runs('Shop', A, { status: 'busy' })];
    made(sessionA, 5 * MIN);
    await ticks(NOW, NOW + 6 * MIN);
    expect(daemon.restarts).toEqual([]);
    expect(daemonRestart(db).last?.how).toBe('expired');
    made(owner, 5 * MIN);
    await ticks(NOW, NOW + 6 * MIN);
    expect(daemon.restarts).toEqual([100]);
    expect(notices()[0]?.title).toBe('The session daemon was restarted at 03:10');
  });

  test('what a session asked for never goes while another session works, whatever is set', async () => {
    setSettings(db, { daemonRestartAnyway: true });
    const { daemon, ticks } = waiting();
    const [shop, docs] = [runs('Shop', A), runs('Docs', B)];
    for (const status of ['busy', 'waiting'] as const) {
      daemon.sessions = [shop, { ...docs, status }];
      made(sessionA, 5 * MIN);
      await ticks(NOW, NOW + 16 * MIN);
      expect([status, daemon.restarts]).toEqual([status, []]);
      expect(daemonRestart(db)).toMatchObject({ request: null, last: { how: 'expired' } });
    }
  });

  test('Restart anyway does not go long after its moment, as after a night asleep', async () => {
    setSettings(db, { daemonRestartAnyway: true });
    const { daemon, restart } = waiting();
    daemon.sessions = [runs('Shop', A, { status: 'busy' })];
    made(owner, 5 * MIN);
    await restart.tick(NOW + 5 * HOUR);
    expect(daemon.restarts).toEqual([]);
    expect(daemonRestart(db).last?.how).toBe('expired');
  });

  test('brings back those a forced restart would: a living cache, as many as the setting says', async () => {
    const { daemon, ticks } = waiting();
    const [shop, docs] = [runs('Shop', A), runs('Docs', B)];
    daemon.sessions = [shop, docs];
    ensureSession(db, A, { cwd: HOME });
    db.insert(t.activity)
      .values({ sessionId: A, version: 1, cacheAt: NOW, cacheLifetime: HOUR, cacheTokens: 9000 })
      .run();
    made(owner);
    await ticks(NOW, NOW + MIN);
    expect(daemon.woken).toEqual([shop.id]);
    expect(daemonRestart(db).last).toMatchObject({ resumed: 1, asleep: 1 });
    // And none with the setting at 0.
    setSettings(db, { sessionEagerResume: 0 });
    daemon.now = hello();
    made(owner);
    await ticks(NOW, NOW + MIN);
    expect(daemon.woken).toEqual([shop.id]);
  });

  test('one cut off in the middle of a turn is brought back saying so', async () => {
    setSettings(db, { daemonRestartAnyway: true });
    const { daemon, ticks } = waiting();
    const shop = runs('Shop', A, { status: 'busy' });
    daemon.sessions = [shop];
    db.insert(t.activity)
      .values({
        sessionId: A,
        version: 1,
        cacheAt: NOW,
        cacheLifetime: HOUR,
        cacheTokens: 9000,
      })
      .run();
    made(owner, 5 * MIN);
    await ticks(NOW, NOW + 5 * MIN);
    await Promise.resolve();
    expect(daemon.woken).toEqual([shop.id]);
    const row = getHosted(db, shop.id);
    expect(row && toHosted(row)).toMatchObject({
      cutBusy: true,
      restartResumedAt: NOW - HOUR,
    });
  });

  test('a restart that fails is told at once, with the command to look', async () => {
    const { daemon, ticks } = waiting();
    daemon.next = { failed: 'it did not come back within 60 s' };
    tellAsked(db, made(sessionA).request, NOW);
    await ticks(NOW, NOW + MIN);
    expect(daemonRestart(db).last).toMatchObject({ how: 'failed' });
    const [notice] = notices();
    expect(notice).toMatchObject({
      title: 'The session daemon could not be restarted',
      severity: 'warning',
      // One request, one notice: asked, then failed, is not twice.
      count: 1,
    });
    expect(notice?.body).toContain('It did not come back within 60 s');
    expect(notice?.body).toContain('vitrine session daemon --check');
  });

  test('a daemon no service runs is left alone', async () => {
    const { daemon, restart } = waiting();
    daemon.service = false;
    made(owner);
    await restart.tick(NOW);
    expect(daemon.restarts).toEqual([]);
    expect(daemonRestart(db).last?.how).toBe('failed');
  });

  test('one restarted another way meanwhile ends the wait', async () => {
    const { daemon, restart } = waiting();
    made(sessionA);
    daemon.now = hello({ pid: 102, startedAt: NOW + MIN });
    await restart.tick(NOW + 2 * MIN);
    expect(daemon.restarts).toEqual([]);
    expect(daemonRestart(db).last?.how).toBe('other');
  });

  test('a server that ended in the middle finds the next daemon, or says that none came', async () => {
    const found = waiting();
    beginRestart(db, made(owner).request, NOW);
    found.daemon.now = hello({ pid: 102, startedAt: NOW + 5 * SEC });
    await found.restart.tick(NOW + MIN);
    expect(daemonRestart(db).last?.how).toBe('done');
    expect(found.daemon.restarts).toEqual([]);

    const lost = waiting();
    lost.daemon.now = null;
    beginRestart(db, made(owner).request, NOW);
    await lost.restart.tick(NOW + MIN);
    expect(pendingRestart(db)).not.toBeNull();
    await lost.restart.tick(NOW + 2 * MIN);
    expect(daemonRestart(db).last?.how).toBe('failed');
  });

  test('called off between two looks, it does not go', async () => {
    const { daemon, ticks, restart } = waiting();
    made(owner);
    await ticks(NOW, NOW + 45 * SEC);
    cancelRestart(db, owner, NOW + 50 * SEC);
    await restart.tick(NOW + MIN);
    expect(daemon.restarts).toEqual([]);
  });
});

describe('what the owner sees', () => {
  test('a session’s request is an Inbox notice with Cancel, kept up to date without a sound', async () => {
    ensureSession(db, A, { cwd: HOME });
    const { daemon, restart } = waiting();
    daemon.sessions = [runs('Docs', B, { status: 'busy' })];
    const { request } = made(sessionA, 5 * HOUR);
    tellAsked(db, request, NOW);
    const [first] = notices();
    expect(first).toMatchObject({
      title: '“Shop” asked to restart the session daemon when nothing works',
      acts: [{ act: 'cancelRestart', id: request.id }],
      // The row with the button, not the setting that forces a restart.
      about: {
        label: 'Restart the session daemon',
        path: '/settings?q=Restart%20the%20session%20daemon',
      },
    });
    markRead(db, [first?.id ?? ''], true, NOW, true);
    expect(await restart.tick(NOW)).toBe(true);
    const [second] = notices();
    expect(second).toMatchObject({
      body: 'Waits to restart the session daemon: 1 session is working (Docs); asked by “Shop” at 02:10; latest at 07:10.',
      count: 1,
    });
    expect(second?.readAt).not.toBeNull();
    // The same again is not written again.
    expect(await restart.tick(NOW + 15 * SEC)).toBe(false);
    callOff(db, owner, NOW + MIN);
    expect(notices()[0]?.title).toBe('The restart of the session daemon was called off');
    expect(notices()[0]?.acts).toBeUndefined();
  });

  test('what the owner asked themselves is no notice until it is over', () => {
    tellAsked(db, made(owner).request, NOW);
    expect(notices()).toEqual([]);
  });

  test('the routes: what runs, asking, calling off, and each refusal', async () => {
    const { daemon, restart, told } = waiting();
    daemon.sessions = [runs('Shop', A, { status: 'busy' })];
    const app = new Hono();
    const body = async (req: Request) => (await req.json()) as Record<string, unknown>;
    daemonRestartRoutes(app, db, restart, body, () => told.push(2));
    const call = async (method: string, path: string, sent?: unknown) => {
      const res = await app.request(path, {
        method,
        ...(sent === undefined ? {} : { body: JSON.stringify(sent) }),
      });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    const at = '/api/session-daemon';
    expect((await call('GET', at)).body).toMatchObject({
      daemon: { older: true },
      request: null,
      state: null,
      waits: [],
    });
    expect((await call('DELETE', `${at}/restart`)).status).toBe(404);
    daemon.service = false;
    expect((await call('POST', `${at}/restart`, {})).status).toBe(409);
    daemon.service = true;
    expect((await call('POST', `${at}/restart`, { byMs: 'soon' })).status).toBe(400);
    expect((await call('POST', `${at}/restart`, { byMs: 1 })).status).toBe(400);
    expect(pendingRestart(db)).toBeNull();
    expect(told).toEqual([]);
    expect((await call('POST', `${at}/restart`, { byMs: 12 * HOUR })).body).toMatchObject({
      request: { by: 'owner' },
      state: 'waits',
      waits: [{ why: 'working', count: 1, names: ['Shop'] }],
    });
    expect((await call('DELETE', `${at}/restart`)).body).toMatchObject({
      request: null,
      last: { how: 'cancelled' },
    });
    expect(told).toEqual([2, 2]);
    beginRestart(db, made(owner).request, NOW);
    expect((await call('POST', `${at}/restart`, {})).status).toBe(409);
    expect((await call('DELETE', `${at}/restart`)).status).toBe(409);
  });
});

// --------------------------------------------------------------- the command

describe('the command', () => {
  test('who asks is told from the environment', () => {
    ensureSession(db, A, { cwd: HOME });
    expect(askerOf(db, {})).toEqual({ by: 'owner' });
    expect(askerOf(db, { CLAUDE_CODE_SESSION_ID: A })).toMatchObject({
      by: 'session',
      sessionId: A,
    });
  });

  test('--by takes how long or the moment itself', () => {
    expect(waitOf(undefined, NOW)).toBe(24 * HOUR);
    expect(waitOf('12h', NOW)).toBe(12 * HOUR);
    expect(waitOf('07:00', NOW)).toBe(4 * HOUR + 50 * MIN);
    expect(() => waitOf('whenever', NOW)).toThrow('--by');
  });

  test('no daemon, or one no service runs, is refused before anything is written', async () => {
    const service = async () => 'launchd' as const;
    expect(await askRefusal({ hello: async () => null, serviceOf: service })).toContain(
      'does not run',
    );
    expect(await askRefusal({ hello: async () => hello(), serviceOf: async () => null })).toContain(
      'no service runs',
    );
    expect(await askRefusal({ hello: async () => hello(), serviceOf: service })).toBeNull();
  });

  test('a session asks, and is told whose stands when it is not its own', () => {
    expect(ask(db, sessionA, HOUR, NOW)[0]).toContain('its turn has to end first');
    expect(notices()).toHaveLength(1);
    expect(ask(db, sessionB, HOUR, NOW)).toEqual([
      'already asked by the session “Shop”, at 02:10, and that one stands: latest at 03:10',
    ]);
    expect(() => callOff(db, sessionB, NOW)).toThrow('only the owner calls it off');
    expect(() => ask(db, sessionA, 1, NOW)).toThrow('at least 5 minutes');
    expect(restartLines(db, null, NOW)[1]).toContain('asked by “Shop” at 02:10');
    expect(callOff(db, sessionA, NOW)).toContain('called off');
    expect(() => callOff(db, sessionA, NOW)).toThrow('no restart');
  });

  describe('at once', () => {
    const SESSION_ENV = ['CLAUDE_CODE_SESSION_ID', 'VITRINE_TERMINAL'] as const;
    const kept = SESSION_ENV.map((name) => process.env[name]);
    const as = (env: Partial<Record<(typeof SESSION_ENV)[number], string>>) => {
      for (const name of SESSION_ENV) {
        if (env[name] === undefined) delete process.env[name];
        else process.env[name] = env[name];
      }
    };
    afterEach(() => as(Object.fromEntries(SESSION_ENV.map((name, i) => [name, kept[i]]))));

    const run = async (name: string, flags: Record<string, boolean>) => {
      const command = [...SESSION, ...DAEMON].find((c) => c.name === name);
      await command?.run(new Input(name, flags));
    };
    const stop = () => run('session daemon', { stop: true });

    test('a session stops no daemon, and is told how to ask for a quiet moment', async () => {
      for (const env of [{ CLAUDE_CODE_SESSION_ID: A }, { VITRINE_TERMINAL: 'a-terminal' }]) {
        as(env);
        await expect(stop()).rejects.toThrow('a session never stops the session daemon at once');
        await expect(stop()).rejects.toThrow('vitrine daemon restart --when-idle');
        await expect(stop()).rejects.toThrow('outside any Claude Code session');
      }
      expect(notices()).toEqual([]);
    });

    test('nor does it restart one without a quiet moment', async () => {
      as({ CLAUDE_CODE_SESSION_ID: A });
      await expect(run('daemon restart', {})).rejects.toThrow(
        'a session never restarts the session daemon at once',
      );
      expect(pendingRestart(db)).toBeNull();
    });

    test('the owner’s stop goes on to the daemon', async () => {
      as({});
      await expect(stop()).rejects.toThrow('not running');
    });
  });
});
