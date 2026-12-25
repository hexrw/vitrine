// Who is asking the vault from a command (docs/vault.md, "For sessions"). An environment variable
// naming the session can be copied, so the caller is found by its process: the process at the
// other end of the loopback connection (lsof, by the connection's port), then its parents up to a
// `claude` process whose live session file names the Claude session (the parent walk and the live
// files that src/core/hosted.ts and sessions.ts already read). The nearest such process wins, so a
// `claude -p` started inside a session counts as its own session. When the walk finds nothing (no
// lsof, a process outside any session), the route falls back to the session id the command sent
// and records which of the two it was.
//
// The server's guards ask of the same connection which account's process is there and which
// session's (src/server/account.ts and owner-only.ts): one trace answers both (peerTracer, below).
import { readFile } from 'node:fs/promises';
import { type LiveRecord, type ParentOf, parentPid } from '../hosted.ts';
import { runCommand, systemCommand } from '../run.ts';
import { isServersFolder, liveProcesses, pidAlive } from '../sessions.ts';

/**
 * The far end of a connection, as the server saw it. A request has one such object for as long as
 * it lasts (peerAddress, src/server/gate.ts), by which its trace is found again (PeerTracer).
 */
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

/** The longest a trace takes, lsof's run and the walk up the parents together. */
export const TRACE_MS = 1500;
/** After a trace that took longer, how long none is started for a common read (ofRead): a broken lsof is not waited for at each. */
export const TRACE_REST_MS = 30_000;
/** A limit's timer that fires this much late was held up by the server's own work, not by lsof. */
const HELD_MS = 250;

