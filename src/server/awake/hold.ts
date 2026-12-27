// Keep this Mac awake's hold (docs/remote.md, "While the Mac sleeps"): one interface, `hold()`,
// `release()`, `state()`, over ONE long-lived child that holds the machine's idle sleep off while
// it runs. The web server owns it; the session daemon knows nothing of it.
//
// macOS: `/usr/bin/caffeinate -i -w <the server's pid>`: idle sleep only (never -s, -d or -u), and
// it exits by itself when the server's process ends, so a crash never leaves the Mac held awake.
// Linux: `systemd-inhibit --what=idle --who=Vitrine --why=...` over a small `sh` loop that lives
// only while the server's pid and systemd-inhibit (its parent) do (LINUX_WATCH), where that program
// is installed: a crashed server, or a released inhibitor, ends the loop within seconds, and with
// it the inhibitor's lock. Anything else: unsupported, with words.
//
// The child is started as notify starts its own (src/daemon/notify.ts): Bun.spawn, never a
// synchronous spawn, unref'd so it never keeps the server's process alive. A child that stops by
// itself is noticed at once (`changed`) and started again at the next evaluation, at most once a
// minute; three failures in ten minutes and the hold gives up, with the reason, until `reset()`.
import { existsSync } from 'node:fs';
import { sayHere } from '../../core/say.ts';

/** The child as the hold sees it: its pid, its end, a way to stop it. */
export interface HoldChild {
  readonly pid: number;
  /** Its exit code, or null when a signal ended it. */
  readonly exited: Promise<number | null>;
  kill(): void;
}

/** Starts the child; throws when it cannot. Tests hand a fake. */
export type HoldRunner = (argv: readonly string[]) => HoldChild;

/** What the hold runs on this machine, or why it cannot. */
export type HoldProgram = { argv: readonly string[] } | { unsupported: string };

export interface HoldState {
  /** The child runs now. */
  holding: boolean;
  pid: number | null;
  since: number | null;
  /** Why it does not hold while asked to: unsupported, gave up, or the last failure. */
  problem: string | null;
  unsupported: boolean;
  gaveUp: boolean;
}

export interface AwakeHold {
  /** Holds idle sleep off; nothing when already held, given up, or waiting for its minute. */
  hold(): void;
  /** Lets go: the child is stopped. */
  release(): void;
  /** Forgets the failures (a setting changed): the next hold() tries again. */
  reset(): void;
  state(): HoldState;
}

/** The child is started again at most once a minute after one stopped by itself. */
export const RETRY_MS = 60_000;
/** Three failures within ten minutes and the hold gives up. */
export const FAILURE_WINDOW_MS = 10 * 60_000;
export const MAX_FAILURES = 3;

export const CAFFEINATE = '/usr/bin/caffeinate';

/**
 * Linux's inhibited command, run as `sh -c LINUX_WATCH vitrine-awake <the server's pid>`: it waits
 * while the server ($1) and systemd-inhibit ($PPID) live, so it never outlives either.
 */
export const LINUX_WATCH =
  'while kill -0 "$1" 2>/dev/null && kill -0 "$PPID" 2>/dev/null; do sleep 5; done';

/**
 * The program for this platform. `VITRINE_AWAKE_BIN` replaces it (tests: a fake that takes
 * caffeinate's arguments, so the real one never starts in a test); under `bun test` without it,
 * nothing is started at all.
 */
export function holdProgram({
  platform = process.platform,
  pid = process.pid,
  env = process.env,
  which = (name: string) => Bun.which(name),
  exists = existsSync,
}: {
  platform?: string;
  pid?: number;
  env?: Record<string, string | undefined>;
  which?: (name: string) => string | null;
  exists?: (path: string) => boolean;
} = {}): HoldProgram {
  const fake = env.VITRINE_AWAKE_BIN;
  if (fake) return { argv: [fake, '-i', '-w', String(pid)] };
  if (env.NODE_ENV === 'test') {
    return { unsupported: 'not started under bun test: tests hand the hold a fake' };
  }
  if (platform === 'darwin') {
    if (!exists(CAFFEINATE)) return { unsupported: `${CAFFEINATE} is missing on this Mac` };
    return { argv: [CAFFEINATE, '-i', '-w', String(pid)] };
  }
  if (platform === 'linux') {
    const inhibit = which('systemd-inhibit');
    if (!inhibit) {
      return { unsupported: 'systemd-inhibit is not installed, so idle sleep cannot be held off' };
    }
    return {
      argv: [
        inhibit,
        '--what=idle',
        '--who=Vitrine',
        `--why=${sayHere('Keep this Mac awake is on in Vitrine')}`,
        '/bin/sh',
        '-c',
        LINUX_WATCH,
        'vitrine-awake',
        String(pid),
      ],
    };
  }
  return { unsupported: `holding idle sleep off is not supported on ${platform}` };
}

