// Who is asking the vault from a command (docs/vault.md, "For sessions"). An environment variable
// naming the session can be copied, so the caller is found by its process: the process at the
// other end of the loopback connection (lsof, by the connection's port), then its parents up to a
// `claude` process whose live session file names the Claude session (the parent walk and the live
// files that src/core/hosted.ts and sessions.ts already read). The nearest such process wins, so a
// `claude -p` started inside a session counts as its own session. When the walk finds nothing (no
// lsof, a process outside any session), the route falls back to the session id the command sent
// and records which of the two it was.
import { readFile } from 'node:fs/promises';
import { type LiveRecord, type ParentOf, parentPid } from '../hosted.ts';
import { runCommand, systemCommand } from '../run.ts';
import { readLive } from '../sessions.ts';

/** The far end of a connection, as the server saw it. */
export interface PeerAddress {
  address: string;
  port: number;
  /** The server's own port on it; without it a connection that is over is not told apart. */
  serverPort?: number;
}

/** The Claude session found above a process, with the folder it runs in. */
export interface ProcessSession {
  sessionId: string;
  cwd: string | null;
  /** The `claude` process whose live file named it. */
  pid: number;
}

/**
 * How a route finds the session behind a connection; tests hand their own. `gone`: its caller was
 * no longer there to be looked at (as PeerAccount says it). null: no session, or it cannot be told.
 */
export type FindSession = (peer: PeerAddress) => Promise<ProcessSession | 'gone' | null>;

const MAX_DEPTH = 16;
const LSOF_MS = 3000;
const PS_MS = 3000;
/** ps counts whole seconds, and a file's times are Claude Code's own. */
const START_SLACK_MS = 5000;
/** No account's user id, where only whether the connection is over is asked. */
const NOBODY = -1;

/**
 * The process whose socket's local port is the peer's port, from `lsof -F pun` output: a `p<pid>`
 * line, then one `n<local>-><remote>` line per socket. The server's own socket has the server's
 * port on the left, so only the client's end matches. The end that names the server's port too
 * goes first: a program may hold the same port toward another address, and a caller can pick such
 * a port. `gone` when the connection is over: whoever else holds its port did not ask.
 */
export function pidFromLsof(
  text: string,
  { port, serverPort }: PeerAddress,
  self: number = process.pid,
): number | 'gone' | null {
  let pid: number | null = null;
  let byPort: number | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) {
      const value = Number(line.slice(1));
      pid = Number.isInteger(value) && value > 1 ? value : null;
      continue;
    }
    if (!line.startsWith('n') || pid === null || pid === self) continue;
    const ends = /:(\d+)->.*:(\d+)$/.exec(line);
    if (Number(ends?.[1]) !== port) continue;
    if (Number(ends?.[2]) === serverPort) return pid;
    byPort ??= pid;
  }
  if (serverPort !== undefined && accountFromLsof(text, port, serverPort, NOBODY) === 'gone')
    return 'gone';
  return byPort;
}

/** What lsof says of the connections with this port: their processes, users and ends. */
async function lsofPort(port: number): Promise<string | null> {
  if (!Number.isInteger(port) || port <= 0) return null;
  const ran = await runCommand(
    [systemCommand('lsof'), '-nP', `-iTCP:${port}`, '-sTCP:ESTABLISHED', '-F', 'pun'],
    { timeoutMs: LSOF_MS, stderr: 'ignore' },
  );
  return ran.failed || ran.timedOut ? null : ran.out;
}

/** The local process that opened a loopback connection, `gone`, or null when lsof cannot tell. */
export async function peerPid(peer: PeerAddress): Promise<number | 'gone' | null> {
  const listed = await lsofPort(peer.port);
  return listed === null ? null : pidFromLsof(listed, peer);
}

/** Whether lsof is on this machine: without it no request is traced to its process. */
export const lsofInstalled = (): boolean => Bun.which(systemCommand('lsof')) !== null;

/**
 * Whose process is at the far end of a loopback connection: this account's, another's, not known,
 * or nobody's any more: the machine's table was read and the connection is over.
 */
export type PeerAccount = 'this' | 'other' | 'unknown' | 'gone';

/** How the server finds that for a connection to its port; tests hand their own. */
export type FindAccount = (peer: PeerAddress, serverPort: number) => Promise<PeerAccount>;

/**
 * The account from `lsof -F pun` output, where a process's lines begin with `p<pid>` and
 * `u<user id>`. Without root, lsof lists this account's processes only, so another account's end
 * is the one missing. It counts as missing only while the server's own end is listed: that proves
 * lsof answered and the connection is still open. The far end is matched by both ports, since a
 * process may hold the same port toward another address.
 */
export function accountFromLsof(
  text: string,
  peerPort: number,
  serverPort: number,
  uid: number,
): PeerAccount {
  let user: number | null = null;
  let answered = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) user = null;
    else if (line.startsWith('u')) user = Number(line.slice(1));
    else if (line.startsWith('n')) {
      const ends = /:(\d+)->.*:(\d+)$/.exec(line);
      const local = Number(ends?.[1]);
      const remote = Number(ends?.[2]);
      if (local === peerPort && remote === serverPort) {
        if (user === null) return 'unknown';
        return user === uid ? 'this' : 'other';
      }
      if (local === serverPort && remote === peerPort) answered = true;
    }
  }
  return answered ? 'other' : 'gone';
}

