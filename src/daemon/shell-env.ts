// The environment a hosted session's claude starts with: the one the owner's login shell builds
// in a terminal window, read from that shell run without a terminal, so nothing its start-up files
// ask can wait on the session's screen before Claude is up.
//
// `<shell> -l -i -c <script>` reads the same start-up files as a terminal window (zsh: .zshenv,
// .zprofile, .zshrc, .zlogin; bash: .bash_profile, which usually sources .bashrc; sh: .profile),
// in the session's folder and with the environment the terminal gets. It runs in a session of its
// own (runCommand's process group is made with setsid), so it has no controlling terminal: stdin is
// empty, stdout a pipe and /dev/tty cannot be opened. Start-up code that asks only on a terminal
// (oh-my-zsh's update check tests stdout, the powerlevel10k wizard and compinit's question look for
// one) stays quiet, and code that reads the terminal anyway (zsh's `read -q`, ssh-add asking for a
// passphrase) fails at once instead of waiting. A deadline stops anything else.
//
// The script prints a marker, a word saying whether the claude command is an alias or a function
// there, the environment (`env -0`) and an end marker; whatever the start-up files print around it
// is ignored. Nothing the shell prints is ever logged: an environment holds tokens. Its standard
// error is not even read.
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { runCommand } from '../core/run.ts';

/** How long the start-up files may take, by default. */
export const ENV_TIMEOUT_MS = 10_000;
/** How long an environment read is used for new sessions in the same folder. */
export const ENV_FRESH_MS = 10 * 60_000;
/** How long a failed read is remembered, so a burst of starts does not wait out the deadline each. */
export const ENV_FAILED_MS = 60_000;

/** What the shell knows `claude` as, besides a program on PATH: what only a shell can run. */
export type ShellCommandKind = 'alias' | 'function' | null;

export type ShellEnv =
  | { ok: true; env: Record<string, string>; claudeIs: ShellCommandKind }
  | { ok: false; reason: string };

const BEGIN = 'vitrine-env-begin-';
const END = 'vitrine-env-end-';

/**
 * The script the shell runs once its start-up files have: the markers around `env -0`, and what
 * `type` says of `command` (only "alias" or "function" is kept, never the definition).
 */
export function captureScript(nonce: string, command: string | null): string {
  // A name only: a path is never an alias or a function, and nothing else goes into the script.
  const name = command && /^[\w.+-]+$/.test(command) ? command : null;
  const kind = name
    ? `case "$(type ${name} 2>/dev/null)" in *"is an alias"*|*"is aliased"*) k=alias ;; *"is a function"*|*"is a shell function"*) k=function ;; esac; `
    : '';
  // Not `command -p env`: bash and dash give the command their default PATH, not the shell's.
  return (
    `k=; ${kind}printf '\\0${BEGIN}${nonce}\\0%s\\0' "$k"; ` +
    `env -0 2>/dev/null || /usr/bin/env -0; printf '${END}${nonce}\\0'`
  );
}