/** Starts the child with Bun.spawn, unref'd: it never keeps the server's process alive. */
export const spawnHold: HoldRunner = (argv) => {
  const proc = Bun.spawn([...argv], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' });
  proc.unref();
  return {
    pid: proc.pid,
    exited: proc.exited.then(
      () => proc.exitCode,
      () => null,
    ),
    kill: () => {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Already gone.
      }
    },
  };
};

export interface ChildHoldOptions {
  program?: HoldProgram;
  run?: HoldRunner;
  now?: () => number;
  /** A child stopped by itself: the owner evaluates again and the pages hear. */
  changed?: () => void;
}

/** The hold over one child at most. */
export class ChildHold implements AwakeHold {
  readonly #program: HoldProgram;
  readonly #run: HoldRunner;
  readonly #now: () => number;
  readonly #changed: () => void;
  #child: { proc: HoldChild; since: number } | null = null;
  #lastStart: number | null = null;
  /** The last child stopped by itself (or did not start): the next start waits its minute. */
  #died = false;
  #failures: number[] = [];
  #lastFailure: string | null = null;
  #gaveUp: string | null = null;

  constructor({
    program = holdProgram(),
    run = spawnHold,
    now = Date.now,
    changed,
  }: ChildHoldOptions = {}) {
    this.#program = program;
    this.#run = run;
    this.#now = now;
    this.#changed = changed ?? (() => {});
  }

  #name(): string {
    if ('unsupported' in this.#program) return 'the hold';
    return this.#program.argv[0]?.split('/').pop() ?? 'the hold';
  }

  hold(): void {
    if ('unsupported' in this.#program || this.#gaveUp || this.#child) return;
    const now = this.#now();
    if (this.#died && this.#lastStart !== null && now - this.#lastStart < RETRY_MS) return;
    this.#lastStart = now;
    let proc: HoldChild;
    try {
      proc = this.#run(this.#program.argv);
    } catch (error) {
      this.#fail(
        `${this.#name()} did not start: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    this.#died = false;
    this.#child = { proc, since: now };
    void proc.exited.then((code) => {
      // Stopped by release() (or replaced): nothing to say.
      if (this.#child?.proc !== proc) return;
      this.#child = null;
      this.#fail(
        `${this.#name()} stopped by itself (${code === null ? 'a signal' : `exit ${code}`})`,
      );
      this.#changed();
    });
  }

  #fail(reason: string): void {
    const now = this.#now();
    this.#died = true;
    this.#lastFailure = reason;
    this.#failures = [...this.#failures.filter((at) => now - at < FAILURE_WINDOW_MS), now];
    if (this.#failures.length >= MAX_FAILURES) {
      this.#gaveUp = `${this.#name()} failed ${MAX_FAILURES} times in 10 minutes, so Vitrine gave up until a setting changes or it restarts (last: ${reason})`;
    }
  }

  release(): void {
    const child = this.#child;
    this.#child = null;
    child?.proc.kill();
  }

  reset(): void {
    this.#failures = [];
    this.#lastFailure = null;
    this.#gaveUp = null;
    this.#died = false;
  }

  state(): HoldState {
    const unsupported = 'unsupported' in this.#program ? this.#program.unsupported : null;
    const retrying =
      this.#died && this.#lastFailure ? `${this.#lastFailure}; trying again within a minute` : null;
    return {
      holding: this.#child !== null,
      pid: this.#child?.proc.pid ?? null,
      since: this.#child?.since ?? null,
      problem: unsupported ?? this.#gaveUp ?? retrying,
      unsupported: unsupported !== null,
      gaveUp: this.#gaveUp !== null,
    };
  }
}
