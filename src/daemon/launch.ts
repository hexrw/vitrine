// What a hosted terminal runs, and with which environment.
//
// Claude starts straight in the terminal, as its own process (`claude --resume <id>`), with the
// environment the owner's login shell (from the password database, or $VITRINE_SESSION_SHELL)
// builds in a terminal window: its start-up files are run once without a terminal and the
// environment they leave is read (shell-env.ts), so nothing they ask can wait on the session's
// screen. `claude` is the program of that name on the PATH they set. Claude therefore has the
// terminal's own pid, and when it exits the terminal ends with it (the screen stays; waking
// resumes the session in the same terminal).
//
// When that environment cannot be read (the start-up files fail or hang without a terminal, or
// leave no claude on PATH), or claude is a zsh function there, the terminal starts the way it
// always did: the login shell as a login and interactive shell on the terminal, which then
// replaces itself with claude: `$SHELL -l -i -c 'exec "$0" "$@"' claude --resume <id>`. Its
// start-up files may then ask something before Claude is up; the daemon reports that (the
// `shell` dialog) and never answers it.
//
// The environment the shell starts from is the daemon's, without what belongs to another terminal
// or to a Claude Code that started the daemon, plus TERM, COLORTERM, a UTF-8 locale when none is
// set and a stable SSH_AUTH_SOCK: a link in the data folder that points at a working agent socket,
// so a session keeps working when the agent's own path changes (after a reboot, or a new login).
// Start-up files that choose another agent keep theirs. Claude also gets $VITRINE_TERMINAL (which
// record this is, for the SessionStart hook).
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { TERMINAL_ENV } from '../core/hosted.ts';
import { claudeDir } from '../core/paths.ts';
import { runCommand } from '../core/run.ts';
import { checkStartOptions, startArgs } from '../shared/start-options.ts';
import type { HostedStartOptions } from '../shared/types.ts';
import type { ShellEnv } from './shell-env.ts';

const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'yash']);

/** The owner's login shell, when it is one that takes `-l -i -c`; /bin/sh otherwise. */
export function loginShell(): string {
  const wanted = process.env.VITRINE_SESSION_SHELL || safeUserShell() || process.env.SHELL || '';
  return wanted && POSIX_SHELLS.has(basename(wanted)) && existsSync(wanted) ? wanted : '/bin/sh';
}

function safeUserShell(): string | null {
  try {
    return userInfo().shell;
  } catch {
    return null;
  }
}

/** The claude command: $VITRINE_SESSION_CLAUDE, or `claude` on the PATH the login shell sets. */
export const claudeCommand = () => process.env.VITRINE_SESSION_CLAUDE || 'claude';

export interface ClaudeStart {
  /** A Claude session id to resume. */
  resume?: string | null;
  /** The first prompt. */
  prompt?: string | null;
  /** The model for this process only (`--model`); Claude Code's settings keep their default. */
  model?: string | null;
  /**
   * The session's start options (src/shared/start-options.ts), checked by the daemon before the
   * start (folders that exist included); checked again here for their form, so nothing reaches
   * the command line unchecked.
   */
  startOptions?: HostedStartOptions | null;
}

/**
 * claude's arguments, in a fixed order: --resume, --model, the start options in their registry's
 * order (--permission-mode, --effort, --add-dir=<folder> each), then the first prompt. With no
 * start option the line is the one it always was.
 */
export const claudeArgs = (start: ClaudeStart): string[] => [
  ...(start.resume ? ['--resume', start.resume] : []),
  ...(start.model ? ['--model', start.model] : []),
  ...startArgs(checkStartOptions(start.startOptions)),
  ...(start.prompt ? [start.prompt] : []),
];

/** The script of a start through the login shell: it replaces itself with claude. */
export const SHELL_LAUNCH = 'exec "$0" "$@"';

/** The argv of a hosted terminal started through the login shell. */
export function terminalArgv(start: ClaudeStart, shell = loginShell()): string[] {
  return [shell, '-l', '-i', '-c', SHELL_LAUNCH, claudeCommand(), ...claudeArgs(start)];
}

/**
 * The argv of a hosted terminal that runs claude straight. With `gpgTty`, GPG_TTY is first set to
 * the terminal's own device, as `export GPG_TTY=$(tty)` in a start-up file does in a terminal
 * window (read without one, it says "not a tty"); /bin/sh -c reads no start-up file.
 */
export function directArgv(program: string, start: ClaudeStart, gpgTty = false): string[] {
  const args = claudeArgs(start);
  if (!gpgTty) return [program, ...args];
  return ['/bin/sh', '-c', `GPG_TTY=$(tty); export GPG_TTY; ${SHELL_LAUNCH}`, program, ...args];
}

