// What a hosted terminal runs, and with which environment.
//
// The owner's login shell (from the password database, or $VITRINE_SESSION_SHELL) starts as a
// login and interactive shell, so it reads the same startup files as a terminal window and ends
// up with the same PATH, then replaces itself with claude: `$SHELL -l -i -c 'exec "$0" "$@"'
// claude --resume <id>`. Claude therefore has the terminal's own pid, and when it exits the
// terminal ends with it (the screen stays; waking resumes the session in the same terminal).
//
// The environment is the daemon's, without what belongs to another terminal or to a Claude Code
// that started the daemon, plus TERM, COLORTERM, a UTF-8 locale when none is set, $VITRINE_TERMINAL
// (which record this is, for the SessionStart hook) and a stable SSH_AUTH_SOCK: a link in the data
// folder that points at a working agent socket, so a session keeps working when the agent's own
// path changes (after a reboot, or a new login).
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

/** The claude command: $VITRINE_SESSION_CLAUDE, or `claude` as the login shell finds it. */
export const claudeCommand = () => process.env.VITRINE_SESSION_CLAUDE || 'claude';

export interface ClaudeStart {
  /** A Claude session id to resume. */
  resume?: string | null;
  /** The first prompt. */
  prompt?: string | null;
}

/** The argv of a hosted terminal. */
export function terminalArgv(start: ClaudeStart, shell = loginShell()): string[] {
  const args: string[] = [];
  if (start.resume) args.push('--resume', start.resume);
  if (start.prompt) args.push(start.prompt);
  return [shell, '-l', '-i', '-c', 'exec "$0" "$@"', claudeCommand(), ...args];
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
 * The environment of a hosted terminal for record `id`. CLAUDE_CONFIG_DIR passes through only
 * when it is not the default folder: set to ~/.claude explicitly, Claude Code would look for its
 * settings file there instead of in ~/.claude.json and start as if logged out.
 */
export function terminalEnv(
  id: string,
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
  env[TERMINAL_ENV] = id;
  if (agent) env.SSH_AUTH_SOCK = agent;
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
