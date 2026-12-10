// The environment of a `claude` that Vitrine starts on its own, the task-type classifier
// (classify.ts) and the helper (agent/driver.ts): the parent's, without what marks a Claude Code
// session or a Vitrine terminal it may run in, plus the caller's own switches. CLAUDE_CONFIG_DIR
// goes when it names the default folder: set, even to ~/.claude, claude looks for another login
// (`claude auth status` says logged out where the same command without it finds the login), and
// the service units install.sh writes set it for the server. Another folder stays: it is another
// Claude Code set-up, with a login of its own.
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** What a Claude Code session or a Vitrine terminal sets for the programs it starts. */
const MARKERS = new Set([
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_PROJECT_DIR',
  'CLAUDE_PID',
  'VITRINE_SESSION',
  'VITRINE_TERMINAL',
]);

/** Whether a Claude folder is the default one, ~/.claude. */
export function isDefaultClaudeDir(dir: string, home: string = homedir()): boolean {
  return resolve(dir) === join(home, '.claude');
}

/** The environment for a `claude` started from one with `base`, with `switches` on top. */
export function claudeChildEnv(
  base: Record<string, string | undefined>,
  switches: Record<string, string>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !MARKERS.has(key)) env[key] = value;
  }
  if (env.CLAUDE_CONFIG_DIR && isDefaultClaudeDir(env.CLAUDE_CONFIG_DIR, base.HOME || homedir())) {
    delete env.CLAUDE_CONFIG_DIR;
  }
  return Object.assign(env, switches);
}
