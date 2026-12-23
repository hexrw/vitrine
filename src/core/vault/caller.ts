// Who is asking the vault from a command (docs/vault.md, "For sessions"). An environment variable
// naming the session can be copied, so the caller is found by its process: the process at the
// other end of the loopback connection (lsof, by the connection's port), then its parents up to a
// `claude` process whose live session file names the Claude session (the parent walk and the live
// files that src/core/hosted.ts and sessions.ts already read). The nearest such process wins, so a
// `claude -p` started inside a session counts as its own session. When the walk finds nothing (no
// lsof, a process outside any session), the route falls back to the session id the command sent
// and records which of the two it was.
import { type LiveRecord, type ParentOf, parentPid } from '../hosted.ts';
import { runCommand, systemCommand } from '../run.ts';
import { readLive } from '../sessions.ts';

/** The far end of a connection, as the server saw it. */
export interface PeerAddress {
  address: string;
  port: number;
}

/** The Claude session found above a process, with the folder it runs in. */
export interface ProcessSession {
  sessionId: string;
  cwd: string | null;
  /** The `claude` process whose live file named it. */
  pid: number;
}

/** How a route finds the session behind a connection; tests hand their own. */
export type FindSession = (peer: PeerAddress) => Promise<ProcessSession | null>;

const MAX_DEPTH = 16;
const LSOF_MS = 3000;
const PS_MS = 3000;
/** ps counts whole seconds, and a file's times are Claude Code's own. */
const START_SLACK_MS = 5000;

/**
 * The process whose socket's local port is the peer's port, from `lsof -F pn` output: a `p<pid>`
 * line, then one `n<local>-><remote>` line per socket. The server's own socket has the server's
 * port on the left, so only the client's end matches.
 */
export function pidFromLsof(text: string, port: number, self: number = process.pid): number | null {
  let pid: number | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) {
      const value = Number(line.slice(1));
      pid = Number.isInteger(value) && value > 1 ? value : null;
      continue;
    }
    if (!line.startsWith('n') || pid === null || pid === self) continue;
    const local = /:(\d+)->/.exec(line);
    if (local && Number(local[1]) === port) return pid;
  }
  return null;
}

/** The local process that opened a loopback connection, or null when lsof cannot tell. */
export async function peerPid(peer: PeerAddress): Promise<number | null> {
  if (!Number.isInteger(peer.port) || peer.port <= 0) return null;
  const ran = await runCommand(
    [systemCommand('lsof'), '-nP', `-iTCP:${peer.port}`, '-sTCP:ESTABLISHED', '-F', 'pn'],
    { timeoutMs: LSOF_MS, stderr: 'ignore' },
  );
  if (ran.failed || ran.timedOut) return null;
  return pidFromLsof(ran.out, peer.port);
}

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

/** The session behind a connection: its process, then the walk; null when either finds nothing. */
export const sessionByProcess: FindSession = async (peer) => {
  const pid = await peerPid(peer);
  return pid === null ? null : sessionAbove(pid);
};
