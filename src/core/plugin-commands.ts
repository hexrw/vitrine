// Installing, updating and removing a plugin, and refreshing a marketplace, through Claude Code's
// own command, never by writing its records (code.claude.com/docs/en/plugins/cli-reference):
//
//   claude plugin install <plugin>@<marketplace> --scope user|project|local --json
//   claude plugin update <plugin>@<marketplace> --scope <the install's scope> --json
//   claude plugin uninstall <plugin>@<marketplace> --scope <the install's scope> --json
//   claude plugin marketplace update <marketplace> --json
//
// A project or local scope is the project of the folder the command runs in, so those run in the
// project's checkout (an install's recorded projectPath). `--json` prints one result object on the
// last line of standard output ({ command, outcome: ok|failed, message, failureCode?, ... }).
// `-y` and `--accept-command` are never passed: a marketplace that wants a command run to fetch a
// plugin is refused without a terminal, and the page says to install that one from a terminal.
//
// The arguments go to runCommand as an array, never through a shell; every name in them has
// passed validName and was looked up in the server's own listing. One command runs at a time.
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import type { PluginActionResponse } from '../shared/types.ts';
import { commandLine, runCommand } from './run.ts';
import type { SkillPlaces } from './skills.ts';

/** An install or update may clone a repository (Claude Code gives a clone 120 s). */
const LONG_MS = 180_000;
const SHORT_MS = 60_000;
const MAX_OUTPUT = 64 * 1024;

/** The owner's home folder: $HOME, as the shell and Claude Code take it. */
const home = () => process.env.HOME || homedir();

export class PluginCommandError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 503,
  ) {
    super(message);
  }
}

/**
 * The claude program the commands run: $VITRINE_SESSION_CLAUDE (the one hosted sessions start),
 * else `claude` on this server's PATH; null when there is none.
 */
export function claudeProgram(): string | null {
  const wanted = process.env.VITRINE_SESSION_CLAUDE || 'claude';
  if (isAbsolute(wanted)) {
    try {
      return statSync(wanted).isFile() ? wanted : null;
    } catch {
      return null;
    }
  }
  return Bun.which(wanted) ?? null;
}

/**
 * The command's environment: this server's, with CLAUDE_CONFIG_DIR naming the Claude folder the
 * page reads, except when that is the default one: set to ~/.claude explicitly, Claude Code would
 * look for its own config file there instead of ~/.claude.json (as src/daemon/launch.ts does).
 */
export function commandEnv(places: Pick<SkillPlaces, 'claude'>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'CLAUDECODE') env[key] = value;
  }
  if (resolve(places.claude) === join(home(), '.claude')) delete env.CLAUDE_CONFIG_DIR;
  else env.CLAUDE_CONFIG_DIR = places.claude;
  env.NO_COLOR = '1';
  return env;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** The escape sequences of colours and cursor moves, should any get through NO_COLOR. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g');

/** The result object `--json` prints: the last line of standard output that is one. */
export function resultLine(out: string): Obj | null {
  const lines = out.replace(ANSI, '').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim() ?? '';
    if (!line.startsWith('{')) continue;
    try {
      return obj(JSON.parse(line));
    } catch {
      return null;
    }
  }
  return null;
}

let running = false;

export interface PluginCommand {
  action: PluginActionResponse['action'];
  /** After `claude`: `plugin install <id> --scope user --json` and the like. */
  args: string[];
  /** Where it runs: the project's checkout for a project or local scope. */
  cwd: string | null;
}

/** Runs one plugin command and says what it did; refuses while another one runs. */
export async function runPluginCommand(
  places: Pick<SkillPlaces, 'claude'>,
  { action, args, cwd }: PluginCommand,
  program: string | null = claudeProgram(),
): Promise<PluginActionResponse> {
  if (!program) {
    throw new PluginCommandError(
      'no claude command found on this server’s PATH (or in VITRINE_SESSION_CLAUDE)',
      503,
    );
  }
  const folder = cwd ?? home();
  if (!existsSync(folder)) throw new PluginCommandError(`the folder ${folder} is not there`, 409);
  if (running) throw new PluginCommandError('another plugin command is running', 409);
  running = true;
  try {
    const ran = await runCommand([program, ...args], {
      timeoutMs: action === 'uninstall' ? SHORT_MS : LONG_MS,
      cwd: folder,
      env: commandEnv(places),
      maxBytes: MAX_OUTPUT,
    });
    const result = resultLine(ran.out);
    const output = [ran.out.replace(ANSI, '').trim(), ran.err.replace(ANSI, '').trim()]
      .filter(Boolean)
      .join('\n')
      .slice(0, MAX_OUTPUT);
    const outcome = str(result?.outcome);
    const ok = ran.code === 0 && ran.failed === null && outcome !== 'failed';
    const lastLine = output.split('\n').filter(Boolean).pop() ?? null;
    const message =
      str(result?.message) ??
      (ran.failed
        ? `could not start ${program}: ${ran.failed}`
        : ran.timedOut
          ? 'stopped: it took too long'
          : (lastLine ?? (ok ? 'done' : `exited with ${ran.code ?? ran.signal ?? 'an error'}`)));
    const shown = obj(result?.shownCommand);
    return {
      ok,
      action,
      message,
      command: commandLine(['claude', ...args]),
      output,
      failureCode: str(result?.failureCode),
      shownCommand: shown
        ? (str(shown.command) ?? str(shown.display) ?? JSON.stringify(shown))
        : null,
      from: str(result?.oldVersion),
      to: str(result?.newVersion),
    };
  } finally {
    running = false;
  }
}
