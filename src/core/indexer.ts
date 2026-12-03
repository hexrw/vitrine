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
import { and, eq, isNull, ne, or } from 'drizzle-orm';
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
import { claudeDir, HOST } from './paths.ts';
import * as t from './schema.ts';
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
 * 400-500 MB/s on this Mac and 4 MB usually takes under 10 ms; the time box
 * covers stretches that are all replies. A line over 16 MB is a pasted image
 * or a huge tool output, never something the activity needs.
 */
export const DEFAULT_LIMITS: Limits = { stepBytes: 4 << 20, stepMs: 40, maxLine: 16 << 20 };

const CHUNK = 1 << 20;
const HEAD_BYTES = 64;
let chunk: Buffer | null = null;

type TranscriptRow = typeof t.transcripts.$inferSelect;

/** Claude Code's folder name for a working directory. */
export const encodeCwd = (cwd: string) => cwd.replace(/[^A-Za-z0-9-]/g, '-');

const projectsDir = () => join(claudeDir(), 'projects');

/** The session's own transcript, looked up by its folder first and then everywhere. */
export function locateTranscript(sessionId: string, cwd: string | null): string | null {
  const name = `${sessionId}.jsonl`;
  if (cwd) {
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

function rowsOf(db: Db, sessionId: string): TranscriptRow[] {
  return db
    .select()
    .from(t.transcripts)
    .where(eq(t.transcripts.sessionId, sessionId))
    .all()
    .sort(
      (a, b) =>
        Number(a.agentId !== null) - Number(b.agentId !== null) || (a.path < b.path ? -1 : 1),
    );
}

/**
 * Finds the session's transcript and its subagents' and records a cursor for
 * any not seen before. Returns the cursors, the session's own first; none
 * when there is no transcript on this machine.
 */
export function discover(db: Db, sessionId: string, cwd: string | null): TranscriptRow[] {
  const rows = rowsOf(db, sessionId);
  let main = rows.find((r) => r.agentId === null)?.path ?? null;
  if (main && !existsSync(main)) main = null;
  main ??= locateTranscript(sessionId, cwd);
  if (!main) return [];
  const known = new Set(rows.map((r) => r.path));
  const fresh = [
    { path: main, agentId: null as string | null },
    ...subagentFiles(main, sessionId),
  ].filter((f) => !known.has(f.path));
  if (fresh.length === 0) return rows;
  db.insert(t.transcripts)
    .values(fresh.map((f) => ({ path: f.path, sessionId, agentId: f.agentId })))
    .onConflictDoNothing()
    .run();
  return rowsOf(db, sessionId);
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
function behind(row: TranscriptRow, st: Stats): boolean {
  if (row.byteOffset >= st.size) return false;
  return !(st.size === row.size && Math.trunc(st.mtimeMs) === row.mtime);
}

/** Whether the file is no longer the one the cursor was made for: shorter, or other first bytes. */
function replaced(row: TranscriptRow, st: Stats): boolean {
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
}

/** Reads the next piece of the first transcript of the session that has unread bytes. */
export function indexStep(
  db: Db,
  sessionId: string,
  cwd: string | null,
  limits: Limits = DEFAULT_LIMITS,
): StepResult {
  const version = storedVersion(db, sessionId);
  if (version !== null && version !== PARSER_VERSION) {
    resetActivity(db, sessionId);
    return { stored: true, done: false, bytes: 0 };
  }
  let rows = rowsOf(db, sessionId);
  if (rows.length === 0) rows = discover(db, sessionId, cwd);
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
      return { stored: true, done: false, bytes: 0 };
    }
    if (!behind(row, st)) continue;
    return readPiece(db, row, st, cwd, limits);
  }
  return { stored: false, done: true, bytes: 0 };
}

function readPiece(
  db: Db,
  row: TranscriptRow,
  st: Stats,
  cwd: string | null,
  limits: Limits,
): StepResult {
  const state = loadState(row.state);
  const extractor = new Extractor(state, { agentId: row.agentId, cwd });
  const handle = (line: Buffer) => {
    if (line.length === 0) return;
    const verdict = triage(line, extractor.want);
    if (verdict.action === 'skip') return;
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
  /** Called when stored activity changed; at most once per `notifyMs`. */
  onChange?: () => void;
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
  notifyMs?: number;
  log?: (line: string) => void;
}

const REQUESTED = 0;
const LIVE = 1;
const BACKFILL = 2;
type Priority = typeof REQUESTED | typeof LIVE | typeof BACKFILL;

export class Indexer {
  readonly #db: Db;
  readonly #onChange: () => void;
  readonly #limits: Limits;
  readonly #pauseMs: number;
  readonly #backfillPauseMs: number;
  readonly #backfillDays: number;
  readonly #liveMs: number;
  readonly #debounceMs: number;
  readonly #notifyMs: number;
  readonly #log: (line: string) => void;
  readonly #queue = new Map<string, Priority>();
  readonly #discovered = new Set<string>();
  /** Sessions read to their end that are no longer live. */
  readonly #finished = new Set<string>();
  #backlog: string[] | null = null;
  #clients = 0;
  #running = false;
  #stopped = false;
  #waiters: (() => void)[] = [];
  #liveTimer: ReturnType<typeof setInterval> | null = null;
  #debounce: ReturnType<typeof setTimeout> | null = null;
  #notifyTimer: ReturnType<typeof setTimeout> | null = null;
  #notifiedAt = 0;

  constructor({
    db,
    onChange = () => {},
    limits = DEFAULT_LIMITS,
    pauseMs = 10,
    backfillPauseMs = 250,
    backfillDays = 30,
    liveMs = 5000,
    debounceMs = 2000,
    notifyMs = 1000,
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
      this.#queueLive();
    }, this.#debounceMs);
  }

  /** The number of connected browsers; live refresh and backfill run only while there are some. */
  setClients(clients: number): void {
    this.#clients = clients;
    if (clients > 0 && !this.#liveTimer && !this.#stopped) {
      this.#liveTimer = setInterval(() => this.#queueLive(), this.#liveMs);
      this.#queueLive();
    } else if (clients === 0) {
      if (this.#liveTimer) clearInterval(this.#liveTimer);
      this.#liveTimer = null;
      for (const [id, priority] of this.#queue) if (priority !== REQUESTED) this.#queue.delete(id);
      this.#backlog = null;
    }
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

  #queueLive(): void {
    if (this.#clients === 0 || this.#stopped) return;
    const live = this.#db
      .select({ id: t.sessions.id })
      .from(t.sessions)
      .where(
        and(ne(t.sessions.status, 'ended'), or(isNull(t.sessions.host), eq(t.sessions.host, HOST))),
      )
      .all();
    for (const { id } of live) {
      this.#finished.delete(id);
      this.#discovered.delete(id); // new subagent files may have appeared
      this.#enqueue(id, LIVE);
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

  /** One step; true when the session has been read to its end. */
  #step(sessionId: string, cwd: string | null): boolean {
    try {
      if (!this.#discovered.has(sessionId)) {
        discover(this.#db, sessionId, cwd);
        this.#discovered.add(sessionId);
      }
      const result = indexStep(this.#db, sessionId, cwd, this.#limits);
      if (result.stored) this.#changed();
      return result.done;
    } catch (error) {
      this.#log(`vitrine: reading the transcript of ${sessionId} failed: ${String(error)}`);
      return true;
    }
  }

  async #run(): Promise<void> {
    try {
      for (let next = this.#next(); next && !this.#stopped; next = this.#next()) {
        const [id, priority] = next;
        const done = this.#step(id, this.#cwdOf(id));
        if (done) {
          this.#queue.delete(id);
          if (priority !== LIVE) this.#finished.add(id);
        }
        await Bun.sleep(priority === BACKFILL ? this.#backfillPauseMs : this.#pauseMs);
      }
    } finally {
      this.#running = false;
      for (const resolve of this.#waiters.splice(0)) resolve();
    }
  }

  #changed(): void {
    const wait = this.#notifiedAt + this.#notifyMs - Date.now();
    if (wait <= 0) {
      this.#notifiedAt = Date.now();
      this.#onChange();
      return;
    }
    this.#notifyTimer ??= setTimeout(() => {
      this.#notifyTimer = null;
      this.#notifiedAt = Date.now();
      if (!this.#stopped) this.#onChange();
    }, wait);
  }
}
