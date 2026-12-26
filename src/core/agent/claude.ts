// Which `claude` the Agent SDK runs (src/core/agent/driver.ts): the machine's own, never the
// SDK's bundled copy, so the owner's login and updates apply. The web server's PATH comes from
// the service unit and may lack the folder claude is installed in, so the usual install places
// are tried after it. Its version is read once per binary and change, and a claude older than the
// SDK needs is refused with words the box shows.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { claudeBinary } from '../classify.ts';
import { runCommand } from '../run.ts';

/** The oldest Claude Code the helper runs: the SDK's options it passes need it. */
export const MIN_CLAUDE = '2.1.326';

/** What to do where Claude Code is not found. */
export const GET_CLAUDE = `Install ${MIN_CLAUDE} or newer (https://claude.com/claude-code), then run claude once to log in`;

const PLACES = () => [
  join(homedir(), '.local', 'bin', 'claude'),
  join(homedir(), '.claude', 'local', 'claude'),
  '/opt/homebrew/bin/claude',
  '/usr/local/bin/claude',
];

const usable = (path: string): boolean => {
  try {
    const st = statSync(path);
    return st.isFile() && (st.mode & 0o111) !== 0;
  } catch {
    return false;
  }
};

/** The claude command: $VITRINE_CLAUDE_BIN, claude on PATH, then its usual install places. */
export function findClaude(): string | null {
  if (process.env.VITRINE_CLAUDE_BIN) return claudeBinary();
  return claudeBinary() ?? PLACES().find(usable) ?? null;
}

/** Compares two dotted versions: negative when `a` is older. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const versions = new Map<string, { stamp: string; version: string | null }>();

/** `claude --version`'s number, read once per binary until it changes; null when it says none. */
export async function claudeVersion(path: string, timeoutMs = 15_000): Promise<string | null> {
  let stamp = '';
  try {
    const st = statSync(path);
    stamp = `${st.size}:${st.mtimeMs}`;
  } catch {
    return null;
  }
  const known = versions.get(path);
  if (known?.stamp === stamp) return known.version;
  let version: string | null = null;
  try {
    const ran = await runCommand([path, '--version'], { timeoutMs });
    version = /(\d+\.\d+\.\d+)/.exec(ran.out)?.[1] ?? null;
  } catch {
    version = null;
  }
  versions.set(path, { stamp, version });
  return version;
}

export type ClaudeCheck = { ok: true; path: string; version: string } | { ok: false; why: string };

/** The claude to run, or why there is none the helper can use, in words. */
export async function checkClaude(): Promise<ClaudeCheck> {
  const path = findClaude();
  if (!path) {
    return {
      ok: false,
      why: 'No claude command was found on this machine. Install Claude Code, or set VITRINE_CLAUDE_BIN.',
    };
  }
  const version = await claudeVersion(path);
  if (!version) return { ok: false, why: `${path} did not say its version.` };
  if (compareVersions(version, MIN_CLAUDE) < 0) {
    return {
      ok: false,
      why: `The helper needs Claude Code ${MIN_CLAUDE} or newer; this machine has ${version}. Update it with claude update.`,
    };
  }
  return { ok: true, path, version };
}

/** How long the doctor and the installer wait for `claude --version`. */
const REPORT_MS = 5_000;

/** Claude Code on this machine in one line; `ok` when Vitrine can use it as it is. */
export interface ClaudeReport {
  ok: boolean;
  text: string;
}

/** The line for what was found: `path` null when none was, `version` null when it did not answer. */
export function claudeReport(
  path: string | null,
  version: string | null,
  onPath: boolean,
): ClaudeReport {
  if (!path) {
    return {
      ok: false,
      text: `Claude Code was NOT found: Vitrine shows and runs its sessions. ${GET_CLAUDE}`,
    };
  }
  const where = onPath ? path : `${path}, which is NOT on PATH`;
  if (!version) return { ok: false, text: `Claude Code did not answer: ${where} --version` };
  if (compareVersions(version, MIN_CLAUDE) < 0) {
    return {
      ok: false,
      text: `Claude Code ${version} is too old (${where}): Vitrine needs ${MIN_CLAUDE} or newer. Update it with claude update`,
    };
  }
  return {
    ok: onPath,
    text: `Claude Code ${version} (${where}); ${MIN_CLAUDE} or newer is needed`,
  };
}

/** Looks for claude and asks its version, for `vitrine doctor` and install.sh's list. */
export async function checkInstalledClaude(timeoutMs = REPORT_MS): Promise<ClaudeReport> {
  const path = findClaude();
  const version = path ? await claudeVersion(path, timeoutMs) : null;
  return claudeReport(path, version, claudeBinary() !== null);
}

/** What claude says when it has no login it can use, or its API key is refused. */
export const NO_LOGIN =
  /failed to authenticate|not logged in|invalid api key|please run \/login|authentication_error|oauth (token|session)/i;

/**
 * What to do when the helper's claude could not log in, in words the box shows; null when what
 * it said is not about its login. `env` is the environment claude ran with (claude-env.ts): a
 * Claude folder still named there is not the default one and needs a login of its own.
 */
export function loginTrouble(
  said: string,
  env: Record<string, string>,
  secretsFile: string,
): string | null {
  if (!NO_LOGIN.test(said)) return null;
  const quoted = said.trim().replace(/\s+/g, ' ').slice(0, 200);
  if (env.ANTHROPIC_API_KEY) {
    return `claude refused the Anthropic API key it was given (ANTHROPIC_API_KEY, from the server's environment or ${secretsFile}); check that key. claude said: ${quoted}`;
  }
  const folder = env.CLAUDE_CONFIG_DIR;
  const login = folder ? `CLAUDE_CONFIG_DIR=${folder} claude auth login` : 'claude auth login';
  const where = folder ? ` for the Claude folder the server names, ${folder}` : '';
  return `The helper's claude has no login it can use${where}. Log in as the user the server runs as with "${login}", or put an Anthropic API key in ${secretsFile} as ANTHROPIC_API_KEY. claude said: ${quoted}`;
}
