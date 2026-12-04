// A sandbox for the session daemon's tests: a temporary home, store and Claude folder, a fake
// `claude` (a shell script that behaves like Claude Code where Vitrine looks: it writes its live
// session file, runs Vitrine's SessionStart hook and answers prompts), and the daemon itself as a
// child process. /bin/sh is the login shell, so nothing of the machine's own shell setup runs.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');

/**
 * The fake claude. Reads lines (the terminal is in cooked mode):
 *   /exit       exits 0            /clear   a new session id, reported by the hook
 *   busy N      busy for N s       ask      waits on the owner ("permission to run Bash")
 *   flood N     prints N bytes     other    busy 0.4 s, then "reply: <line>"
 * Its arguments go to claude.args (one per line) in its folder.
 */
const FAKE_CLAUDE = `#!/bin/sh
dir="$CLAUDE_CONFIG_DIR/sessions"
mkdir -p "$dir"
printf '%s\\n' "$@" > "$PWD/claude.args"
env > "$PWD/claude.env"
sid=""
source=startup
if [ "\${1:-}" = "--resume" ]; then sid="$2"; source=resume; shift 2; fi
[ -n "$sid" ] || sid="fake-$$-$(date +%s)"
status() {
  printf '{"pid":%s,"sessionId":"%s","cwd":"%s","status":"%s","waitingFor":%s,"updatedAt":%s000,"statusUpdatedAt":%s000}\\n' \\
    $$ "$sid" "$PWD" "$1" "\${2:-null}" "$(date +%s)" "$(date +%s)" > "$dir/$$.tmp" && mv "$dir/$$.tmp" "$dir/$$.json"
}
hook() {
  printf '{"session_id":"%s","source":"%s","cwd":"%s"}' "$sid" "$1" "$PWD" |
    "$FAKE_BUN" "$FAKE_MAIN" hook session-start >/dev/null 2>&1
}
trap 'rm -f "$dir/$$.json"' EXIT
hook "$source"
status idle
echo "fake claude $sid ready"
[ -n "\${1:-}" ] && echo "first prompt: $1"
while printf '> '; IFS= read -r line; do
  case "$line" in
    /exit) echo bye; exit 0 ;;
    /clear) sid="fake-clear-$$"; hook clear; status idle; echo cleared ;;
    busy*) status busy; sleep "\${line#busy }"; status idle; echo done ;;
    ask*) status waiting '"permission to run Bash"'; echo "question?" ;;
    flood*) status busy; head -c "\${line#flood }" /dev/zero | tr '\\0' x; echo; status idle ;;
    *) status busy; sleep 0.4; echo "reply: $line"; status idle ;;
  esac
done
`;

export interface Sandbox {
  root: string;
  home: string;
  data: string;
  claudeDir: string;
  /** A folder sessions run in. */
  work: string;
  fakeClaude: string;
  env: Record<string, string>;
  cleanup(): void;
}

export function sandbox(prefix = 'vitrine-sessions-'): Sandbox {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const home = join(root, 'home');
  const data = join(root, 'data');
  const claudeDir = join(root, 'claude');
  const work = join(root, 'work');
  for (const dir of [home, data, join(claudeDir, 'sessions'), join(claudeDir, 'projects'), work]) {
    mkdirSync(dir, { recursive: true });
  }
  const fakeClaude = join(root, 'fake-claude');
  writeFileSync(fakeClaude, FAKE_CLAUDE);
  chmodSync(fakeClaude, 0o755);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith('VITRINE_') || key.startsWith('CLAUDE') || key.startsWith('HERDR_'))
      continue;
    env[key] = value;
  }
  Object.assign(env, {
    HOME: home,
    VITRINE_HOME: data,
    CLAUDE_CONFIG_DIR: claudeDir,
    VITRINE_SESSION_SHELL: '/bin/sh',
    VITRINE_SESSION_CLAUDE: fakeClaude,
    VITRINE_NOTIFY_LOG: join(root, 'notify.log'),
    VITRINE_CLASSIFIER_MODEL: 'off',
    VITRINE_TOKEN_HELPERS: 'off',
    VITRINE_URL: 'http://vitrine.test',
    FAKE_BUN: process.execPath,
    FAKE_MAIN: MAIN,
  });
  return {
    root,
    home,
    data,
    claudeDir,
    work,
    fakeClaude,
    env,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export interface Run {
  code: number;
  out: string;
  err: string;
}

/** `vitrine <args>` in the sandbox. */
export function vitrine(
  box: Sandbox,
  args: string[],
  opts: { env?: Record<string, string>; stdin?: string; timeoutMs?: number } = {},
): Run {
  const proc = Bun.spawnSync([process.execPath, MAIN, ...args], {
    cwd: box.root,
    env: { ...box.env, ...opts.env },
    stdin: opts.stdin === undefined ? 'ignore' : Buffer.from(opts.stdin),
    timeout: opts.timeoutMs ?? 60_000,
  });
  return { code: proc.exitCode ?? -1, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

/** Waits until `fn` returns something truthy; throws after `timeoutMs`. */
export async function until<T>(
  fn: () => T | Promise<T>,
  what: string,
  timeoutMs = 10_000,
): Promise<NonNullable<T>> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(50);
  }
}

export interface Daemon {
  proc: Bun.Subprocess;
  log(): string;
  stop(): Promise<void>;
}

/** Starts `vitrine session daemon` in the sandbox and waits until it answers. */
export async function startDaemon(box: Sandbox, env: Record<string, string> = {}): Promise<Daemon> {
  const logFile = join(box.root, `daemon-${Date.now()}.log`);
  const proc = Bun.spawn([process.execPath, MAIN, 'session', 'daemon'], {
    cwd: box.root,
    env: { ...box.env, VITRINE_SESSIONS_SCAN_MS: '200', ...env },
    stdout: Bun.file(logFile),
    stderr: Bun.file(logFile),
  });
  const log = () => {
    try {
      return readFileSync(logFile, 'utf8');
    } catch {
      return '';
    }
  };
  await until(
    () =>
      vitrine(box, ['session', 'daemon', '--check'], { env }).code === 0 || proc.exitCode !== null,
    'the daemon to answer',
    15_000,
  );
  if (proc.exitCode !== null) throw new Error(`the daemon exited: ${log()}`);
  return {
    proc,
    log,
    async stop() {
      if (proc.exitCode === null) proc.kill('SIGTERM');
      await proc.exited;
    },
  };
}