/** The environment between the markers of `captureScript`; null when they are not both there. */
export function parseCapture(
  out: Buffer | string,
  nonce: string,
): { env: Record<string, string>; claudeIs: ShellCommandKind } | null {
  const text = typeof out === 'string' ? out : out.toString('utf8');
  const begin = `\0${BEGIN}${nonce}\0`;
  const start = text.indexOf(begin);
  if (start < 0) return null;
  const end = text.indexOf(`${END}${nonce}\0`, start + begin.length);
  if (end < 0) return null;
  const [kind = '', ...entries] = text.slice(start + begin.length, end).split('\0');
  const env: Record<string, string> = {};
  for (const entry of entries) {
    const eq = entry.indexOf('=');
    if (eq > 0) env[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  return { env, claudeIs: kind === 'alias' || kind === 'function' ? kind : null };
}

/**
 * Runs the login shell's start-up files without a terminal, in `cwd`, starting from `env`, and
 * returns the environment they leave, or why there is none. Never throws.
 */
export async function readShellEnv(
  shell: string,
  cwd: string,
  env: Record<string, string>,
  command: string | null,
  timeoutMs = ENV_TIMEOUT_MS,
): Promise<ShellEnv> {
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const ran = await runCommand([shell, '-l', '-i', '-c', captureScript(nonce, command)], {
    timeoutMs,
    cwd,
    env,
    stdin: 'ignore',
    stderr: 'ignore',
    graceMs: 500,
    maxBytes: 4 * 1024 * 1024,
  });
  if (ran.failed) return { ok: false, reason: `${shell} could not be started (${ran.failed})` };
  if (ran.timedOut) {
    return {
      ok: false,
      reason: `${shell} did not finish its start-up files within ${Math.round(timeoutMs / 1000)} s`,
    };
  }
  const parsed = parseCapture(ran.stdout, nonce);
  if (!parsed) {
    const how = ran.signal
      ? `was ended by ${ran.signal}`
      : ran.code === 0
        ? 'exited'
        : `exited with code ${ran.code}`;
    return { ok: false, reason: `${shell} ${how} before it printed its environment` };
  }
  if (!parsed.env.PATH) return { ok: false, reason: `${shell} left no PATH` };
  return { ok: true, env: parsed.env, claudeIs: parsed.claudeIs };
}

/** The start-up files a change to which makes a cached environment stale. */
function startupFiles(env: Record<string, string>): string[] {
  const home = env.HOME ?? '';
  const zdot = env.ZDOTDIR || home;
  const own = home
    ? [
        ...['.zshenv', '.zprofile', '.zshrc', '.zlogin'].map((f) => join(zdot, f)),
        ...['.bash_profile', '.bash_login', '.profile', '.bashrc', '.kshrc'].map((f) =>
          join(home, f),
        ),
      ]
    : [];
  const etc = ['zshenv', 'zprofile', 'zshrc', 'zlogin', 'profile', 'bashrc', 'bash.bashrc'];
  return [...own, ...etc.map((f) => join('/etc', f))];
}

/** When each start-up file last changed, as one string. */
function signature(files: string[]): string {
  return files
    .map((file) => {
      try {
        return String(statSync(file).mtimeMs);
      } catch {
        return '-';
      }
    })
    .join(',');
}

interface Entry {
  at: number;
  files: string;
  result: ShellEnv;
}

export interface ShellEnvOptions {
  timeoutMs?: number;
  freshMs?: number;
  failedMs?: number;
  /** For tests: how the environment is read. */
  read?: typeof readShellEnv;
  now?: () => number;
}

/**
 * The login shell's environment per shell, folder and starting environment, read again after
 * ENV_FRESH_MS, when a start-up file in the home folder or /etc changed, or (after a failure)
 * after ENV_FAILED_MS. Starts that ask at once share one read.
 */
export class ShellEnvCache {
  readonly #entries = new Map<string, Entry>();
  readonly #pending = new Map<string, Promise<ShellEnv>>();
  readonly #options: ShellEnvOptions;

  constructor(options: ShellEnvOptions = {}) {
    this.#options = options;
  }

  /** The environment, and whether this call read it (false: from the cache or a read under way). */
  async get(
    shell: string,
    cwd: string,
    env: Record<string, string>,
    command: string | null,
  ): Promise<{ result: ShellEnv; read: boolean }> {
    const now = this.#options.now ?? Date.now;
    const key = JSON.stringify([shell, cwd, command, env]);
    const files = signature(startupFiles(env));
    const known = this.#entries.get(key);
    const fresh = known?.result.ok
      ? (this.#options.freshMs ?? ENV_FRESH_MS)
      : (this.#options.failedMs ?? ENV_FAILED_MS);
    if (known && now() - known.at < fresh && known.files === files) {
      return { result: known.result, read: false };
    }
    const pending = this.#pending.get(key);
    if (pending) return { result: await pending, read: false };
    const read = this.#options.read ?? readShellEnv;
    const reading = read(shell, cwd, env, command, this.#options.timeoutMs ?? ENV_TIMEOUT_MS);
    this.#pending.set(key, reading);
    try {
      const result = await reading;
      this.#entries.delete(key);
      this.#entries.set(key, { at: now(), files, result });
      // The oldest go first: one entry per folder sessions start in, a few dozen at most.
      while (this.#entries.size > 64) {
        const oldest = this.#entries.keys().next().value;
        if (oldest === undefined) break;
        this.#entries.delete(oldest);
      }
      return { result, read: true };
    } finally {
      this.#pending.delete(key);
    }
  }
}
