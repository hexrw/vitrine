// Reads Claude Code transcripts into the activity tables, incrementally.
//
// Each transcript file has a cursor (the transcripts table): how many bytes
// have been read, the file's size and first bytes when last seen, and what the
// extractor carries over. A step reads one file from its cursor, at most
// `stepBytes` or `stepMs` (always finishing the line it is in), stores what it
// found and the new cursor in one transaction, and returns. Nothing is read
// twice; a file that shrank or whose first bytes changed is read again from the
// start. An unfinished last line is left for the next step.
//
// The Indexer runs steps one at a time with a pause between them, so the
// server stays responsive, and only when there is a reason:
//   1. a session's page asked for its activity (a first step runs at once);
//   2. live sessions, after the sessions folder changed and every few seconds,
//      but only while a browser is connected;
//   3. a slow backfill of recent sessions, only while a browser is connected.
// With no browser connected and no page requested it does nothing at all.
//
// What it stored is told to `onChange` by session, so open pages reload only
// what changed: a session being read is named at most once every `notifyMs`,
// and once more when its reading finishes; the calls come at most once every
// `batchMs`, each naming every session due by then.
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readSync,
  type Stats,
  statSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { and, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import {
  type Cursor,
  type IndexStatus,
  PARSER_VERSION,
  resetActivity,
  storeDelta,
  storedVersion,
} from './activity.ts';
import type { Db } from './db.ts';
import { Extractor, loadState } from './extract.ts';
import { forgetKeptUsage } from './history.ts';
import { isLeftOut } from './moves.ts';
import { claudeDir, HOST, realFolder, serverFolders } from './paths.ts';
import * as t from './schema.ts';
import { learnLineage, lineageRead } from './session-links.ts';
import { timed } from './timed.ts';
import { parseLine, triage } from './transcript.ts';

export interface Limits {
  /** Bytes one step reads at most (it always finishes the line it is in). */
  stepBytes: number;
  /** Milliseconds one step runs at most, checked every 64 lines. */
  stepMs: number;
  /** Lines longer than this are skipped unparsed. */
  maxLine: number;
}

/**
 * 4 MB or 40 ms per step, whichever comes first: a step never holds the
 * server's event loop for long. Most bytes are skipped unparsed (internal
 * records, tool output nobody waits for), so reading runs at roughly
 * 400-500 MB/s on a laptop and 4 MB usually takes under 10 ms; the time box
 * covers stretches that are all replies. A line over 16 MB is a pasted image
 * or a huge tool output, never something the activity needs.
 */
export const DEFAULT_LIMITS: Limits = { stepBytes: 4 << 20, stepMs: 40, maxLine: 16 << 20 };

const CHUNK = 1 << 20;
const HEAD_BYTES = 64;
let chunk: Buffer | null = null;

/** Claude Code's folder name for a working directory. */
export const encodeCwd = (cwd: string) => cwd.replace(/[^A-Za-z0-9-]/g, '-');

const projectsDir = () => join(claudeDir(), 'projects');

/**
 * The transcript folders of the `claude` runs the server makes itself, the helper's and the
 * master's: what the owner said to them, which is no session's. They are looked for by their own
 * services alone.
 */
const serversTranscripts = (): ReadonlySet<string> =>
  new Set(serverFolders().flatMap((folder) => [encodeCwd(folder), encodeCwd(realFolder(folder))]));

/**
 * The session's own transcript, looked up by its folder first and then everywhere but in
 * Vitrine's own (serversTranscripts): an id is all a caller needs to name one.
 */
export function locateTranscript(sessionId: string, cwd: string | null): string | null {
  const name = `${sessionId}.jsonl`;
  const closed = serversTranscripts();
  if (cwd && !closed.has(encodeCwd(cwd))) {
    const guess = join(projectsDir(), encodeCwd(cwd), name);
    if (existsSync(guess)) return guess;
  }
  let dirs: string[];
  try {
    dirs = readdirSync(projectsDir());
  } catch {
    return null;
  }
  for (const dir of dirs) {
    if (closed.has(dir)) continue;
    const path = join(projectsDir(), dir, name);
    if (existsSync(path)) return path;
  }
  return null;
}

const jsonlIn = (dir: string): { path: string; agentId: string }[] => {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith('.jsonl'))
      .sort()
      .map((name) => ({
        path: join(dir, name),
        agentId: basename(name, '.jsonl').replace(/^agent-/, ''),
      }));
  } catch {
    return [];
  }
};

