// Runs a command as a child the event loop awaits, with a deadline: the one way Vitrine runs a
// command and waits for its answer. Never Bun.spawnSync: on Bun 1.3 a synchronous spawn can lose
// the child's exit (oven-sh/bun#34069, fixed upstream by oven-sh/bun#40508) and then blocks the
// whole process for good, where no timer can fire. Here the deadline always fires: it stops the
// command and everything it started (its process group), and the promise settles even when a
// process outside the group still holds the output open.

/** What a command did. */
export interface Ran {
  /** The exit code; null when it did not exit on its own (a signal, the deadline) or never ran. */
  code: number | null;
  /** The signal that ended it, if one did. */
  signal: string | null;
  /** Standard output and standard error as text; empty when not piped. */
  out: string;
  err: string;
  /** Standard output as bytes, for binary output. */
  stdout: Buffer;
  /** The deadline passed: the command was stopped, or no longer waited for. */
  timedOut: boolean;
  /** `signal` stopped it before it ended. */
  aborted?: boolean;
  /** Why it could not be started (no such file and the like); null when it started. */
  failed: string | null;
}

export interface RunOptions {
  /** How long it may take, reading its output included. */
  timeoutMs: number;
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Bytes to write to it; 'ignore' (the default) gives it none, 'inherit' this one's. */
  stdin?: 'ignore' | 'inherit' | Uint8Array;
  stdout?: 'pipe' | 'inherit' | 'ignore';
  stderr?: 'pipe' | 'inherit' | 'ignore';
  /**
   * Starts it in a process group (and session) of its own, so the deadline stops what it started
   * too; the default. False for a command that shares this one's terminal (Ctrl-C reaches it).
   */
  group?: boolean;
  /** After the deadline's SIGTERM, how long before SIGKILL. */
  graceMs?: number;
  /** Most bytes kept of each stream; the rest is read and dropped. */
  maxBytes?: number;
  /** Stops it before its deadline, as the deadline would. */
  signal?: AbortSignal;
  /** Told the process id once it has started (its process group's too, with `group`). */
  onStart?: (pid: number) => void;
}

const GRACE_MS = 2000;
/** After SIGKILL, how long the output may still stay open before it is no longer waited for. */
const DRAIN_MS = 1000;
const MAX_BYTES = 16 * 1024 * 1024;

/** Reads a stream to its end (or until `stop` resolves), keeping at most `max` bytes. */
async function collect(
  stream: ReadableStream<Uint8Array> | number | undefined | null,
  max: number,
  stop: Promise<void>,
): Promise<Buffer> {
  if (!(stream instanceof ReadableStream)) return Buffer.alloc(0);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let stopped = false;
  void stop.then(() => {
    stopped = true;
    reader.cancel().catch(() => {});
  });
  try {
    while (!stopped) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size < max) {
        const kept = value.subarray(0, max - size);
        chunks.push(kept);
        size += kept.byteLength;
      }
    }
  } catch {
    // cancelled, or the pipe broke: what was read stays
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

/** Runs `argv` and waits for it, at most `timeoutMs` (then it is stopped). Never throws. */
export async function runCommand(argv: string[], options: RunOptions): Promise<Ran> {
  const {
    timeoutMs,
    cwd,
    env,
    stdin = 'ignore',
    stdout = 'pipe',
    stderr = 'pipe',
    group = true,
    graceMs = GRACE_MS,
    maxBytes = MAX_BYTES,
    signal,
    onStart,
  } = options;
  let proc: Bun.Subprocess;
  try {
    proc = Bun.spawn(argv, {
      cwd,
      env,
      stdin,
      stdout,
      stderr,
      detached: group,
    });
  } catch (error) {
    const failed = error instanceof Error ? error.message : String(error);
    return {
      code: null,
      signal: null,
      out: '',
      err: '',
      stdout: Buffer.alloc(0),
      timedOut: false,
      failed,
    };
  }
  onStart?.(proc.pid);
  const kill = (signal: 'SIGTERM' | 'SIGKILL') => {
    if (group) {
      try {
        process.kill(-proc.pid, signal);
      } catch {
        // no one left in its group
      }
    }
    try {
      proc.kill(signal);
    } catch {
      // gone already
    }
  };
  let timedOut = false;
  let giveUp: () => void = () => {};
  const gaveUp = new Promise<void>((resolve) => {
    giveUp = resolve;
  });
  const timers: ReturnType<typeof setTimeout>[] = [];
  let aborted = false;
  const end = () => {
    kill('SIGTERM');
    timers.push(
      setTimeout(() => {
        kill('SIGKILL');
        timers.push(setTimeout(giveUp, DRAIN_MS));
      }, graceMs),
    );
  };
  timers.push(
    setTimeout(() => {
      if (aborted) return;
      timedOut = true;
      end();
    }, timeoutMs),
  );
  const abort = () => {
    if (timedOut || aborted) return;
    aborted = true;
    end();
  };
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  try {
    const [outBytes, errBytes] = await Promise.all([
      collect(proc.stdout, maxBytes, gaveUp),
      collect(proc.stderr, maxBytes, gaveUp),
      Promise.race([proc.exited, gaveUp]),
    ]);
    return {
      code: timedOut || aborted ? null : proc.exitCode,
      signal: proc.signalCode == null ? null : String(proc.signalCode),
      out: outBytes.toString('utf8'),
      err: errBytes.toString('utf8'),
      stdout: outBytes,
      timedOut,
      ...(aborted ? { aborted } : {}),
      failed: null,
    };
  } finally {
    for (const timer of timers) clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/** The command as words, for a message: `git rev-parse HEAD`. */
export function commandLine(argv: readonly string[]): string {
  return argv
    .map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : JSON.stringify(word)))
    .join(' ');
}

/** Where the system's own commands live. A service starts with a short PATH (launchd's, as the install writes it, has no sbin folder), so `sysctl` and the like are not found by name there. */
export const SYSTEM_DIRS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'] as const;

/** A system command by its full path: from PATH first, else from the system's folders; the bare name when neither has it. */
export function systemCommand(name: string, path = process.env.PATH ?? ''): string {
  return Bun.which(name, { PATH: [path, ...SYSTEM_DIRS].filter(Boolean).join(':') }) ?? name;
}