/** An open connection's state in /proc/net/tcp; the user of a closing one is not kept. */
const ESTABLISHED = '01';

/**
 * The account from Linux's /proc/net/tcp and tcp6, which name the user of every socket of the
 * machine. lsof would not do there: it cannot read a process that changed its user as it started,
 * so the owner's own SSH forward (sshd) would pass for another account's. Root is not told apart
 * from this account: it can read all this account can, and it runs the relays that bring the
 * owner's own requests (WSL's from Windows).
 */
export function accountFromProc(
  text: string,
  peerPort: number,
  serverPort: number,
  uid: number,
): PeerAccount {
  const portOf = (address: string | undefined) => Number.parseInt(address?.split(':')[1] ?? '', 16);
  for (const line of text.split('\n')) {
    const [, local, remote, state, , , , user] = line.trim().split(/\s+/);
    if (portOf(local) !== peerPort || portOf(remote) !== serverPort) continue;
    const owner = Number(user);
    if (owner === uid) return 'this';
    if (state !== ESTABLISHED) return 'gone';
    return Number.isInteger(owner) && owner !== 0 ? 'other' : 'unknown';
  }
  return 'gone';
}

/** Whether the account that runs this server opened a connection to it. */
export const accountBehind: FindAccount = async (peer, serverPort) => {
  const uid = process.geteuid?.();
  if (uid === undefined) return 'unknown';
  if (process.platform === 'linux') {
    const read = (path: string) => readFile(path, 'utf8').catch(() => '');
    const tables = (await Promise.all([read('/proc/net/tcp'), read('/proc/net/tcp6')])).join('\n');
    return tables.trim() ? accountFromProc(tables, peer.port, serverPort, uid) : 'unknown';
  }
  const listed = await lsofPort(peer.port);
  return listed === null ? 'unknown' : accountFromLsof(listed, peer.port, serverPort, uid);
};

/** How long a process has run (ms), from ps's `[[days-]hours:]minutes:seconds`; null when unknown. */
export function elapsedMs(text: string): number | null {
  const at = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(text.trim());
  if (!at) return null;
  const [days, hours, minutes, seconds] = at.slice(1).map((part) => Number(part ?? 0));
  return (((days ?? 0) * 24 + (hours ?? 0)) * 60 + (minutes ?? 0)) * 60_000 + (seconds ?? 0) * 1000;
}

async function ranFor(pid: number): Promise<number | null> {
  const ran = await runCommand(['ps', '-o', 'etime=', '-p', String(pid)], {
    timeoutMs: PS_MS,
    stderr: 'ignore',
  });
  return ran.code === 0 ? elapsedMs(ran.out) : null;
}

/**
 * Whether the process a live file names is another one by now: Claude Code ended without removing
 * the file (a crash, a restart of the Mac), and its number went to a process that started after
 * the file was last written. False when it cannot be told.
 */
export async function isAnother(
  rec: Pick<LiveRecord, 'pid' | 'startedAt' | 'updatedAt'>,
  runs: (pid: number) => Promise<number | null> = ranFor,
  now = Date.now(),
): Promise<boolean> {
  const written = Math.max(rec.startedAt ?? 0, rec.updatedAt ?? 0);
  if (written === 0) return false;
  const ran = await runs(rec.pid);
  return ran !== null && now - ran > written + START_SLACK_MS;
}

/** The nearest process at or above `pid` that Claude Code's live files name a session for. */
export async function sessionAbove(
  pid: number,
  parentOf: ParentOf = parentPid,
  live: Map<string, LiveRecord> = readLive(),
  another: (rec: LiveRecord) => Promise<boolean> = isAnother,
): Promise<ProcessSession | null> {
  const byPid = new Map<number, LiveRecord>();
  for (const rec of live.values()) byPid.set(rec.pid, rec);
  if (byPid.size === 0) return null;
  let at: number | null = pid;
  for (let depth = 0; at !== null && at > 1 && depth < MAX_DEPTH; depth++) {
    const rec = byPid.get(at);
    if (rec && !(await another(rec)))
      return { sessionId: rec.sessionId, cwd: rec.cwd ?? null, pid: at };
    at = await parentOf(at);
  }
  return null;
}

/** Whether a process is over; false when that cannot be told. */
function hasEnded(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** The session above a caller; `gone` when the caller ended first, so its parents cannot be read. */
export async function sessionOfCaller(
  pid: number,
  above: (pid: number) => Promise<ProcessSession | null> = sessionAbove,
  ended: (pid: number) => boolean = hasEnded,
): Promise<ProcessSession | 'gone' | null> {
  return (await above(pid)) ?? (ended(pid) ? 'gone' : null);
}

/** The session behind a connection: its process, then the walk; null when either finds nothing. */
export const sessionByProcess: FindSession = async (peer) => {
  const pid = await peerPid(peer);
  return typeof pid === 'number' ? sessionOfCaller(pid) : pid;
};