/**
 * The session's subagents: <session>/subagents/agent-<id>.jsonl, and the
 * agents of its workflows in <session>/subagents/workflows/<run>/.
 */
function subagentFiles(main: string, sessionId: string): { path: string; agentId: string }[] {
  const dir = join(dirname(main), sessionId, 'subagents');
  let runs: string[] = [];
  try {
    runs = readdirSync(join(dir, 'workflows')).sort();
  } catch {}
  return [...jsonlIn(dir), ...runs.flatMap((run) => jsonlIn(join(dir, 'workflows', run)))];
}

/** A transcript's cursor, without the extractor's `state`: that is large and read for one file at a time. */
const CURSOR = {
  path: t.transcripts.path,
  sessionId: t.transcripts.sessionId,
  agentId: t.transcripts.agentId,
  byteOffset: t.transcripts.byteOffset,
  size: t.transcripts.size,
  mtime: t.transcripts.mtime,
  head: t.transcripts.head,
  lines: t.transcripts.lines,
  malformed: t.transcripts.malformed,
};

/** The session's cursors, its own transcript first; `only`: of these files alone. */
function rowsOf(db: Db, sessionId: string, only?: ReadonlySet<string>): Cursor[] {
  if (only?.size === 0) return [];
  return db
    .select(CURSOR)
    .from(t.transcripts)
    .where(only ? inArray(t.transcripts.path, [...only]) : eq(t.transcripts.sessionId, sessionId))
    .all()
    .sort(
      (a, b) =>
        Number(a.agentId !== null) - Number(b.agentId !== null) || (a.path < b.path ? -1 : 1),
    );
}

const stateOf = (db: Db, path: string): string | null =>
  db
    .select({ state: t.transcripts.state })
    .from(t.transcripts)
    .where(eq(t.transcripts.path, path))
    .get()?.state ?? null;

/** Records a cursor for each of the session's files not in `known`; returns the new ones' paths. */
function addNew(db: Db, sessionId: string, main: string, known: readonly KnownRow[]): string[] {
  const paths = new Set(known.map((r) => r.path));
  const fresh = [
    { path: main, agentId: null as string | null },
    ...subagentFiles(main, sessionId),
  ].filter((f) => !paths.has(f.path));
  if (fresh.length > 0) {
    db.insert(t.transcripts)
      .values(fresh.map((f) => ({ path: f.path, sessionId, agentId: f.agentId })))
      .onConflictDoNothing()
      .run();
  }
  return fresh.map((f) => f.path);
}

/**
 * Finds the session's transcript and its subagents' and records a cursor for
 * any not seen before. Returns the cursors, the session's own first; none
 * when there is no transcript on this machine.
 */
export function discover(db: Db, sessionId: string, cwd: string | null): Cursor[] {
  // It is on another computer, and is read and counted there (src/core/moves.ts).
  if (isLeftOut(db, sessionId)) return [];
  const rows = rowsOf(db, sessionId);
  let main = rows.find((r) => r.agentId === null)?.path ?? null;
  if (main && !existsSync(main)) main = null;
  main ??= locateTranscript(sessionId, cwd);
  if (!main) return [];
  // No cursor yet: it is read from the start, which adds all its usage. What was kept of it (a
  // session removed for good that came back, src/core/removed.ts) goes first, or it counts twice.
  if (rows.length === 0) forgetKeptUsage(db, sessionId);
  return addNew(db, sessionId, main, rows).length === 0 ? rows : rowsOf(db, sessionId);
}

function headOf(path: string): string | null {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return null;
  }
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const n = readSync(fd, buffer, 0, HEAD_BYTES, 0);
    return buffer.subarray(0, n).toString('hex');
  } finally {
    closeSync(fd);
  }
}

const statOf = (path: string): Stats | null => {
  try {
    return statSync(path);
  } catch {
    return null;
  }
};

/**
 * Whether the file holds bytes not read yet. An unfinished last line does not
 * count while the file is unchanged since a read reached its end.
 */
function behind(row: Cursor, st: Stats): boolean {
  if (row.byteOffset >= st.size) return false;
  return !(st.size === row.size && Math.trunc(st.mtimeMs) === row.mtime);
}

