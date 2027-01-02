// How a routine's command, and its check, are run (docs/scheduling.md, "Routines"): by /bin/sh with
// no profile and a clean environment, the server's logins, tokens and session marks left out. What a
// session asked for, its routine's check or a wake-up's (wake-look.ts), runs as that session's.
import type { Ran, RunOptions, runCommand } from './run.ts';

/** What a command run, and a check, gets of the server's environment: nothing that names a login or a session. */
export const KEPT_ENV = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TMPDIR',
  'TZ',
] as const;

/** The clean environment of a command run or a check: the kept names, and which routine and run it is. */
export function scriptEnv(
  base: Record<string, string | undefined>,
  routineId: string,
  runId: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of KEPT_ENV) {
    const value = base[key];
    if (value) env[key] = value;
  }
  env.PATH ??= '/usr/bin:/bin:/usr/sbin:/sbin';
  env.VITRINE_ROUTINE = routineId;
  env.VITRINE_ROUTINE_RUN = runId;
  return env;
}

/**
 * The command line as the child runs it: /bin/sh without -l or -i reads no profile (and ENV and
 * BASH_ENV are not in its environment), its standard error joined to its output.
 */
export const scriptArgv = (command: string): string[] => ['/bin/sh', '-c', `exec 2>&1\n${command}`];

/** The markers that make what runs a session's own: the command refuses it what only the owner does. */
export const sessionMarks = (self: {
  sessionId: string | null;
  terminal: string | null;
}): Record<string, string> => ({
  ...(self.sessionId ? { CLAUDE_CODE_SESSION_ID: self.sessionId } : {}),
  ...(self.terminal ? { VITRINE_TERMINAL: self.terminal } : {}),
});

/**
 * Runs a command a session asked for. `started` names its process to the server's guards as that
 * session's (startedFor in src/core/vault/caller.ts), until it and all it left in the background are
 * gone: what stays would be named no more.
 */
export async function runForSession(
  run: typeof runCommand,
  argv: string[],
  options: RunOptions,
  started: (pid: number) => () => void,
): Promise<Ran> {
  let over = () => {};
  const group: { pid: number | null } = { pid: null };
  try {
    return await run(argv, {
      ...options,
      onStart: (pid) => {
        group.pid = pid;
        over = started(pid);
      },
    });
  } finally {
    if (group.pid !== null) {
      try {
        process.kill(-group.pid, 'SIGKILL');
      } catch {
        // nothing left, as nearly always
      }
    }
    over();
  }
}
