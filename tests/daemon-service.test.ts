// The session daemon stopped and restarted from outside it (src/daemon/service.ts), with a system
// and a daemon that are not there: no process is started, asked or signalled.
import { expect, test } from 'bun:test';
import type { Ran } from '../src/core/run.ts';
import type { Hello } from '../src/daemon/protocol.ts';
import {
  BACK_MS,
  lookCommand,
  NOT_SERVED,
  restartRunning,
  type ServiceDeps,
  STOP_MS,
  serviceOf,
  stopRunning,
} from '../src/daemon/service.ts';

const ran = (out: string, code = 0, err = ''): Ran => ({
  code,
  signal: null,
  out,
  err,
  stdout: Buffer.from(out),
  timedOut: false,
  failed: null,
});
const hello = (pid: number): Hello => ({
  protocol: 1,
  pid,
  startedAt: 0,
  socket: '/tmp/daemon.sock',
  running: 0,
  sessions: 0,
});

/** A system whose clock moves with each sleep, and the daemon as it answers at each time. */
function system(
  platform: NodeJS.Platform,
  answers: (at: number, killed: boolean) => Hello | null,
  run: (argv: string[]) => Ran,
) {
  let at = 0;
  const did: string[] = [];
  const deps: Partial<ServiceDeps> = {
    platform,
    uid: 501,
    now: () => at,
    sleep: async (ms) => {
      at += ms;
    },
    hello: async () =>
      answers(
        at,
        did.some((d) => d.startsWith('kill') || d.includes('restart')),
      ),
    kill: (pid) => did.push(`kill ${pid}`),
    intent: (by) => did.push(`intent ${by}`),
    run: async (argv) => {
      if (!argv.includes('print') && !argv.includes('show')) did.push(argv.join(' '));
      return run(argv);
    },
  };
  return { deps, did };
}

const PRINT = 'gui/501/com.vitrine.sessions = {\n\tactive count = 1\n\tpid = 100\n}\n';

test('the service that runs a daemon is told by its pid', async () => {
  const mac = system(
    'darwin',
    () => null,
    () => ran(PRINT),
  ).deps;
  expect(await serviceOf(100, mac)).toBe('launchd');
  // Another daemon than the service's: a test's, or one run by hand.
  expect(await serviceOf(101, mac)).toBeNull();
  const none = system(
    'darwin',
    () => null,
    () => ran('', 113),
  ).deps;
  expect(await serviceOf(100, none)).toBeNull();
  const linux = system(
    'linux',
    () => null,
    () => ran('100\n'),
  ).deps;
  expect(await serviceOf(100, linux)).toBe('systemd');
  expect(
    await serviceOf(
      100,
      system(
        'linux',
        () => null,
        () => ran('', 1),
      ).deps,
    ),
  ).toBeNull();
});

test('a stop says first that it is on purpose, and waits until the daemon is gone', async () => {
  const { deps, did } = system(
    'darwin',
    (at) => (at < 1000 ? hello(100) : null),
    () => ran(''),
  );
  expect(await stopRunning(100, 'command', deps)).toBeNull();
  expect(did).toEqual(['intent command', 'kill 100']);
  const stays = system(
    'darwin',
    () => hello(100),
    () => ran(''),
  );
  expect(await stopRunning(100, 'command', stays.deps)).toBe(
    `pid 100 did not stop within ${STOP_MS / 1000} s`,
  );
});

test('launchd starts it again by itself after the stop', async () => {
  const { deps, did } = system(
    'darwin',
    (at, killed) => (!killed || at < 1000 ? hello(100) : at < 9000 ? null : hello(200)),
    () => ran(PRINT),
  );
  expect(await restartRunning(100, 'when-idle', deps)).toEqual({ daemon: hello(200) });
  expect(did).toEqual(['intent when-idle', 'kill 100']);
});

test('systemd is asked to, since it leaves a unit that stopped cleanly alone', async () => {
  const { deps, did } = system(
    'linux',
    (_at, asked) => hello(asked ? 200 : 100),
    (argv) => ran(argv.includes('show') ? '100\n' : ''),
  );
  expect(await restartRunning(100, 'when-idle', deps)).toEqual({ daemon: hello(200) });
  expect(did).toEqual(['intent when-idle', 'systemctl --user restart vitrine-sessions.service']);
  const refuses = system(
    'linux',
    () => hello(100),
    (argv) => (argv.includes('show') ? ran('100\n') : ran('', 1, 'no bus\n')),
  );
  expect(await restartRunning(100, 'when-idle', refuses.deps)).toEqual({
    failed: 'systemctl could not restart it: no bus',
  });
});

test('one no service runs is not stopped, and one that stays away is a failure', async () => {
  const byHand = system(
    'darwin',
    () => hello(100),
    () => ran('', 113),
  );
  expect(await restartRunning(100, 'when-idle', byHand.deps)).toEqual({ failed: NOT_SERVED });
  expect(byHand.did).toEqual([]);
  const lost = system(
    'darwin',
    (_at, killed) => (killed ? null : hello(100)),
    () => ran(PRINT),
  );
  expect(await restartRunning(100, 'when-idle', lost.deps)).toEqual({
    failed: `it did not come back within ${BACK_MS / 1000} s`,
  });
});

test('the command to look is the system’s own', () => {
  expect(lookCommand('darwin', 501)).toBe('launchctl print gui/501/com.vitrine.sessions');
  expect(lookCommand('linux', 1000)).toBe('systemctl --user status vitrine-sessions.service');
});
