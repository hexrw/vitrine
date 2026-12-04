// Runs the vitrine command as a child process against a temporary store and a
// fake Claude Code folder, for the CLI and hook tests. Also a stand-in for the
// `claude` command, so no test ever calls a model.
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
export const BASE = 'http://vitrine.test';

export interface Run {
  code: number;
  out: string;
  err: string;
}

export interface Cli {
  home: string;
  claude: string;
  /** Runs `vitrine <args>` as session `sid` unless env says otherwise. */
  run(
    args: string[],
    opts?: { stdin?: string; env?: Record<string, string>; cwd?: string; shell?: boolean },
  ): Run;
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

export function makeCli(prefix: string, sid: string): Cli {
  const home = mkdtempSync(join(tmpdir(), prefix));
  const claude = join(home, 'claude');
  mkdirSync(claude, { recursive: true });
  return {
    home,
    claude,
    run(args, opts = {}) {
      const env: Record<string, string> = {};
      for (const [key, value] of Object.entries(process.env)) {
        if (
          value !== undefined &&
          !key.startsWith('VITRINE_') &&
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
          CLAUDE_CODE_SESSION_ID: sid,
          VITRINE_CLASSIFIER_MODEL: 'off',
          // No test reads the owner's gh or glab login.
          VITRINE_TOKEN_HELPERS: 'off',
        },
        opts.env,
      );
      for (const key of Object.keys(env)) if (env[key] === '') delete env[key];
      // shell: through a /bin/sh that stays the command's parent, as Claude Code runs hooks.
      const via = opts.shell ? ['/bin/sh', '-c', '"$0" "$@"; exit $?'] : [];
      const proc = Bun.spawnSync([...via, process.execPath, MAIN, ...args], {
        cwd: opts.cwd ?? home,
        env,
        stdin: opts.stdin === undefined ? 'ignore' : Buffer.from(opts.stdin),
      });
      return {
        code: proc.exitCode ?? -1,
        out: proc.stdout.toString(),
        err: proc.stderr.toString(),
      };
    },
  };
}
