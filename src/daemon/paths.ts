// Where the session daemon keeps its files: <data>/terminals/, mode 0700.
//
//   daemon.sock     the Unix socket (0600) the web server and the commands talk to (in a private
//                   folder of the temp directory instead when this path is too long for one)
//   daemon.pid      the running daemon's pid
//   token           the per-install secret the browser shows on the terminal WebSocket (0600)
//   agent.sock      a link to a working SSH agent socket: every terminal's SSH_AUTH_SOCK
//   screens/<id>    each session's last screen and scrollback, as escape sequences (0600)
//   lifecycle.json  what was running and how the daemon last stopped (src/daemon/restart.ts)
//   stop-intent     written just before a stop on purpose (install.sh, `session daemon --stop`)
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { homeDir } from '../core/paths.ts';

export const terminalsDir = () => join(homeDir(), 'terminals');

/** Longest Unix socket path that works everywhere (macOS allows 104 bytes, Linux 108). */
const SOCKET_PATH_MAX = 100;

/**
 * The daemon's socket: <data>/terminals/daemon.sock, or, when that path is too long for a Unix
 * socket, one named after the data folder in a private folder of the temp directory.
 */
export function socketPath(): string {
  if (process.env.VITRINE_SESSIONS_SOCKET) return process.env.VITRINE_SESSIONS_SOCKET;
  const path = join(terminalsDir(), 'daemon.sock');
  if (Buffer.byteLength(path) <= SOCKET_PATH_MAX) return path;
  const hash = createHash('sha256').update(homeDir()).digest('hex').slice(0, 16);
  return join(tmpdir(), `vitrine-${userInfo().uid}`, `${hash}.sock`);
}
export const pidPath = () => join(terminalsDir(), 'daemon.pid');
export const tokenPath = () => join(terminalsDir(), 'token');
export const agentLink = () => join(terminalsDir(), 'agent.sock');
export const screensDir = () => join(terminalsDir(), 'screens');
export const screenPath = (id: string) => join(screensDir(), `${id}.screen`);

/** Makes a private folder (0700), also tightening one that exists. */
export function privateDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  chmodSync(path, 0o700);
}

/** Writes a file only the owner can read, through a temp file and a rename. */
export function writePrivate(path: string, content: string): void {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, content, { mode: 0o600 });
  chmodSync(temp, 0o600);
  renameSync(temp, path);
}

/** The per-install terminal token; made on first use. */
export function terminalToken(): string {
  const path = tokenPath();
  try {
    const token = readFileSync(path, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(token)) return token;
  } catch {
    // none yet
  }
  privateDir(terminalsDir());
  const token = randomBytes(32).toString('hex');
  writePrivate(path, `${token}\n`);
  return token;
}

/** Compares a presented token with the real one in constant time. */
export function sameToken(given: string | null | undefined, real: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(real);
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
}