/** How a terminal is started: its argv and environment, and why not straight when it is not. */
export interface LaunchPlan {
  argv: string[];
  env: Record<string, string>;
  how: 'direct' | 'shell';
  /** Why it starts through the shell; null when it starts straight. */
  why: string | null;
  /** Worth a line in the log about a straight start (an alias that does not run). */
  note: string | null;
}

/**
 * Plans the start of record `id`'s terminal from what reading the login shell's environment gave
 * (`shellEnv`, or why it failed): claude straight with that environment, or the shell as before.
 * `base` is the environment the shell starts from (shellStartEnv).
 */
export function planLaunch(input: {
  id: string;
  cwd: string;
  start: ClaudeStart;
  shell: string;
  command: string;
  base: Record<string, string>;
  shellEnv: ShellEnv;
}): LaunchPlan {
  const { id, cwd, start, shell, command, base, shellEnv } = input;
  const viaShell = (why: string): LaunchPlan => ({
    argv: [shell, '-l', '-i', '-c', SHELL_LAUNCH, command, ...claudeArgs(start)],
    env: { ...base, [TERMINAL_ENV]: id },
    how: 'shell',
    why,
    note: null,
  });
  if (!shellEnv.ok) return viaShell(shellEnv.reason);
  // zsh's exec runs a function of that name (other shells' exec runs the program): as before.
  if (shellEnv.claudeIs === 'function' && basename(shell) === 'zsh') {
    return viaShell(`${command} is a function in zsh's start-up files, which only zsh can run`);
  }
  const program = Bun.which(command, { PATH: shellEnv.env.PATH ?? '', cwd });
  if (!program) return viaShell(`${command} is not on the PATH the start-up files set`);
  const env = claudeEnv(id, cwd, shellEnv.env);
  const gpgTty = env.GPG_TTY !== undefined && !env.GPG_TTY.startsWith('/dev/');
  const kind = shellEnv.claudeIs;
  return {
    argv: directArgv(program, start, gpgTty),
    env,
    how: 'direct',
    why: null,
    note: kind
      ? `${command} is ${kind === 'alias' ? 'an alias' : 'a function'} in ${basename(shell)}'s ` +
        `start-up files; sessions run ${program} without it, as an exec from the shell would`
      : null,
  };
}

/** What a session through the Agent SDK runs: its claude and that one's whole environment. */
export type SdkPlan =
  | { ok: true; claude: string; env: Record<string, string>; note: string | null }
  | { ok: false; why: string };

/**
 * Plans the start of record `id` through the Agent SDK: the claude and the environment planLaunch
 * gives a terminal that runs claude straight. There is no shell to fall back on, so without the
 * login shell's environment it does not start: it would not be the owner's.
 */
export function planSdk(input: {
  id: string;
  cwd: string;
  shell: string;
  command: string;
  shellEnv: ShellEnv;
}): SdkPlan {
  const { id, cwd, shell, command, shellEnv } = input;
  const name = basename(shell);
  if (!shellEnv.ok) {
    return {
      ok: false,
      why:
        `The environment ${name} sets up could not be read (${shellEnv.reason}), and a session ` +
        'through the Agent SDK needs it: try again, or start one in a terminal.',
    };
  }
  const claude = Bun.which(command, { PATH: shellEnv.env.PATH ?? '', cwd });
  if (!claude) return { ok: false, why: `${command} is not on the PATH ${name} sets up.` };
  const env = claudeEnv(id, cwd, shellEnv.env);
  // $(tty) without a terminal says "not a tty", and here none follows.
  if (env.GPG_TTY !== undefined && !env.GPG_TTY.startsWith('/dev/')) delete env.GPG_TTY;
  const kind = shellEnv.claudeIs;
  return {
    ok: true,
    claude,
    env,
    note: kind
      ? `${command} is ${kind === 'alias' ? 'an alias' : 'a function'} in ${name}'s start-up ` +
        `files; sessions through the Agent SDK run ${claude} without it`
      : null,
  };
}

/** Variables of the daemon's environment a hosted terminal does not inherit. */
function inherited(key: string): boolean {
  if (key === TERMINAL_ENV || key.startsWith(`${TERMINAL_ENV}_`)) return false;
  // A Claude Code that started the daemon by hand: the terminal's claude is not its child.
  if (key === 'CLAUDECODE' || key === 'CLAUDE_PID' || key.startsWith('CLAUDE_CODE_')) return false;
  if (key === 'VITRINE_SESSION') return false;
  // Another terminal's or multiplexer's identity.
  if (
    /^(TERM_PROGRAM|TERM_SESSION_ID|ITERM_|GHOSTTY_|KITTY_|WEZTERM_|ALACRITTY_|WT_|HERDR_|TMUX|STY$|WINDOWID$|VTE_)/.test(
      key,
    )
  ) {
    return false;
  }
  return !['TERM', 'COLORTERM', 'COLUMNS', 'LINES', 'OLDPWD', 'PWD', 'SHLVL', '_'].includes(key);
}

