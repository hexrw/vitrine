// Stopping the running session daemon on purpose, and restarting the one a service runs, from
// outside it: for `vitrine session daemon --stop` and for the web server's restart at a quiet moment
// (src/server/daemon-restart.ts). The daemon itself imports none of this, so a deploy brings it.
//
// A restart is what install.sh --restart-sessions does: the stop intent first (restart.ts), then
// launchd or systemd starts the installed build. launchd keeps the daemon up (KeepAlive), so there a
// stop is enough; systemd restarts a unit that stopped cleanly only when asked. One started by hand
// would stay stopped, so it is never restarted here.
import { runCommand } from '../core/run.ts';
import { hello as askHello } from './client.ts';
import type { Hello } from './protocol.ts';
import { writeIntent } from './restart.ts';

/** The services install.sh writes. */
export const LAUNCHD_LABEL = 'com.vitrine.sessions';
export const SYSTEMD_UNIT = 'vitrine-sessions.service';

export type DaemonService = 'launchd' | 'systemd';

/** Why a restart cannot be asked for: a stop would be the end of it. */
export const NOT_SERVED =
  'no service runs this session daemon, so nothing would start it again: stop it and start it yourself';
export const NO_DAEMON =
  'the session daemon does not run: ./install.sh starts it, with the installed build';

/** How long the stop may take, as install.sh's units allow it and a little more. */
export const STOP_MS = 30_000;
/** How long the next one may take to answer: launchd waits up to ten seconds between two starts. */
export const BACK_MS = 60_000;
const LOOK_MS = 200;

export interface ServiceDeps {
  hello: () => Promise<Hello | null>;
  run: typeof runCommand;
  kill: (pid: number) => void;
  intent: (by: string) => void;
  sleep: (ms: number) => Promise<unknown>;
  now: () => number;
  platform: NodeJS.Platform;
  uid: number;
}

const real = (): ServiceDeps => ({
  hello: () => askHello(),
  run: runCommand,
  kill: (pid) => void process.kill(pid, 'SIGTERM'),
  intent: (by) => writeIntent(by),
  sleep: (ms) => Bun.sleep(ms),
  now: Date.now,
  platform: process.platform,
  uid: process.getuid?.() ?? 0,
});

/** The service that runs the daemon with this pid, asked of the system; null for one run by hand. */
export async function serviceOf(
  pid: number,
  deps: Partial<ServiceDeps> = {},
): Promise<DaemonService | null> {
  const { run, platform, uid } = { ...real(), ...deps };
  const asked = async (argv: string[]) => {
    const ran = await run(argv, { timeoutMs: 10_000, stderr: 'ignore' });
    return ran.code === 0 ? ran.out : '';
  };
  if (platform === 'darwin') {
    const out = await asked(['launchctl', 'print', `gui/${uid}/${LAUNCHD_LABEL}`]);
    return Number(/^\s*pid = (\d+)/m.exec(out)?.[1]) === pid ? 'launchd' : null;
  }
  const out = await asked([
    'systemctl',
    '--user',
    'show',
    '--property=MainPID',
    '--value',
    SYSTEMD_UNIT,
  ]);
  return Number(out.trim()) === pid ? 'systemd' : null;
}

/** Waits until the daemon with this pid no longer answers; false when it still does in the end. */
async function gone(pid: number, d: ServiceDeps): Promise<boolean> {
  const until = d.now() + STOP_MS;
  while (d.now() < until) {
    await d.sleep(LOOK_MS);
    const other = await d.hello();
    if (!other || other.pid !== pid) return true;
  }
  return false;
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Stops the running daemon on purpose: the intent, SIGTERM, and a wait until it no longer answers.
 * Null once it has stopped, else why not.
 */
export async function stopRunning(
  pid: number,
  by: string,
  deps: Partial<ServiceDeps> = {},
): Promise<string | null> {
  const d = { ...real(), ...deps };
  d.intent(by);
  try {
    d.kill(pid);
  } catch (error) {
    return `could not stop pid ${pid}: ${reason(error)}`;
  }
  return (await gone(pid, d)) ? null : `pid ${pid} did not stop within ${STOP_MS / 1000} s`;
}

export type Restarted = { daemon: Hello } | { failed: string };

/** Restarts the daemon its service runs, and waits until the next one answers. */
export async function restartRunning(
  pid: number,
  by: string,
  deps: Partial<ServiceDeps> = {},
): Promise<Restarted> {
  const d = { ...real(), ...deps };
  const service = await serviceOf(pid, d);
  if (!service) return { failed: NOT_SERVED };
  if (service === 'launchd') {
    const why = await stopRunning(pid, by, d);
    if (why) return { failed: why };
  } else {
    d.intent(by);
    const ran = await d.run(['systemctl', '--user', 'restart', SYSTEMD_UNIT], {
      timeoutMs: STOP_MS,
    });
    if (ran.code !== 0) {
      return { failed: `systemctl could not restart it: ${ran.err.trim() || `code ${ran.code}`}` };
    }
  }
  const until = d.now() + BACK_MS;
  while (d.now() < until) {
    const next = await d.hello();
    if (next && next.pid !== pid) return { daemon: next };
    await d.sleep(LOOK_MS);
  }
  return { failed: `it did not come back within ${BACK_MS / 1000} s` };
}

/** What to run to see what became of it, for who reads that it failed. */
export const lookCommand = (platform = process.platform, uid = process.getuid?.() ?? 0): string =>
  platform === 'darwin'
    ? `launchctl print gui/${uid}/${LAUNCHD_LABEL}`
    : `systemctl --user status ${SYSTEMD_UNIT}`;