/** Whether the file is no longer the one the cursor was made for: shorter, or other first bytes. */
function replaced(row: Cursor, st: Stats): boolean {
  if (st.size < row.byteOffset) return true;
  if (!row.head) return false;
  const head = headOf(row.path);
  // A file first seen shorter than HEAD_BYTES has a shorter head, hence the prefix test.
  return head !== null && !head.startsWith(row.head);
}

export interface StepResult {
  /** Something a reader would see changed. */
  stored: boolean;
  /** Every transcript of the session has been read to its end. */
  done: boolean;
  bytes: number;
  /** What was read is forgotten: all the session's transcripts are read again from the start. */
  again?: boolean;
}

/**
 * Reads the next piece of the first transcript of the session that has unread bytes. `only`: the
 * files to look at, when the caller knows that the session's others have been read to their end.
 */
export function indexStep(
  db: Db,
  sessionId: string,
  cwd: string | null,
  limits: Limits = DEFAULT_LIMITS,
  only?: ReadonlySet<string>,
): StepResult {
  if (isLeftOut(db, sessionId)) return { stored: false, done: true, bytes: 0 };
  const version = storedVersion(db, sessionId);
  if (version !== null && version !== PARSER_VERSION) {
    // The usage history goes too only when there is a transcript to read it again from.
    const known = rowsOf(db, sessionId).find((r) => r.agentId === null)?.path;
    const readable = (known && existsSync(known)) || locateTranscript(sessionId, cwd) !== null;
    resetActivity(db, sessionId, { history: readable });
    return { stored: true, done: false, bytes: 0, again: true };
  }
  let rows = rowsOf(db, sessionId, only);
  if (rows.length === 0 && !only) rows = discover(db, sessionId, cwd);
  for (const row of rows) {
    const st = statOf(row.path);
    if (!st) continue;
    if (
      row.byteOffset > 0 &&
      (row.size !== st.size || st.size < row.byteOffset) &&
      replaced(row, st)
    ) {
      resetActivity(db, sessionId);
      discover(db, sessionId, cwd);
      return { stored: true, done: false, bytes: 0, again: true };
    }
    if (!behind(row, st)) continue;
    return readPiece(db, row, st, cwd, limits);
  }
  return { stored: false, done: true, bytes: 0 };
}

function readPiece(db: Db, row: Cursor, st: Stats, cwd: string | null, limits: Limits): StepResult {
  const state = loadState(stateOf(db, row.path));
  const extractor = new Extractor(state, { agentId: row.agentId, cwd });
  const handle = (line: Buffer) => {
    if (line.length === 0) return;
    const verdict = triage(line, extractor.want);
    if (verdict.action === 'skip') return;
    if (verdict.action === 'request') {
      extractor.request(verdict.id, verdict.at);
      return;
    }
    if (verdict.action === 'peek') {
      extractor.peek(verdict.toolUseId, verdict.created, verdict.at);
      return;
    }
    const parsed = parseLine(line.toString('utf8'));
    if (parsed) extractor.line(parsed);
    else extractor.malformed();
  };

  chunk ??= Buffer.allocUnsafe(CHUNK);
  const buffer = chunk;
  const start = row.byteOffset;
  const end = st.size;
  const started = performance.now();
  let consumed = start;
  let pos = start;
  let parts: Buffer[] = [];
  let partBytes = 0;
  let skipping = false;
  let lines = 0;
  const fd = openSync(row.path, 'r');
  try {
    reading: while (pos < end) {
      const n = readSync(fd, buffer, 0, Math.min(CHUNK, end - pos), pos);
      if (n <= 0) break;
      const view = buffer.subarray(0, n);
      let lineStart = 0;
      for (let nl = view.indexOf(10); nl >= 0; nl = view.indexOf(10, lineStart)) {
        if (skipping || partBytes + nl - lineStart > limits.maxLine) {
          skipping = false;
          extractor.malformed();
        } else if (partBytes > 0) {
          parts.push(view.subarray(lineStart, nl));
          handle(Buffer.concat(parts));
        } else {
          handle(view.subarray(lineStart, nl));
        }
        parts = [];
        partBytes = 0;
        lineStart = nl + 1;
        consumed = pos + lineStart;
        if (consumed - start >= limits.stepBytes) break reading;
        if (++lines % 64 === 0 && performance.now() - started > limits.stepMs) break reading;
      }
      if (lineStart < n && !skipping) {
        partBytes += n - lineStart;
        if (partBytes > limits.maxLine) {
          skipping = true;
          parts = [];
        } else {
          parts.push(Buffer.from(view.subarray(lineStart, n)));
        }
      }
      pos += n;
    }
    // A last line without its newline counts once it is complete JSON.
    if (pos >= end && partBytes > 0 && !skipping) {
      const tail = Buffer.concat(parts);
      const parsed = parseLine(tail.toString('utf8'));
      if (parsed) {
        handle(tail);
        consumed = end;
      }
    }
  } finally {
    closeSync(fd);
  }
  // Size and mtime are recorded only once a read reaches the end of the file:
  // `behind` takes them to mean that only an unfinished last line is left.
  const reachedEnd = pos >= end;
  const cursor: Cursor = {
    path: row.path,
    sessionId: row.sessionId,
    agentId: row.agentId,
    byteOffset: consumed,
    size: reachedEnd ? st.size : row.size,
    mtime: reachedEnd ? Math.trunc(st.mtimeMs) : row.mtime,
    head: row.head || headOf(row.path),
    lines: row.lines,
    malformed: row.malformed,
  };
  const stored = storeDelta(db, cursor, state, extractor.finish());
  return { stored, done: false, bytes: consumed - start };
}

