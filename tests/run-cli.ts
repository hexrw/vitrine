// Runs the vitrine command as a child process against a temporary store and a
// fake Claude Code folder, for the CLI and hook tests. Also a stand-in for the
// `claude` command, so no test ever calls a model.
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { commandLine, type Ran, type RunOptions, runCommand } from '../src/core/run.ts';

export const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
export const BASE = 'http://vitrine.test';

export interface Run {
  code: number;
  out: string;
  err: string;
}

/** How long a test's command may take before it is stopped and the test fails, naming it. */
export const CHILD_DEADLINE_MS = 20_000;

/**
 * The limit of a case that runs the command `runs` times: a run opens the store and exits, 0.4 s on
 * a CI runner (2 cores) as it is, up to 1.7 s while the runner is busy, so 3 s each with room.
 * Bun's own 5 s would be one second a run for five.
 */
export const forRuns = (runs: number) => runs * 3000;

/**
 * Runs a command as a child the test awaits, never with Bun.spawnSync: Bun 1.3's spawnSync can
 * miss a child's exit (oven-sh/bun#34069) and then blocks the whole test run, where no timeout
 * fires. The child is stopped (with all it started) after `deadlineMs`, and the call throws
 * naming the command; one that cannot start throws too.
 */
export async function child(
  cmd: string[],
  {
    deadlineMs = CHILD_DEADLINE_MS,
    ...opts
  }: Omit<RunOptions, 'timeoutMs'> & { deadlineMs?: number } = {},
): Promise<Ran> {
  const ran = await runCommand(cmd, { ...opts, timeoutMs: deadlineMs });
  if (ran.failed) throw new Error(`${commandLine(cmd)} could not start: ${ran.failed}`);
  if (ran.timedOut) throw new Error(`${commandLine(cmd)} had not exited after ${deadlineMs} ms`);
  return ran;
}

export interface CliOptions {
  stdin?: string;
  env?: Record<string, string>;
  cwd?: string;
  /**
   * Through a /bin/sh that stays the command's parent, as Claude Code runs hooks; or the line that
   * shell runs, where `"$0" "$@"` is the command.
   */
  shell?: boolean | string;
  /** How long it may take (CHILD_DEADLINE_MS by default). */
  deadlineMs?: number;
}

export interface Cli {
  home: string;
  claude: string;
  /**
   * Runs `vitrine <args>` as session `sid`, or as the one `--session` names (sessionNamed), unless
   * env says otherwise, as an awaited child (see child). Throws when the command has not exited
   * within the deadline, naming it.
   */
  run(args: string[], opts?: CliOptions): Promise<Run>;
}

/**
 * A fake `claude` in `dir`: it saves its arguments (claude.args, one per
 * line), environment (claude.env) and standard input (claude.stdin), prints
 * `answer` the way `claude -p --output-format json` does, and exits with `code`.
 */
export function stubClaude(dir: string, answer: string, code = 0): string {
  mkdirSync(dir, { recursive: true });
  const result = {
    type: 'result',
    subtype: code === 0 ? 'success' : 'error',
    is_error: code !== 0,
    result: answer,
    total_cost_usd: 0.00042,
    usage: { input_tokens: 310, cache_read_input_tokens: 0, output_tokens: 2 },
  };
  writeFileSync(join(dir, 'claude.out'), JSON.stringify(result));
  const path = join(dir, 'claude');
  writeFileSync(
    path,
    [
      '#!/bin/sh',
      'dir=$(dirname "$0")',
      'printf "%s\\n" "$@" > "$dir/claude.args"',
      'env > "$dir/claude.env"',
      'cat > "$dir/claude.stdin"',
      'cat "$dir/claude.out"',
      `exit ${code}`,
      '',
    ].join('\n'),
  );
  chmodSync(path, 0o755);
  return path;
}

/**
 * The session a command line is run as: the one its `--session` names, since inside a session a
 * command that writes is about that session alone (namedSession in src/cli/common.ts); else `sid`.
 */
export function sessionNamed(args: readonly string[], sid: string): string {
  const at = args.indexOf('--session');
  return (at < 0 ? undefined : args[at + 1]) ?? sid;
}

export function makeCli(prefix: string, sid: string): Cli {
  const home = mkdtempSync(join(tmpdir(), prefix));
  const claude = join(home, 'claude');
  mkdirSync(claude, { recursive: true });
  const command = (args: string[], opts: CliOptions) => {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (
        value !== undefined &&
        // The word the tests expect stays as the run has it (docs/testing.md).
        (!key.startsWith('VITRINE_') || key === 'VITRINE_COMPUTER_WORD') &&
        !key.startsWith('CLAUDE') &&
        key !== 'CLAUDECODE'
      ) {
        env[key] = value;
      }
    }
    Object.assign(
      env,
      {
        VITRINE_HOME: home,
        CLAUDE_CONFIG_DIR: claude,
        VITRINE_URL: BASE,
        CLAUDE_CODE_SESSION_ID: sessionNamed(args, sid),
        VITRINE_CLASSIFIER_MODEL: 'off',
        // No test reads the owner's gh or glab login.
        VITRINE_TOKEN_HELPERS: 'off',
        // The heavy slot's automatic count reads this machine, not the one running the tests:
        // 16 GB, 4 performance and 6 efficiency cores, which gives one slot.
        VITRINE_SLOT_MACHINE: '16,4,6',
        // Nor the files of an account switcher in use on it.
        VITRINE_SWITCHER_HOME: join(home, 'no-switcher'),
        // Nor shows a system notification on its screen (`vitrine serve`).
        VITRINE_NOTIFY_LOG: devNull,
        // Nor the last input at the computer running them (vitrine presence, the doctor).
        VITRINE_IOREG_BIN: join(home, 'no-ioreg'),
        // No test runs the machine's claude (vitrine hooks install registers ask_owner with it).
        VITRINE_CLAUDE_BIN: join(home, 'no-claude'),
      },
      opts.env,
    );
    for (const key of Object.keys(env)) if (env[key] === '') delete env[key];
    const line = typeof opts.shell === 'string' ? opts.shell : '"$0" "$@"; exit $?';
    const via = opts.shell ? ['/bin/sh', '-c', line] : [];
    return {
      cmd: [...via, process.execPath, MAIN, ...args],
      cwd: opts.cwd ?? home,
      env,
      stdin: opts.stdin === undefined ? ('ignore' as const) : Buffer.from(opts.stdin),
    };
  };
  return {
    home,
    claude,
    async run(args, opts = {}) {
      const { cmd, ...options } = command(args, opts);
      const proc = await child(cmd, { ...options, deadlineMs: opts.deadlineMs });
      return { code: proc.code ?? -1, out: proc.out, err: proc.err };
    },
  };
}
