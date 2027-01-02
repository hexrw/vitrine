// The restart at a quiet moment against a real session daemon (docs/sessions.md, "Restarting the
// daemon when nothing works"), with the fake claude of tests/sessions-env.ts: it waits for what was
// typed a moment ago, stops the daemon on purpose, finds the next one, and leaves the session asleep
// with its conversation, or brings back one whose prompt cache is alive, and sends it nothing. And the command's refusals, as a process. No service is asked to do anything:
// a test's daemon is none of its.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { askRestart, daemonRestart, pendingRestart } from '../src/core/daemon-restart-store.ts';
import { open } from '../src/core/db.ts';
import { getHosted } from '../src/core/hosted.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { call, DaemonConnection, hello } from '../src/daemon/client.ts';
import { stopRunning } from '../src/daemon/service.ts';
import { DaemonRestart, restartDaemon } from '../src/server/daemon-restart.ts';
import { type Daemon, sandbox, startDaemon, until, vitrine } from './sessions-env.ts';

// Real processes and terminals: slower machines (CI) need more than the default 5 s.
setDefaultTimeout(60_000);

const MIN = 60_000;
const box = sandbox('vitrine-daemon-restart-live-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
let daemon: Daemon;

beforeAll(async () => {
  daemon = await startDaemon(box);
});
afterAll(async () => {
  await daemon?.stop();
  db.sqlite.close();
  box.cleanup();
});

test('the command refuses a session at once, and a daemon no service runs', async () => {
  const session = { CLAUDE_CODE_SESSION_ID: '11111111-1111-4111-8111-111111111111' };
  const atOnce = await vitrine(box, ['daemon', 'restart'], { env: session });
  expect(atOnce.code).toBe(2);
  expect(atOnce.err).toContain('never restarts the session daemon at once');
  const owners = await vitrine(box, ['daemon', 'restart']);
  expect(owners.code).toBe(2);
  expect(owners.err).toContain('--when-idle');
  const byHand = await vitrine(box, ['daemon', 'restart', '--when-idle']);
  expect(byHand.code).toBe(1);
  expect(byHand.err).toContain('no service runs this session daemon');
  expect(pendingRestart(db)).toBeNull();
  const none = await vitrine(box, ['daemon', 'restart', '--cancel']);
  expect(none.code).toBe(1);
  expect((await vitrine(box, ['daemon', 'status'])).out).toContain('the session daemon runs');
});

/** The restart as the server does it, but the stop and the next start are the test's own daemon's. */
const restartHere = () =>
  new DaemonRestart({
    db,
    critical: () => false,
    daemon: {
      ...restartDaemon(),
      served: async () => true,
      restart: async (pid) => {
        const why = await stopRunning(pid, 'when-idle');
        if (why) return { failed: why };
        await daemon.proc.exited;
        expect(daemon.log()).toContain('on purpose: when-idle');
        daemon = await startDaemon(box);
        const next = await hello();
        return next ? { daemon: next } : { failed: 'none came' };
      },
    },
  });

/** A session that runs and waits for a prompt, with its Claude session id. */
async function idleSession(folder: string): Promise<{ id: string; sid: string; cwd: string }> {
  const cwd = join(box.work, folder);
  mkdirSync(cwd, { recursive: true });
  const { id } = await call('create', { cwd });
  await until(async () => (await call('get', { id })).status === 'idle', 'the session to be idle');
  await until(() => !!getHosted(db, id)?.claudeSessionId, 'its Claude session id');
  return { id, sid: getHosted(db, id)?.claudeSessionId ?? '', cwd };
}

test('waits for what was just typed, then restarts it and leaves the session asleep', async () => {
  const session = await idleSession('quiet');
  // Typed by a viewer, as a person does, not sent by a command; it leaves nothing in the box.
  const nothing = () => {};
  const viewer = await DaemonConnection.open({
    message: nothing,
    output: nothing,
    screen: nothing,
    close: nothing,
  });
  viewer.send({ t: 'attach', session: session.id });
  await until(async () => (await call('get', { id: session.id })).viewers === 1, 'the viewer');
  viewer.input(new TextEncoder().encode(' \x7f'));
  await until(async () => (await call('get', { id: session.id })).inputAt, 'the key typed');
  viewer.close();

  const before = await hello();
  const restart = restartHere();
  const start = Date.now();
  askRestart(db, { by: 'owner' }, 60 * MIN, start);
  await restart.tick(start);
  expect((await restart.view(start)).waits).toMatchObject([{ why: 'typed', count: 1 }]);

  const quiet = start + 3 * MIN;
  await restart.tick(quiet);
  expect((await restart.view(quiet)).state).toBe('quiet');
  expect((await hello())?.pid).toBe(before?.pid);
  await restart.tick(quiet + MIN);

  expect((await hello())?.pid).not.toBe(before?.pid);
  expect(daemonRestart(db)).toMatchObject({ request: null, last: { how: 'done' } });
  const after = await call('get', { id: session.id });
  expect(after.claudeSessionId).not.toBeNull();
  expect(['sleeping', 'running']).toContain(after.state);
});

test('brings back one whose prompt cache is alive, and sends it nothing', async () => {
  // Also with this on: it is for a turn that was cut off, and nobody asked for one here.
  setSettings(db, { sessionContinueAfterRestart: true });
  const { id, sid, cwd } = await idleSession('warm');
  ensureSession(db, sid, { cwd });
  const warm = { version: 1, cacheAt: Date.now(), cacheLifetime: 60 * MIN, cacheTokens: 9000 };
  db.insert(t.activity)
    .values({ sessionId: sid, ...warm })
    .onConflictDoUpdate({ target: t.activity.sessionId, set: warm })
    .run();
  const before = getHosted(db, id);

  const restart = restartHere();
  const start = Date.now() + 3 * MIN;
  askRestart(db, { by: 'owner' }, 60 * MIN, start);
  await restart.tick(start);
  await restart.tick(start + MIN);
  expect(daemonRestart(db).last).toMatchObject({ how: 'done', resumed: 1 });

  await until(async () => (await call('get', { id })).status === 'idle', 'it to be back');
  await until(() => !!getHosted(db, id)?.restartResumedAt, 'the mark that it was brought back');
  // Long enough for a prompt typed after the start to be answered.
  await Bun.sleep(2000);
  const args = readFileSync(join(cwd, 'claude.args'), 'utf8').trim().split('\n');
  expect(args.slice(0, 2)).toEqual(['--resume', sid]);
  const { text } = await call('read', { id, lines: 200 });
  expect(text).toContain(`fake claude ${sid} ready`);
  expect(text).not.toMatch(/first prompt:|reply:/);
  expect(getHosted(db, id)).toMatchObject({
    state: 'running',
    claudeSessionId: sid,
    promptedAt: before?.promptedAt ?? null,
    cutBusy: 0,
  });
});