/** How far a session's transcripts have been read. */
export function indexStatus(db: Db, sessionId: string, cwd: string | null): IndexStatus {
  const rows = discover(db, sessionId, cwd);
  if (rows.length === 0) return { state: 'missing', bytesRead: 0, bytesTotal: 0 };
  let bytesRead = 0;
  let bytesTotal = 0;
  const version = storedVersion(db, sessionId);
  let pending = version !== null && version !== PARSER_VERSION;
  for (const row of rows) {
    const st = statOf(row.path);
    if (!st) continue;
    bytesRead += Math.min(row.byteOffset, st.size);
    bytesTotal += st.size;
    if (behind(row, st) || st.size < row.byteOffset) pending = true;
  }
  return { state: pending ? 'indexing' : 'ready', bytesRead, bytesTotal };
}

/** What the live refresh last saw of a transcript: its size and time, and when they last changed. */
interface FileLook {
  mark: string;
  changedAt: number;
  lookedAt: number;
}

/**
 * A subagent's transcript unchanged this long is looked at once every
 * SETTLED_LOOK_MS instead of on every live look: live sessions keep dozens of
 * finished subagents' transcripts, and a stat of each every few seconds is
 * most of what an idle browser would cost. Any other change to the session
 * has all its transcripts looked at anyway.
 */
const SETTLED_MS = 10 * 60_000;
const SETTLED_LOOK_MS = 60_000;

const statMark = (path: string): string => {
  const st = statOf(path);
  return st ? `${st.size}:${Math.trunc(st.mtimeMs)}` : '-';
};

type KnownRow = Pick<Cursor, 'path' | 'agentId'>;

/**
 * What a live session's files look like now: the session's own row (Claude
 * Code updates it as the session moves), each known transcript's size and
 * time, and the times of the folders new transcripts appear in. Anything
 * written changes it. `seen` holds the last look at each transcript; this
 * look goes into `looks`. `all`: the settled transcripts are looked at too.
 */
function liveMark(
  session: { id: string; cwd: string | null; status: string | null; updatedAt: number | null },
  rows: readonly KnownRow[],
  seen: ReadonlyMap<string, FileLook>,
  looks: Map<string, FileLook>,
  now: number,
  all: boolean,
): string {
  const parts = [`${session.status}:${session.updatedAt}:${session.cwd}:${rows.length}`];
  const main = rows.find((r) => r.agentId === null)?.path;
  const folders = new Set<string>();
  if (main) {
    const subagents = join(dirname(main), session.id, 'subagents');
    folders.add(subagents).add(join(subagents, 'workflows'));
  } else if (session.cwd) {
    // No transcript found yet: the folder it would most likely appear in.
    folders.add(join(projectsDir(), encodeCwd(session.cwd)));
  }
  for (const row of rows) {
    const before = seen.get(row.path);
    let look = before;
    const settled =
      !all &&
      row.agentId !== null &&
      before !== undefined &&
      now - before.changedAt >= SETTLED_MS &&
      now - before.lookedAt < SETTLED_LOOK_MS;
    if (!settled) {
      const st = statOf(row.path);
      const mark = st ? `${st.size}:${Math.trunc(st.mtimeMs)}` : '-';
      const changedAt = !before
        ? (st?.mtimeMs ?? now)
        : before.mark === mark
          ? before.changedAt
          : now;
      look = { mark, changedAt, lookedAt: now };
    }
    if (look) {
      looks.set(row.path, look);
      parts.push(look.mark);
    }
    if (row.agentId !== null) folders.add(dirname(row.path));
  }
  for (const folder of folders) parts.push(`${folder}/=${statMark(folder)}`);
  return parts.join('\n');
}

