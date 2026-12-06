// The forges' own command line tools: they clone with the person's own protocol and login, and say
// which hosts they are logged in to. GitHub's is gh; GitLab's (glab, `glab repo clone`) would be a
// second CloneTool beside it. They run with argument lists, never through a shell, with nothing that
// can ask on a terminal (no prompts, no terminal of their own), in a process group of their own so a
// cancel stops git under them too. No token is ever read here: `gh auth status` runs without
// --show-token, and only the fields named below are read from what it prints.
import type { HostedForge, HostedRepositoryRef } from '../shared/types.ts';

/** A command started: its output, its exit, and a way to stop it and all it started. */
export interface Spawned {
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  exited: Promise<number>;
  /** The process id, which is also its process group's. */
  pid: number;
  kill(signal?: 'SIGTERM' | 'SIGKILL'): void;
}

export type CommandRunner = (
  argv: string[],
  options: { cwd: string; env: Record<string, string> },
) => Spawned;

/** Starts a command in a session of its own (no terminal to ask on); kill signals its whole group. */
export const spawnCommand: CommandRunner = (argv, { cwd, env }) => {
  const proc = Bun.spawn(argv, {
    cwd,
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    detached: true,
  });
  return {
    stdout: proc.stdout,
    stderr: proc.stderr,
    exited: proc.exited,
    pid: proc.pid,
    kill(signal = 'SIGTERM') {
      try {
        process.kill(-proc.pid, signal);
      } catch {
        try {
          proc.kill(signal);
        } catch {
          // gone already
        }
      }
    },
  };
};

/** git settings a person may rely on to reach a host; every other GIT_ variable is left out. */
const KEPT_GIT = new Set([
  'GIT_SSH',
  'GIT_SSH_COMMAND',
  'GIT_SSL_CAINFO',
  'GIT_SSL_CAPATH',
  'GIT_PROXY_COMMAND',
]);

/** The tools' environment: the server's, nothing that points git elsewhere, nothing that asks. */
export function toolEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith('GIT_') && !KEPT_GIT.has(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    GH_SPINNER_DISABLED: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    SSH_ASKPASS_REQUIRE: 'never',
    GCM_INTERACTIVE: 'never',
    NO_COLOR: '1',
    // git's progress and errors in the words the progress reader knows.
    LC_ALL: 'C',
  };
}

/** Reads a stream to its end, keeping at most `max` bytes. */
export async function readAll(
  stream: ReadableStream<Uint8Array>,
  max = 256 * 1024,
): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of stream) {
    if (text.length < max) text += decoder.decode(chunk, { stream: true });
  }
  return text.slice(0, max);
}

/** A host a forge's tool is logged in to, as the tool says. */
export interface ToolLogin {
  host: string;
  login: string | null;
  /** success, error (the login no longer works), timeout (the host did not answer). */
  state: string;
  error: string | null;
  scopes: string[] | null;
  protocol: string | null;
}

/** What Vitrine needs of a forge's command line tool. */
export interface CloneTool {
  forge: HostedForge;
  /** The command's name, found on the server's PATH. */
  command: string;
  /** Its name in words: "the GitHub CLI (gh)". */
  label: string;
  /** The scope listing private repositories needs; null when the forge has none. */
  privateScope: string | null;
  /** Logs in: `gh auth login`, for one host when given. */
  login(host?: string): string;
  /** Adds the scope private repositories need. */
  addScope(host: string): string;
  /** Installs it, on this kind of machine; null when there is no one command. */
  install(): string | null;
  /** The arguments that print which hosts it is logged in to. */
  statusArgs: string[];
  /** Reads what statusArgs printed; null when it is not what was expected. */
  readStatus(stdout: string): ToolLogin[] | null;
  /** The arguments that clone a repository into a folder: no submodules, git's progress shown. */
  cloneArgs(repository: HostedRepositoryRef, folder: string): string[];
}

const words = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** gh: `gh auth status --json hosts`, `gh repo clone [HOST/]OWNER/REPO <folder> -- <git flags>`. */
export const GH: CloneTool = {
  forge: 'github',
  command: 'gh',
  label: 'the GitHub CLI (gh)',
  privateScope: 'repo',
  login: (host) =>
    host && host !== 'github.com' ? `gh auth login --hostname ${host}` : 'gh auth login',
  addScope: (host) =>
    host === 'github.com'
      ? 'gh auth refresh --scopes repo'
      : `gh auth refresh --hostname ${host} --scopes repo`,
  install: () => (process.platform === 'darwin' ? 'brew install gh' : null),
  statusArgs: ['auth', 'status', '--json', 'hosts'],
  readStatus(stdout) {
    let data: unknown;
    try {
      data = JSON.parse(stdout);
    } catch {
      return null;
    }
    const hosts =
      data && typeof data === 'object' && 'hosts' in data
        ? (data as { hosts: unknown }).hosts
        : null;
    if (!hosts || typeof hosts !== 'object') return null;
    const logins: ToolLogin[] = [];
    for (const [host, entries] of Object.entries(hosts as Record<string, unknown>)) {
      if (!Array.isArray(entries)) continue;
      const all = entries.filter((e): e is Record<string, unknown> => !!e && typeof e === 'object');
      const entry = all.find((e) => e.active === true) ?? all[0];
      if (!entry || !/^[a-z0-9.-]+$/i.test(host)) continue;
      const scopes = words(entry.scopes);
      logins.push({
        host: host.toLowerCase(),
        login: words(entry.login),
        state: words(entry.state) ?? 'success',
        error: words(entry.error),
        scopes: scopes ? scopes.split(/\s*,\s*/).filter(Boolean) : null,
        protocol: words(entry.gitProtocol),
      });
    }
    return logins;
  },
  cloneArgs: (repository, folder) => [
    'repo',
    'clone',
    repository.host === 'github.com'
      ? `${repository.owner}/${repository.name}`
      : `${repository.host}/${repository.owner}/${repository.name}`,
    folder,
    '--',
    '--progress',
    '--no-recurse-submodules',
  ],
};

export const CLONE_TOOLS: Record<HostedForge, CloneTool> = { github: GH };

/**
 * Which hosts a tool is logged in to (each checked by the tool itself), at most `timeoutMs`; null
 * when it could not say (an old version, a failure).
 */
export async function toolLogins(
  tool: CloneTool,
  path: string,
  run: CommandRunner,
  timeoutMs = 10_000,
): Promise<ToolLogin[] | null> {
  const proc = run([path, ...tool.statusArgs], { cwd: '/', env: toolEnv() });
  const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
  try {
    const [out, , code] = await Promise.all([
      readAll(proc.stdout),
      readAll(proc.stderr, 4096),
      proc.exited,
    ]);
    if (code !== 0) return null;
    return tool.readStatus(out);
  } finally {
    clearTimeout(timer);
  }
}
