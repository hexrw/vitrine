// How a routine's command, and its check, are run (docs/scheduling.md, "Routines"): by /bin/sh with
// no profile and a clean environment, the server's logins, tokens and session marks left out.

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