/** What the next steps of a live session read to its end once look at, instead of everything. */
interface LiveTodo {
  /** Its transcripts with a cursor, as the last live look found them. */
  known: readonly KnownRow[];
  /** Those that changed since that read. */
  changed: Set<string>;
}

export interface IndexRun {
  steps: number;
  bytes: number;
  stored: boolean;
}

/** Reads a session's transcripts to the end, synchronously. For the CLI and tests. */
export function indexSession(
  db: Db,
  sessionId: string,
  cwd: string | null,
  limits: Limits = DEFAULT_LIMITS,
): IndexRun {
  discover(db, sessionId, cwd);
  const run: IndexRun = { steps: 0, bytes: 0, stored: false };
  for (;;) {
    const step = indexStep(db, sessionId, cwd, limits);
    run.steps++;
    run.bytes += step.bytes;
    run.stored ||= step.stored;
    if (step.done) return run;
  }
}

// ----------------------------------------------------------------- scheduler

export interface IndexerOptions {
  db: Db;
  /** Told which sessions' stored activity changed (see the top of this file for how often). */
  onChange?: (sessionIds: string[]) => void;
  limits?: Limits;
  /** Pause between steps for a requested page or a live session. */
  pauseMs?: number;
  /** Pause between steps of the background backfill: it uses at most ~15% of one core. */
  backfillPauseMs?: number;
  /** Backfill sessions active within this many days. */
  backfillDays?: number;
  /** How often live sessions are looked at while a browser is connected. */
  liveMs?: number;
  /** Live sessions are looked at this long after the last nudge, not on every one. */
  debounceMs?: number;
  /** A session being read is named to `onChange` at most once this often, plus once when it is done. */
  notifyMs?: number;
  /** `onChange` is called at most once this often. */
  batchMs?: number;
  log?: (line: string) => void;
}

const REQUESTED = 0;
const LIVE = 1;
const BACKFILL = 2;
type Priority = typeof REQUESTED | typeof LIVE | typeof BACKFILL;

export class Indexer {
  readonly #db: Db;
  readonly #onChange: (sessionIds: string[]) => void;
  readonly #limits: Limits;
  readonly #pauseMs: number;
  readonly #backfillPauseMs: number;
  readonly #backfillDays: number;
  readonly #liveMs: number;
  readonly #debounceMs: number;
  readonly #notifyMs: number;
  readonly #batchMs: number;
  readonly #log: (line: string) => void;
  readonly #queue = new Map<string, Priority>();
  readonly #discovered = new Set<string>();
  /** Sessions read to their end that are no longer live. */
  readonly #finished = new Set<string>();
  /**
   * Live sessions read to their end, by what their files looked like just
   * before (liveMark): a session whose mark is unchanged is not read again.
   */
  readonly #liveRead = new Map<string, string>();
  /** The mark of each live session queued, taken before its read began. */
  readonly #liveQueued = new Map<string, string>();
  /**
   * Live sessions read to their end by live steps: the next ones look only at the transcripts that
   * changed since. One not here has all of them looked at.
   */
  readonly #todo = new Map<string, LiveTodo>();
  /** The live transcripts as the last live look saw them. */
  #looks = new Map<string, FileLook>();
  /**
   * Sessions whose transcript's head was read for what they were branched from: null once it can
   * say no more (the store keeps that), else the file's size then, read again once it grew.
   */
  readonly #headsRead = new Map<string, number | null>();
  #backlog: string[] | null = null;
  #clients = 0;
  #running = false;
  #stopped = false;
  #waiters: (() => void)[] = [];
  #liveTimer: ReturnType<typeof setInterval> | null = null;
  #debounce: ReturnType<typeof setTimeout> | null = null;
  #notifyTimer: ReturnType<typeof setTimeout> | null = null;
  /** Sessions with stored changes not told yet. */
  readonly #untold = new Set<string>();
  /** Of those, the ones read to their end: told at the next call, whenever they were last. */
  readonly #finishedUntold = new Set<string>();
  /** When each session was last told, while that still holds back the next time. */
  readonly #toldAt = new Map<string, number>();
  #calledAt = Number.NEGATIVE_INFINITY;
  #steps = 0;