/** Whether a locale variable already asks for UTF-8 (or anything at all). */
const hasLocale = (env: Record<string, string>) => Boolean(env.LC_ALL || env.LC_CTYPE || env.LANG);

/**
 * The environment the login shell starts from, in a terminal or to have its environment read:
 * `base` (the daemon's) without what belongs elsewhere, plus the terminal's own variables.
 * CLAUDE_CONFIG_DIR passes through only when it is not the default folder: set to ~/.claude
 * explicitly, Claude Code would look for its settings file there instead of in ~/.claude.json and
 * start as if logged out.
 */
export function shellStartEnv(
  cwd: string,
  base: Record<string, string | undefined> = process.env,
  agent: string | null = null,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && inherited(key)) env[key] = value;
  }
  if (env.CLAUDE_CONFIG_DIR && resolve(env.CLAUDE_CONFIG_DIR) === join(homedir(), '.claude')) {
    delete env.CLAUDE_CONFIG_DIR;
  }
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  env.PWD = cwd;
  if (!hasLocale(env)) env.LANG = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
  if (agent) env.SSH_AUTH_SOCK = agent;
  return env;
}

/** The environment of a hosted terminal for record `id` that starts the login shell on it. */
export function terminalEnv(
  id: string,
  cwd: string,
  base: Record<string, string | undefined> = process.env,
  agent: string | null = null,
): Record<string, string> {
  return { ...shellStartEnv(cwd, base, agent), [TERMINAL_ENV]: id };
}

/**
 * The environment of a hosted terminal for record `id` that runs claude straight: the one the
 * login shell's start-up files left (they started from shellStartEnv), as the shell would hand it
 * to claude, so what they set passes as it is (a CLAUDE_CODE_ variable, another agent, TERM);
 * without the shell's own bookkeeping, with $VITRINE_TERMINAL.
 */
export function claudeEnv(
  id: string,
  cwd: string,
  fromShell: Record<string, string>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(fromShell)) {
    if (!['SHLVL', '_', 'OLDPWD', TERMINAL_ENV].includes(key)) env[key] = value;
  }
  if (env.CLAUDE_CONFIG_DIR && resolve(env.CLAUDE_CONFIG_DIR) === join(homedir(), '.claude')) {
    delete env.CLAUDE_CONFIG_DIR;
  }
  env.PWD = cwd;
  env[TERMINAL_ENV] = id;
  return env;
}

function isSocket(path: string | null | undefined): path is string {
  if (!path) return false;
  try {
    return statSync(path).isSocket();
  } catch {
    return false;
  }
}

/** The agent socket macOS's launchd hands out, when there is one. */
async function launchdAgent(): Promise<string | null> {
  if (process.platform !== 'darwin') return null;
  const out = await runCommand(['launchctl', 'getenv', 'SSH_AUTH_SOCK'], {
    timeoutMs: 5000,
    stderr: 'ignore',
  });
  const path = out.out.trim();
  return out.code === 0 && path ? path : null;
}

/**
 * Points `link` at a working SSH agent socket and returns it; null when there is none. The
 * link keeps its target while that still works; otherwise the first working one of: the
 * daemon's own SSH_AUTH_SOCK, the caller's (a `vitrine session new` from a terminal), the one
 * launchd hands out.
 */
export async function stableAgent(
  link: string,
  ...candidates: (string | null | undefined)[]
): Promise<string | null> {
  let current: string | null = null;
  try {
    if (lstatSync(link).isSymbolicLink()) current = readlinkSync(link);
  } catch {
    current = null;
  }
  if (current && isSocket(current)) return link;
  const own = process.env.SSH_AUTH_SOCK;
  const target = [own === link ? null : own, ...candidates, await launchdAgent()].find(
    (path) => path !== link && isSocket(path),
  );
  if (!target) return null;
  try {
    mkdirSync(join(link, '..'), { recursive: true, mode: 0o700 });
    rmSync(link, { force: true });
    symlinkSync(target, link);
    return link;
  } catch {
    return target;
  }
}

/** Claude Code's folder, for the duplicate-session guard and the live status. */
export const liveDir = () => join(claudeDir(), 'sessions');
