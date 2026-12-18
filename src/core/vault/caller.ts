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

/** The nearest process at or above `pid` that Claude Code's live files name a session for. */
export async function sessionAbove(
  pid: number,
  parentOf: ParentOf = parentPid,
  live: Map<string, LiveRecord> = readLive(),
): Promise<ProcessSession | null> {
  const byPid = new Map<number, LiveRecord>();
  for (const rec of live.values()) byPid.set(rec.pid, rec);
  if (byPid.size === 0) return null;
  let at: number | null = pid;
  for (let depth = 0; at !== null && at > 1 && depth < MAX_DEPTH; depth++) {
    const rec = byPid.get(at);
    if (rec) return { sessionId: rec.sessionId, cwd: rec.cwd ?? null, pid: at };
    at = await parentOf(at);
  }
  return null;
}

/** The session behind a connection: its process, then the walk; null when either finds nothing. */
export const sessionByProcess: FindSession = async (peer) => {
  const pid = await peerPid(peer);
  return pid === null ? null : sessionAbove(pid);
};