  constructor({
    db,
    onChange = () => {},
    limits = DEFAULT_LIMITS,
    pauseMs = 10,
    backfillPauseMs = 250,
    backfillDays = 30,
    liveMs = 5000,
    debounceMs = 2000,
    notifyMs = 3000,
    batchMs = 1000,
    log = (line) => console.error(line),
  }: IndexerOptions) {
    this.#db = db;
    this.#onChange = onChange;
    this.#limits = limits;
    this.#pauseMs = pauseMs;
    this.#backfillPauseMs = backfillPauseMs;
    this.#backfillDays = backfillDays;
    this.#liveMs = liveMs;
    this.#debounceMs = debounceMs;
    this.#notifyMs = notifyMs;
    this.#batchMs = batchMs;
    this.#log = log;
  }

  /**
   * A page wants this session's activity: answers how far it is read, after
   * one step at once (often all a small session needs), and reads the rest
   * in the background.
   */
  request(sessionId: string, cwd: string | null): IndexStatus {
    const before = this.#status(sessionId, cwd);
    if (before.state !== 'indexing' || this.#stopped) return before;
    this.#step(sessionId, cwd);
    const after = indexStatus(this.#db, sessionId, cwd);
    if (after.state === 'indexing') this.#enqueue(sessionId, REQUESTED);
    return after;
  }

  /** Live sessions may have new lines: look at them soon, if a browser is watching. */
  refreshLive(): void {
    if (this.#clients === 0 || this.#stopped || this.#debounce) return;
    this.#debounce = setTimeout(() => {
      this.#debounce = null;
      timed('indexer live look', () => this.#queueLive());
    }, this.#debounceMs);
  }

  /** The number of connected browsers; live refresh and backfill run only while there are some. */
  setClients(clients: number): void {
    this.#clients = clients;
    if (clients > 0 && !this.#liveTimer && !this.#stopped) {
      this.#liveTimer = setInterval(
        () => timed('indexer live look', () => this.#queueLive()),
        this.#liveMs,
      );
      this.#queueLive();
    } else if (clients === 0) {
      if (this.#liveTimer) clearInterval(this.#liveTimer);
      this.#liveTimer = null;
      for (const [id, priority] of this.#queue) {
        if (priority === REQUESTED) continue;
        this.#queue.delete(id);
        this.#liveQueued.delete(id);
      }
      this.#backlog = null;
    }
  }

  /** Steps taken so far. For tests. */
  get steps(): number {
    return this.#steps;
  }

  /** Resolves once there is nothing left to do. For tests. */
  idle(): Promise<void> {
    if (!this.#running) return Promise.resolve();
    return new Promise((resolve) => this.#waiters.push(resolve));
  }

  stop(): void {
    this.#stopped = true;
    this.#queue.clear();
    for (const timer of [this.#debounce, this.#notifyTimer]) if (timer) clearTimeout(timer);
    if (this.#liveTimer) clearInterval(this.#liveTimer);
    this.#liveTimer = this.#debounce = this.#notifyTimer = null;
  }

  #status(sessionId: string, cwd: string | null): IndexStatus {
    this.#discovered.add(sessionId);
    return indexStatus(this.#db, sessionId, cwd);
  }

  /**
   * Queues the live sessions whose files changed since they were last read
   * to the end. Looking costs one query and a stat per transcript; reading
   * an unchanged session again (finding its files, checking each) would cost
   * far more, every few seconds, for every live session.
   */
  #queueLive(): void {
    if (this.#clients === 0 || this.#stopped) return;
    const live = this.#db
      .select({
        id: t.sessions.id,
        cwd: t.sessions.cwd,
        status: t.sessions.status,
        updatedAt: t.sessions.updatedAt,
      })
      .from(t.sessions)
      .where(
        and(ne(t.sessions.status, 'ended'), or(isNull(t.sessions.host), eq(t.sessions.host, HOST))),
      )
      .all();
    const ids = new Set(live.map((s) => s.id));
    for (const id of this.#liveRead.keys()) if (!ids.has(id)) this.#liveRead.delete(id);
    for (const id of this.#todo.keys()) if (!ids.has(id)) this.#todo.delete(id);
    if (live.length === 0) {
      this.#looks.clear();
      return;
    }
    const paths = new Map<string, KnownRow[]>();
    for (const row of this.#db
      .select({
        path: t.transcripts.path,
        sessionId: t.transcripts.sessionId,
        agentId: t.transcripts.agentId,
      })
      .from(t.transcripts)
      .where(inArray(t.transcripts.sessionId, [...ids]))
      .all()) {
      const known = paths.get(row.sessionId);
      if (known) known.push(row);
      else paths.set(row.sessionId, [row]);
    }
    const looks = new Map<string, FileLook>();
    const now = Date.now();
    const before = this.#looks;
    const marks = live.map((s) => {
      const rows = paths.get(s.id) ?? [];
      const mark = liveMark(s, rows, before, looks, now, false);
      if (this.#liveRead.get(s.id) === mark) return { s, rows, mark };
      return { s, rows, mark: liveMark(s, rows, before, looks, now, true) };
    });
    this.#looks = looks;
    for (const { s, rows, mark } of marks) {
      if (this.#liveRead.get(s.id) === mark) continue;
      const todo = this.#todo.get(s.id);
      if (todo) {
        todo.known = rows;
        for (const { path } of rows)
          if (before.get(path)?.mark !== looks.get(path)?.mark) todo.changed.add(path);
      }
      this.#liveQueued.set(s.id, mark);
      this.#finished.delete(s.id);
      this.#discovered.delete(s.id); // new subagent files may have appeared
      this.#enqueue(s.id, LIVE);
    }
  }

  #enqueue(sessionId: string, priority: Priority): void {
    const queued = this.#queue.get(sessionId);
    if (queued === undefined || priority < queued) this.#queue.set(sessionId, priority);
    if (!this.#running && !this.#stopped) {
      this.#running = true;
      setTimeout(() => this.#run(), 0);
    }
  }

  #next(): [string, Priority] | null {
    let best: [string, Priority] | null = null;
    for (const entry of this.#queue) if (!best || entry[1] < best[1]) best = entry;
    if (best || this.#clients === 0) return best;
    const id = this.#nextBacklog();
    if (!id) return null;
    this.#queue.set(id, BACKFILL);
    return [id, BACKFILL];
  }

  #nextBacklog(): string | null {
    if (!this.#backlog) {
      const since = Date.now() - this.#backfillDays * 86_400_000;
      // Sessions read by an older parser are read again whatever their age:
      // their stored figures (the day view's, the usage roll-ups') are stale.
      const stale = new Set(
        this.#db
          .select({ id: t.activity.sessionId })
          .from(t.activity)
          .where(ne(t.activity.version, PARSER_VERSION))
          .all()
          .map((r) => r.id),
      );
      this.#backlog = this.#db
        .select({ id: t.sessions.id, updatedAt: t.sessions.updatedAt })
        .from(t.sessions)
        .where(or(isNull(t.sessions.host), eq(t.sessions.host, HOST)))
        .all()
        .filter((s) => (s.updatedAt ?? 0) >= since || stale.has(s.id))
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
        .map((s) => s.id);
    }
    while (this.#backlog.length > 0) {
      const id = this.#backlog.shift()!;
      if (!this.#finished.has(id)) return id;
    }
    return null;
  }

  #cwdOf(sessionId: string): string | null {
    return (
      this.#db
        .select({ cwd: t.sessions.cwd })
        .from(t.sessions)
        .where(eq(t.sessions.id, sessionId))
        .get()?.cwd ?? null
    );
  }

  /**
   * Finds the session's transcripts. A live one's new files are found next to those the last look
   * had, without asking the store again.
   */
  #discover(sessionId: string, cwd: string | null, todo: LiveTodo | undefined): void {
    const main = todo?.known.find((r) => r.agentId === null)?.path;
    if (todo && main && existsSync(main)) {
      for (const path of addNew(this.#db, sessionId, main, todo.known)) todo.changed.add(path);
    } else {
      if (todo) this.#todo.delete(sessionId);
      discover(this.#db, sessionId, cwd);
    }
    this.#discovered.add(sessionId);
  }

  /** One step; true when the session has been read to its end. `live`: only what changed. */
  #step(sessionId: string, cwd: string | null, live = false): boolean {
    this.#steps++;
    try {
      if (!this.#discovered.has(sessionId))
        this.#discover(sessionId, cwd, live ? this.#todo.get(sessionId) : undefined);
      if (this.#readHead(sessionId)) this.#untold.add(sessionId);
      const only = live ? this.#todo.get(sessionId)?.changed : undefined;
      const result = indexStep(this.#db, sessionId, cwd, this.#limits, only);
      if (result.again) this.#todo.delete(sessionId);
      else if (result.done && live)
        this.#todo.set(sessionId, { known: [], changed: new Set<string>() });
      if (result.stored) this.#untold.add(sessionId);
      if (result.done && this.#untold.has(sessionId)) this.#finishedUntold.add(sessionId);
      if (result.stored || result.done) this.#plan();
      return result.done;
    } catch (error) {
      this.#log(`vitrine: reading the transcript of ${sessionId} failed: ${String(error)}`);
      return true;
    }
  }

  /**
   * Reads what the session was branched from, once per session and only the head of its
   * transcript (src/core/lineage.ts): when it is first seen, and for one known before threads
   * were kept as the backfill comes to it. True when a link was recorded.
   */
  #readHead(sessionId: string): boolean {
    const before = this.#headsRead.get(sessionId);
    if (before === null) return false;
    if (before === undefined && lineageRead(this.#db, sessionId)) {
      this.#headsRead.set(sessionId, null);
      return false;
    }
    // The path only: the rest of a cursor's row (its state) can be large.
    const path = this.#db
      .select({ path: t.transcripts.path })
      .from(t.transcripts)
      .where(and(eq(t.transcripts.sessionId, sessionId), isNull(t.transcripts.agentId)))
      .get()?.path;
    const size = path ? statOf(path)?.size : undefined;
    if (!path || size === undefined || size === before) return false;
    const { settled, changed } = learnLineage(this.#db, sessionId, path);
    this.#headsRead.set(sessionId, settled ? null : size);
    return changed;
  }

  async #run(): Promise<void> {
    try {
      for (let next = this.#next(); next && !this.#stopped; next = this.#next()) {
        const [id, priority] = next;
        const done = timed('indexer step', () =>
          this.#step(id, this.#cwdOf(id), priority === LIVE),
        );
        if (done) {
          this.#queue.delete(id);
          const mark = this.#liveQueued.get(id);
          this.#liveQueued.delete(id);
          if (priority !== LIVE) this.#finished.add(id);
          else if (mark !== undefined) this.#liveRead.set(id, mark);
        }
        await Bun.sleep(priority === BACKFILL ? this.#backfillPauseMs : this.#pauseMs);
      }
    } finally {
      this.#running = false;
      for (const resolve of this.#waiters.splice(0)) resolve();
    }
  }

  /** When the session may be told next: now when it finished or was never told. */
  #dueAt(sessionId: string): number {
    if (this.#finishedUntold.has(sessionId)) return Number.NEGATIVE_INFINITY;
    return (this.#toldAt.get(sessionId) ?? Number.NEGATIVE_INFINITY) + this.#notifyMs;
  }

  /** Tells what is due now, or sets the timer for when the next session falls due. */
  #plan(): void {
    if (this.#notifyTimer) clearTimeout(this.#notifyTimer);
    this.#notifyTimer = null;
    if (this.#stopped || this.#untold.size === 0) return;
    let at = Number.POSITIVE_INFINITY;
    for (const id of this.#untold) at = Math.min(at, this.#dueAt(id));
    at = Math.max(at, this.#calledAt + this.#batchMs);
    const now = Date.now();
    if (at <= now) {
      this.#tell(now);
      return;
    }
    this.#notifyTimer = setTimeout(() => {
      this.#notifyTimer = null;
      this.#tell(Date.now());
    }, at - now);
  }

  #tell(now: number): void {
    const due = [...this.#untold].filter((id) => this.#dueAt(id) <= now).sort();
    for (const id of due) {
      this.#untold.delete(id);
      this.#finishedUntold.delete(id);
      this.#toldAt.set(id, now);
    }
    for (const [id, at] of this.#toldAt) {
      if (at + this.#notifyMs <= now && !this.#untold.has(id)) this.#toldAt.delete(id);
    }
    if (due.length > 0) {
      this.#calledAt = now;
      this.#onChange(due);
    }
    this.#plan();
  }
}
