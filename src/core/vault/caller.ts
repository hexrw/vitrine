// Who is asking the vault from a command (docs/vault.md, "For sessions"). An environment variable
// naming the session can be copied, so the caller is found by its process: the process at the
// other end of the loopback connection (by the connection's port: Linux's own tables under /proc,
// with no process started; lsof on a Mac, and where /proc does not answer), then its parents up to a
// `claude` process whose live session file names the Claude session (the parent walk and the live
// files that src/core/hosted.ts and sessions.ts already read). The nearest such process wins, so a
// `claude -p` started inside a session counts as its own session. When the walk finds nothing (no
// way to look, a process outside any session), the route falls back to the session id the command sent
// and records which of the two it was.
//
// The server's guards ask of the same connection which account's process is there and which
// session's (src/server/account.ts and owner-only.ts): one trace answers both (peerTracer, below).
import { readFileSync } from 'node:fs';
import { readdir, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from '../db.ts';
import { getHosted, type LiveRecord, type ParentOf, parentPid, TERMINAL_ENV } from '../hosted.ts';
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

/** The longest a trace takes, the look for the process and the walk up its parents together. */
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

/** The local process that opened a loopback connection, `gone`, or null when it cannot be told. */
export async function peerPid(peer: PeerAddress): Promise<number | 'gone' | null> {
  const text = process.platform === 'linux' ? await procTables() : '';
  if (text.trim()) return pidFromProc(text, peer);
  const listed = await lsofPort(peer.port);
  return listed === null ? null : pidFromLsof(listed, peer);
}

/** Whether lsof is on this machine: a Mac without it traces no request to its process. */
export const lsofInstalled = (): boolean => Bun.which(systemCommand('lsof')) !== null;

/** What a request's process is found with. */
export type TraceWay = 'proc' | 'lsof';

/** The way this machine has: Linux's tables under `proc` while they answer, else lsof, else none. */
export function traceWay(
  proc: string | null = process.platform === 'linux' ? '/proc' : null,
  installed: () => boolean = lsofInstalled,
): TraceWay | null {
  try {
    if (proc !== null && readFileSync(join(proc, 'net/tcp'), 'utf8').trim()) return 'proc';
  } catch {
    // Not mounted, or not for this account.
  }
  return installed() ? 'lsof' : null;
}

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

/** A socket's row in Linux's /proc/net/tcp or tcp6. */
interface ProcRow {
  state: string;
  user: number;
  inode: number;
}

/**
 * Whether a row's address (`0100007F:C3E6`; each 32 bits in the machine's byte order, little-endian
 * wherever Bun runs) is this loopback address. True for one that is not given or not known here.
 */
function isAt(local: string | undefined, address: string | undefined): boolean {
  const v4 = /(?:^|:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(address ?? '');
  const bytes = v4 ? v4.slice(1).map(Number) : address === '::1' ? [0, 0, 0, 1] : null;
  if (bytes === null) return true;
  const hex = bytes.reverse().map((byte) => byte.toString(16).padStart(2, '0'));
  // An IPv4 address stands at the end of a tcp6 row's too (::ffff:127.0.0.1).
  return (local?.split(':')[0] ?? '').toLowerCase().endsWith(hex.join(''));
}

/**
 * The client's end of a connection in those tables. Its address counts too: all of 127.0.0.0/8 is
 * this machine on Linux, so a caller at 127.0.0.2 can hold the port the owner has at 127.0.0.1.
 */
function procRow(
  text: string,
  { address, port, serverPort }: Omit<PeerAddress, 'address'> & { address?: string },
): ProcRow | null {
  const portOf = (at: string | undefined) => Number.parseInt(at?.split(':')[1] ?? '', 16);
  for (const line of text.split('\n')) {
    const [, local, remote, state = '', , , , user, , inode] = line.trim().split(/\s+/);
    if (portOf(local) !== port || !isAt(local, address)) continue;
    if (serverPort !== undefined && portOf(remote) !== serverPort) continue;
    return { state, user: Number(user), inode: Number(inode) };
  }
  return null;
}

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
  address?: string,
): PeerAccount {
  const row = procRow(text, { address, port: peerPort, serverPort });
  if (row === null) return 'gone';
  if (row.user === uid) return 'this';
  if (row.state !== ESTABLISHED) return 'gone';
  return Number.isInteger(row.user) && row.user !== 0 ? 'other' : 'unknown';
}

/** Linux's tables of every TCP socket of the machine; empty when they cannot be read. */
async function procTables(proc = '/proc'): Promise<string> {
  const read = (name: string) => readFile(join(proc, 'net', name), 'utf8').catch(() => '');
  return (await Promise.all([read('tcp'), read('tcp6')])).join('\n');
}

/**
 * The inode of the client's socket, by which its process is found (socketHolder). `gone` when the
 * connection is over: no open one is listed, or one no process holds any more.
 */
export function socketFromProc(text: string, peer: PeerAddress): number | 'gone' | null {
  const row = procRow(text, peer);
  if (row?.state === ESTABLISHED && row.inode > 0) return row.inode;
  return peer.serverPort === undefined ? null : 'gone';
}

/** How many processes' open files are read at once. */
const HOLDERS_AT_ONCE = 16;

/**
 * The process that holds a socket, by the links under /proc/<pid>/fd: the lowest number of those
 * that do, as lsof would name it, and never the server itself. Null when none does whose files may
 * be read: without root only this account's, and not one that changed its user as it started.
 */
export async function socketHolder(
  inode: number,
  signal?: AbortSignal,
  proc = '/proc',
  self: number = process.pid,
): Promise<number | null> {
  const link = `socket:[${inode}]`;
  const pids = (await readdir(proc))
    .filter((name) => /^\d+$/.test(name))
    .map(Number)
    .filter((pid) => pid > 1 && pid !== self)
    .sort((a, b) => a - b);
  const holds = async (pid: number) => {
    const folder = join(proc, String(pid), 'fd');
    const files = await readdir(folder).catch((): string[] => []);
    const links = await Promise.all(
      files.map((file) => readlink(join(folder, file)).catch(() => '')),
    );
    return links.includes(link);
  };
  for (let at = 0; at < pids.length && !signal?.aborted; at += HOLDERS_AT_ONCE) {
    const some = pids.slice(at, at + HOLDERS_AT_ONCE);
    const found = (await Promise.all(some.map(holds))).indexOf(true);
    if (found !== -1) return some[found] ?? null;
  }
  return null;
}

/**
 * The process whose socket the client's end is, from Linux's tables, as pidFromLsof tells it from
 * lsof's list. Where no process is found the tables are read once more: a caller that ended in
 * between is `gone`, one still there is another account's and cannot be told (null).
 */
export async function pidFromProc(
  text: string,
  peer: PeerAddress,
  signal?: AbortSignal,
  holder: (inode: number, signal?: AbortSignal) => Promise<number | null> = socketHolder,
  tables: () => Promise<string> = procTables,
): Promise<number | 'gone' | null> {
  const socket = socketFromProc(text, peer);
  if (typeof socket !== 'number') return socket;
  const pid = await holder(socket, signal);
  if (pid !== null || signal?.aborted) return pid;
  return socketFromProc(await tables(), peer) === socket ? null : 'gone';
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

/** Processes this server started for a session: by their id, whose they are. */
const started = new Map<number, ProcessSession>();

/**
 * Names a process this server starts on a session's behalf (what a wake-up waits for: a check
 * command, src/core/wake-look.ts) as that session's, until the function it returns is called. No
 * `claude` is above it, so without this what it asks of the server would pass for the owner's.
 */
export function startedFor(pid: number, session: Omit<ProcessSession, 'pid'>): () => void {
  started.set(pid, { ...session, pid });
  return () => {
    started.delete(pid);
  };
}

/**
 * The nearest process at or above `pid` that Claude Code's live files name a session for, or that
 * this server started for one (startedFor). A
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
  if (byPid.size === 0 && started.size === 0) return null;
  let at: number | null = pid;
  for (let depth = 0; at !== null && at > 1 && depth < MAX_DEPTH; depth++) {
    const own = started.get(at);
    if (own) return own;
    const rec = byPid.get(at);
    const parent: number | null | undefined =
      rec && isServersFolder(rec.cwd ?? null) ? await parentOf(at) : undefined;
    const servers = parent !== undefined && parent === self;
    if (rec && !servers && !(await another(rec)))
      return { sessionId: rec.sessionId, cwd: rec.cwd ?? null, pid: at };
    at = parent === undefined ? await parentOf(at) : parent;
  }
  return null;
}

/** How a hook finds the session it runs in. */
export type Above = () => Promise<ProcessSession | null>;

/** The session above this hook: looked for when something first asks, and once for all that do. */
export function aboveHook(): Above {
  let found: Promise<ProcessSession | null> | null = null;
  return () => {
    found ??= sessionAbove(process.ppid);
    return found;
  };
}

/**
 * The hosted record a hook runs in, or null: the one `$VITRINE_TERMINAL` names, which any command
 * can set, when the `claude` above the hook is that record's process or a child of it (one started
 * through another program), or the session the record runs. A record that never ran Claude has
 * neither yet. With no `claude` found the variable is all there is, and is believed.
 */
export async function ownTerminal(
  db: Db,
  above: Above = aboveHook(),
  env: Record<string, string | undefined> = process.env,
  parentOf: ParentOf = parentPid,
): Promise<string | null> {
  const id = env[TERMINAL_ENV];
  if (!id) return null;
  const found = await above();
  if (!found) return id;
  const row = getHosted(db, id);
  if (!row) return null;
  if (row.claudeSessionId === found.sessionId || row.pid === found.pid) return id;
  if (row.pid === null) return row.claudeSessionId === null ? id : null;
  return (await parentOf(found.pid)) === row.pid ? id : null;
}

/**
 * Whether a hook names another session than the one it runs in: the nearest live `claude` at or
 * above it runs `found`, not `sid`. The hook's own input is all it has to go by, and a session can
 * run the command with any input; no variable is believed either, which it can set as well. False
 * when no `claude` is found. Just after `/clear` or a resume the live file may still name the session
 * before, so a true answer only puts off what can wait for the next prompt.
 */
export async function hookOfAnother(sid: string, above: Above = aboveHook()): Promise<boolean> {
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
 * One look at a connection, for every guard that asks about it. lsof runs, or Linux's tables are
 * read, when the first of them needs it and once in all; the process is looked for in /proc, and
 * the walk up the parents made, only when a session is asked for.
 */
export interface PeerTrace {
  account(): Promise<PeerAccount>;
  /** The session above the connection's process; null when there is none or it cannot be told. */
  session(): Promise<ProcessSession | 'gone' | null>;
  /** Whether what it said so far was cut short by the limit or the rest: no answer to keep. */
  cutShort(): boolean;
  /**
   * Whether the look or the walk failed though the tools are here: no answer either, and one a
   * session can bring about. A machine with neither /proc nor lsof is no such case: there nothing
   * is ever told.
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
  /** The machine's own table of sockets and their users, which lsof stands in for where null or empty. */
  tables?: (() => Promise<string>) | null;
  /** The process that holds a socket of that table; `signal` stops it at the limit. */
  holder?: (inode: number, signal?: AbortSignal) => Promise<number | null>;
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

/** What a look found, and what is left of the trace's time for the walk. */
interface Looked<T> extends Timed<T> {
  leftMs: number;
}

const AT_REST: Looked<never> = { found: null, over: true, failed: false, leftMs: 0 };

/**
 * Traces connections, each within one limit. What is not found by then cannot be told, and for
 * TRACE_REST_MS after a trace that ran over neither can who asks for a common read (ofRead),
 * without a look started.
 */
export function peerTracer({
  list = lsofPort,
  above = walkUp,
  tables = process.platform === 'linux' ? () => procTables() : null,
  holder = socketHolder,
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
        // Held up here, the answer may have come in time: this one is not told, the next one may be.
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

  /** The first step of a trace, which has all of its time. */
  const first = async <T>(work: (signal: AbortSignal) => Promise<T>): Promise<Looked<T>> => {
    const from = performance.now();
    const looked = await within(limitMs, work);
    return { ...looked, leftMs: Math.max(0, limitMs - (performance.now() - from)) };
  };

  const resting = () => overAt !== null && now() - overAt < TRACE_REST_MS;

  const start = (peer: PeerAddress): PeerTrace => {
    const { port, serverPort } = peer;
    const mayRest = reads.has(peer);
    let listing: Promise<Looked<string | null>> | undefined;
    let read: Promise<string> | undefined;
    let session: Promise<ProcessSession | 'gone' | null> | undefined;
    let cut = false;
    let broke = false;
    /** The machine's own table; empty where there is none or it does not answer. */
    const table = async (): Promise<string> => {
      read ??= tables ? tables() : Promise.resolve('');
      const text = await read;
      return text.trim() ? text : '';
    };
    const ask = async (): Promise<Looked<string | null>> => {
      // Never another request's run, though it is of the same port: a connection carries one
      // request at a time, so that one's is over and the port may be another caller's by now.
      listing ??=
        mayRest && resting() ? Promise.resolve(AT_REST) : first((signal) => list(port, signal));
      const answer = await listing;
      cut ||= answer.over;
      broke ||= !answer.over && answer.found === null && installed();
      return answer;
    };
    /** The process at the far end, by the machine's own table where it has one, else by lsof. */
    const locate = async (): Promise<Omit<Looked<number | 'gone' | null>, 'over' | 'failed'>> => {
      const text = await table();
      if (text) {
        const looked =
          mayRest && resting()
            ? AT_REST
            : await first((signal) =>
                pidFromProc(text, peer, signal, holder, async () => (await tables?.()) ?? ''),
              );
        cut ||= looked.over;
        broke ||= looked.failed;
        return looked;
      }
      const { found, leftMs } = await ask();
      return { found: found === null ? null : pidFromLsof(found, peer), leftMs };
    };
    const find = async (): Promise<ProcessSession | 'gone' | null> => {
      const { found: pid, leftMs } = await locate();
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
          const text = await table();
          return text ? accountFromProc(text, port, serverPort, uid, peer.address) : 'unknown';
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