const MAX_DEPTH = 16;
/** lsof's own deadline; a trace stops it before. */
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
async function lsofPort(port: number, signal?: AbortSignal): Promise<string | null> {
  if (!Number.isInteger(port) || port <= 0) return null;
  const ran = await runCommand(
    [systemCommand('lsof'), '-nP', `-iTCP:${port}`, '-sTCP:ESTABLISHED', '-F', 'pun'],
    { timeoutMs: LSOF_MS, stderr: 'ignore', signal },
  );
  // One that was stopped by a signal listed what it had until then, which reads as no connection.
  return ran.failed || ran.timedOut || ran.aborted || ran.signal !== null ? null : ran.out;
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

/** Linux's tables of every TCP socket of the machine; empty when they cannot be read. */
async function procTables(): Promise<string> {
  const read = (path: string) => readFile(path, 'utf8').catch(() => '');
  return (await Promise.all([read('/proc/net/tcp'), read('/proc/net/tcp6')])).join('\n');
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

/**
 * The nearest process at or above `pid` that Claude Code's live files name a session for. A
 * `claude` the server runs itself (the helper, the master, the improvements' reviewer) is no
 * session: one in their folder, started by the process that asks (`self`). In that folder but
 * started by another it is a session's like any other, and so is one in a folder only named so.
 */
export async function sessionAbove(
  pid: number,
  parentOf: ParentOf = parentPid,
  live: Iterable<LiveRecord> = liveProcesses(),
  another: (rec: LiveRecord) => Promise<boolean> = isAnother,
  self: number = process.pid,
): Promise<ProcessSession | null> {
  const byPid = new Map<number, LiveRecord>();
  for (const rec of live) byPid.set(rec.pid, rec);
  if (byPid.size === 0) return null;
  let at: number | null = pid;
  for (let depth = 0; at !== null && at > 1 && depth < MAX_DEPTH; depth++) {
    const rec = byPid.get(at);
    const parent = rec && isServersFolder(rec.cwd ?? null) ? await parentOf(at) : undefined;
    const servers = parent !== undefined && parent === self;
    if (rec && !servers && !(await another(rec)))
      return { sessionId: rec.sessionId, cwd: rec.cwd ?? null, pid: at };
    at = parent === undefined ? await parentOf(at) : parent;
  }
  return null;
}

/**
 * Whether a hook names another session than the one it runs in: the nearest live `claude` at or
 * above it runs `found`, not `sid`. The hook's own input is all it has to go by, and a session can
 * run the command with any input; no variable is believed either, which it can set as well. False
 * when no `claude` is found. Just after `/clear` or a resume the live file may still name the session
 * before, so a true answer only puts off what can wait for the next prompt.
 */
export async function hookOfAnother(
  sid: string,
  above: () => Promise<ProcessSession | null> = () => sessionAbove(process.ppid),
): Promise<boolean> {
  const found = await above();
  return found !== null && found.sessionId !== sid;
}

/** The session above a caller; `gone` when the caller ended first, so its parents cannot be read. */
export async function sessionOfCaller(
  pid: number,
  above: (pid: number) => Promise<ProcessSession | null> = sessionAbove,
  alive: (pid: number) => boolean = pidAlive,
): Promise<ProcessSession | 'gone' | null> {
  return (await above(pid)) ?? (alive(pid) ? null : 'gone');
}

/**
 * The same, starting no further command once `signal` stops it. Throws when a parent could not be
 * read, so that the walk ended below the top: that is no "no session".
 */
export async function walkUp(
  pid: number,
  signal: AbortSignal,
  parentOf: ParentOf = parentPid,
  above: (pid: number, parentOf: ParentOf) => Promise<ProcessSession | null> = sessionAbove,
): Promise<ProcessSession | 'gone' | null> {
  let broken = false;
  const found = await sessionOfCaller(pid, (from) =>
    above(from, async (child) => {
      const parent = signal.aborted ? null : await parentOf(child);
      broken ||= parent === null;
      return parent;
    }),
  );
  if (found === null && broken) throw new Error('a parent process could not be read');
  return found;
}

/**
 * One look at a connection, for every guard that asks about it. lsof runs when the first of them
 * needs it and once in all; the walk up the parents only when a session is asked for.
 */
export interface PeerTrace {
  account(): Promise<PeerAccount>;
  /** The session above the connection's process; null when there is none or it cannot be told. */
  session(): Promise<ProcessSession | 'gone' | null>;
  /** Whether what it said so far was cut short by the limit or the rest: no answer to keep. */
  cutShort(): boolean;
  /**
   * Whether lsof or the walk failed though the tools are here: no answer either, and one a session
   * can bring about. A machine without lsof is no such case: there nothing is ever told.
   */
  failed(): boolean;
}

/** The far ends of requests that only read what is not the owner's alone. */
const reads = new WeakSet<PeerAddress>();

/**
 * Says that a request only reads, and nothing kept for the owner (peerAddress, src/server/gate.ts):
 * its trace may rest after one that ran over. Any other is always traced, so that no change and
 * none of the owner's own reads passes by it.
 */
export function ofRead(peer: PeerAddress): PeerAddress {
  reads.add(peer);
  return peer;
}

export interface PeerTracer {
  /**
   * The trace of a connection. The same PeerAddress, which is one request's, has the same trace;
   * another request over the port has its own, since the port may be another caller's by then.
   */
  of(peer: PeerAddress): PeerTrace;
  /** When a trace last ran over its limit (ms since 1970); null when none has. */
  overAt(): number | null;
}

/** What a tracer runs; tests hand their own. */
export interface TraceParts {
  /** What lsof lists of a port, null when it cannot tell; `signal` stops it at the limit. */
  list?: (port: number, signal: AbortSignal) => Promise<string | null>;
  /** The session above a process; `signal` stops it at the limit. */
  above?: (pid: number, signal: AbortSignal) => Promise<ProcessSession | 'gone' | null>;
  /** The machine's own table of sockets and their users, which lsof stands in for where null. */
  tables?: (() => Promise<string>) | null;
  /** Whether the machine has lsof. */
  installed?: () => boolean;
  now?: () => number;
  limitMs?: number;
}

/** Runs of one kind, one at a time for each key: who asks while one runs is given its answer. */
function oneAtATime<T>(): (key: number, run: () => Promise<T>) => Promise<T> {
  const running = new Map<number, Promise<T>>();
  return (key, run) => {
    const going = running.get(key);
    if (going) return going;
    const started = run().finally(() => running.delete(key));
    running.set(key, started);
    return started;
  };
}

/** What a step of a trace found; nothing when the trace's time was up (`over`) or it `failed`. */
interface Timed<T> {
  found: T | null;
  over: boolean;
  failed: boolean;
}

/** What lsof said of a port, and what is left of the trace's time for the walk. */
interface Listed extends Timed<string> {
  leftMs: number;
}

const AT_REST: Listed = { found: null, over: true, failed: false, leftMs: 0 };

/**
 * Traces connections, each within one limit. What is not found by then cannot be told, and for
 * TRACE_REST_MS after a trace that ran over neither can who asks for a common read (ofRead),
 * without lsof started.
 */
export function peerTracer({
  list = lsofPort,
  above = walkUp,
  tables = process.platform === 'linux' ? procTables : null,
  installed = lsofInstalled,
  now = Date.now,
  limitMs = TRACE_MS,
}: TraceParts = {}): PeerTracer {
  const traces = new WeakMap<PeerAddress, PeerTrace>();
  const walks = oneAtATime<Timed<ProcessSession | 'gone' | null>>();
  let overAt: number | null = null;

  /** What `work` finds, or null when it fails or takes longer than `ms`: then it is stopped. */
  const within = async <T>(
    ms: number,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<Timed<T>> => {
    const stop = new AbortController();
    const due = performance.now() + ms;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<Timed<T>>((resolve) => {
      timer = setTimeout(() => {
        // Held up here, lsof may have answered in time: this one is not told, the next one may be.
        if (performance.now() - due < HELD_MS) overAt = now();
        resolve({ found: null, over: true, failed: false });
        stop.abort();
      }, ms);
    });
    const answer = async (): Promise<Timed<T>> => ({
      found: await work(stop.signal),
      over: false,
      failed: false,
    });
    try {
      return await Promise.race([answer(), late]);
    } catch {
      return { found: null, over: false, failed: true };
    } finally {
      clearTimeout(timer);
    }
  };

  const listed = async (port: number): Promise<Listed> => {
    const from = performance.now();
    const listing = await within(limitMs, (signal) => list(port, signal));
    return { ...listing, leftMs: Math.max(0, limitMs - (performance.now() - from)) };
  };

  const resting = () => overAt !== null && now() - overAt < TRACE_REST_MS;

  const start = (peer: PeerAddress): PeerTrace => {
    const { port, serverPort } = peer;
    const mayRest = reads.has(peer);
    let listing: Promise<Listed> | undefined;
    let session: Promise<ProcessSession | 'gone' | null> | undefined;
    let cut = false;
    let broke = false;
    const ask = async (): Promise<Listed> => {
      // Never another request's run, though it is of the same port: a connection carries one
      // request at a time, so that one's is over and the port may be another caller's by now.
      listing ??= mayRest && resting() ? Promise.resolve(AT_REST) : listed(port);
      const answer = await listing;
      cut ||= answer.over;
      broke ||= !answer.over && answer.found === null && installed();
      return answer;
    };
    const find = async (): Promise<ProcessSession | 'gone' | null> => {
      const { found: text, leftMs } = await ask();
      if (text === null) return null;
      const pid = pidFromLsof(text, peer);
      if (typeof pid !== 'number') return pid;
      const walk = await walks(pid, () => within(leftMs, (signal) => above(pid, signal)));
      cut ||= walk.over;
      broke ||= walk.failed;
      return walk.found;
    };
    return {
      account: async () => {
        const uid = process.geteuid?.();
        if (uid === undefined || serverPort === undefined) return 'unknown';
        if (tables) {
          const text = await tables();
          return text.trim() ? accountFromProc(text, port, serverPort, uid) : 'unknown';
        }
        const { found: text } = await ask();
        return text === null ? 'unknown' : accountFromLsof(text, port, serverPort, uid);
      },
      session: () => {
        session ??= find();
        return session;
      },
      cutShort: () => cut,
      failed: () => broke,
    };
  };

  return {
    of: (peer) => {
      const known = traces.get(peer);
      if (known) return known;
      const trace = start(peer);
      traces.set(peer, trace);
      return trace;
    },
    overAt: () => overAt,
  };
}

/** The server's own, which both guards ask. */
const tracer = peerTracer();

/** Whether the account that runs this server opened a connection to it. */
export const accountBehind: FindAccount = (peer, serverPort) =>
  tracer.of(peer.serverPort === serverPort ? peer : { ...peer, serverPort }).account();

/** The session behind a connection: its process, then the walk; null when either finds nothing. */
export const sessionByProcess: FindSession = (peer) => tracer.of(peer).session();

/**
 * Whether it could not be told who a request's caller is, though this machine can tell: the trace
 * was cut short or a tool failed. Such an answer is not kept (peers.ts).
 */
export const traceUntold = (peer: PeerAddress): boolean => {
  const trace = tracer.of(peer);
  return trace.cutShort() || trace.failed();
};

/** When a trace of this server's last ran over its limit, for `vitrine doctor` (GET /api/gate). */
export const traceOverAt = (): number | null => tracer.overAt();
