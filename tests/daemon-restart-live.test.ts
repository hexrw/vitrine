// The restart at a quiet moment against a real session daemon (docs/sessions.md, "Restarting the
// daemon when nothing works"), with the fake claude of tests/sessions-env.ts: it waits for what was
// typed a moment ago, stops the daemon on purpose, finds the next one, and leaves the session asleep
// with its conversation. And the command's refusals, as a process. No service is asked to do anything:
// a test's daemon is none of its.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { askRestart, daemonRestart, pendingRestart } from '../src/core/daemon-restart-store.ts';
import { open } from '../src/core/db.ts';
import { getHosted } from '../src/core/hosted.ts';
import { call, hello } from '../src/daemon/client.ts';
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

test('waits for what was just typed, then restarts it and leaves the session asleep', async () => {
  const cwd = join(box.work, 'quiet');
  mkdirSync(cwd, { recursive: true });
  const session = await call('create', { cwd });
  await until(
    async () => (await call('get', { id: session.id })).status === 'idle',
    'the session to be idle',
  );
  await until(() => !!getHosted(db, session.id)?.claudeSessionId, 'its Claude session id');
  // A key that leaves nothing in its box.
  await call('send', { id: session.id, data: ' \x7f' });

  const before = await hello();
  const real = restartDaemon();
  const restart = new DaemonRestart({
    db,
    critical: () => false,
    daemon: {
      ...real,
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
