// A session without a terminal that asked to sleep until its wake-up (src/server/scheduler.ts) stays
// up while a page shows it, by the pages' own signs (src/server/on-screen.ts): nothing attaches to
// one, so the daemon counts no viewers.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { createHosted, type HostedRow, toHosted } from '../src/core/hosted.ts';
import { keepReadMarks } from '../src/core/read-marks.ts';
import { createWake } from '../src/core/schedule-store.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession } from '../src/core/store.ts';
import { ON_SCREEN_MS, onScreen } from '../src/server/on-screen.ts';
import { Scheduler, type SchedulerDaemon } from '../src/server/scheduler.ts';

const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
const HOME = mkdtempSync(join(tmpdir(), 'vitrine-wake-sleep-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db = open();
const T0 = new Date(2026, 11, 16, 12, 0).getTime();
const HOUR = 60 * 60_000;
const SID = '11111111-2222-4333-8444-555555555555';

let now = T0;
let reading: Set<string>;
let stopped: string[];

const daemon: SchedulerDaemon = {
  list: async () =>
    db
      .select()
      .from(t.hostedSessions)
      .all()
      .map((r) => ({ ...toHosted(r), status: 'idle' as const, viewers: 0 })),
  stop: async (id) => {
    stopped.push(id);
    db.sqlite.query("UPDATE hosted_sessions SET state = 'sleeping' WHERE id = ?").run(id);
  },
  prompt: async () => Promise.reject(new Error('nothing is due')),
  create: async () => Promise.reject(new Error('nothing is due')),
  read: async () => ({ draft: null }),
  send: async () => undefined,
};

const scheduler = () =>
  new Scheduler({
    db,
    notify: () => {},
    daemon,
    now: () => now,
    spend: () => 0,
    live: () => new Map(),
    stateFile: join(HOME, 'scheduler.json'),
    onScreen: (sid, at) => onScreen(db, (id) => reading.has(id), sid, at),
  });

function asleepUntilWake(backing: 'chat' | 'terminal'): HostedRow {
  ensureSession(db, SID, { cwd: '/Users/me/shop' });
  const row = createHosted(db, {
    cwd: '/Users/me/shop',
    title: 'Shop',
    state: 'running',
    origin: 'new',
    backing,
    claudeSessionId: SID,
  });
  createWake(
    db,
    {
      id: 'w-00000001',
      action: 'wake',
      hostedId: row.id,
      sessionId: SID,
      at: T0 + 3 * HOUR,
      note: 'Check the deploy',
      chain: 1,
      payload: { as: 'same', by: 'rule', sleeps: true, model: 'claude-opus-5-5' },
    },
    T0,
  );
  return row;
}

beforeEach(() => {
  db.sqlite.exec(
    'DELETE FROM schedules; DELETE FROM hosted_sessions; DELETE FROM read_marks; DELETE FROM sessions',
  );
  rmSync(join(HOME, 'scheduler.json'), { force: true });
  now = T0 + 15_000;
  reading = new Set();
  stopped = [];
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
  if (before.home === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = before.home;
  if (before.claude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = before.claude;
});

test('read by nobody, it sleeps', async () => {
  const row = asleepUntilWake('chat');
  expect((await scheduler().tick()).slept).toEqual([row.id]);
  expect(stopped).toEqual([row.id]);
});

test('its chat open in a page, it stays up; closed, it sleeps at the next look', async () => {
  const row = asleepUntilWake('chat');
  reading.add(SID);
  const s = scheduler();
  expect((await s.tick()).slept).toEqual([]);
  reading.delete(SID);
  now += 15_000;
  expect((await s.tick()).slept).toEqual([row.id]);
});

test('looked at a moment ago on any device, it stays up for two minutes', async () => {
  const row = asleepUntilWake('chat');
  keepReadMarks(db, { now, sessions: { [row.id]: now } }, now);
  const s = scheduler();
  now += 15_000;
  expect((await s.tick()).slept).toEqual([]);
  now += ON_SCREEN_MS;
  expect((await s.tick()).slept).toEqual([row.id]);
});

test('one in a terminal goes by its viewers, as before', async () => {
  const row = asleepUntilWake('terminal');
  reading.add(SID);
  expect((await scheduler().tick()).slept).toEqual([row.id]);
});
