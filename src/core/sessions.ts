// Mirrors Claude Code sessions into the store.
//
// Live sessions come from <claude dir>/sessions/*.json, which Claude Code keeps
// up to date (name, cwd, status). Older sessions come from a one-off scan of
// the transcripts under <claude dir>/projects/.
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
} from 'node:fs';
import { basename, extname, join } from 'node:path';
import { and, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import type { SessionStatus } from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { KeptFiles } from './kept-file.ts';
import { leftOut } from './moves.ts';
import {
  claudeDir,
  HELPER_FOLDER,
  HOST,
  IMPROVE_FOLDER,
  MASTER_FOLDER,
  realFolder,
  serverFolders,
} from './paths.ts';
import { staysRemoved, transcriptWrittenAt } from './removed.ts';
import * as t from './schema.ts';
import { keepStart, startsKept } from './session-starts.ts';
import { deriveProject, deriveTicket, earliest, nowMs, transcriptStart } from './store.ts';
import { giveStartTickets, startTicketsDue } from './tickets/start-ticket.ts';
import { syncSession } from './work.ts';

type SessionRow = typeof t.sessions.$inferSelect;

/** The columns the live files are compared with and write (mirrored). */
const MIRROR = {
  id: t.sessions.id,
  name: t.sessions.name,
  cwd: t.sessions.cwd,
  project: t.sessions.project,
  ticket: t.sessions.ticket,
  status: t.sessions.status,
  waitingFor: t.sessions.waitingFor,
  pid: t.sessions.pid,
  host: t.sessions.host,
  startedAt: t.sessions.startedAt,
  updatedAt: t.sessions.updatedAt,
  endedAt: t.sessions.endedAt,
  statusAt: t.sessions.statusAt,
  processStartedAt: t.sessions.processStartedAt,
};
type MirrorRow = Pick<SessionRow, keyof typeof MIRROR>;

/**
 * The folders Vitrine's own `claude` runs work in: the task-type classifier's
 * (src/core/classify.ts), the helper's (src/server/helper/), the master
 * agent's (src/server/master/) and the improvements' reviewer's
 * (src/server/improve/). Claude Code
 * writes a live session file and, for the helper, a transcript for those runs
 * too; they are not the owner's sessions, so a session whose folder is named
 * one of these is never mirrored, listed to resume or made a project.
 */
export const CLASSIFIER_FOLDER = 'vitrine-classifier';
export { HELPER_FOLDER, IMPROVE_FOLDER, MASTER_FOLDER };

/**
 * Whether a session folder is one of Vitrine's own (the classifier's, the helper's, the master's,
 * the improvements' reviewer's).
 */
export const isVitrineFolder = (cwd: string | null): boolean => {
  if (cwd === null) return false;
  const name = basename(cwd.replace(/\/+$/, ''));
  return (
    name === CLASSIFIER_FOLDER ||
    name === HELPER_FOLDER ||
    name === MASTER_FOLDER ||
    name === IMPROVE_FOLDER
  );
};

/**
 * Whether a folder is the very one, in this install's data folder, that the server starts the
 * helper, the master or the improvements' reviewer in. A name is no proof of that: any command can
 * make a folder called `vitrine-helper` and start a `claude` there.
 */
export function isServersFolder(cwd: string | null): boolean {
  if (cwd === null || !isVitrineFolder(cwd)) return false;
  const real = realFolder(cwd);
  return serverFolders().some((folder) => realFolder(folder) === real);
}

interface LiveRecord {
  sessionId: string;
  pid: number;
  name: string | null;
  cwd: string | null;
  status: string | null;
  waitingFor: string | null;
  startedAt: number | null;
  updatedAt: number | null;
  /** Claude Code's statusUpdatedAt: when the status last changed. */
  statusAt: number | null;
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function readRecord(path: string): LiveRecord | null {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const sessionId = str(rec.sessionId);
  const pid = typeof rec.pid === 'string' ? Number(rec.pid) : num(rec.pid);
  if (!sessionId || pid === null) return null;
  return {
    sessionId,
    pid,
    name: str(rec.name),
    cwd: str(rec.cwd),
    status: str(rec.status),
    waitingFor: str(rec.waitingFor),
    startedAt: num(rec.startedAt),
    updatedAt: num(rec.updatedAt),
    statusAt: num(rec.statusUpdatedAt),
  };
}

/** What this process follows itself of a session, beside Claude's live file (followLive). */
export type FollowedLive = Pick<LiveRecord, 'sessionId' | 'pid' | 'cwd'> & {
  status: 'busy' | 'waiting' | 'idle';
  waitingFor: string | null;
  statusAt: number;
};
const followed = new Map<string, FollowedLive>();

/**
 * A session run through the Agent SDK, as the web server's subscriber knows it (src/server/
 * sdk-sessions.ts): every reader of the live files then meets it as one in a terminal, waiting on
 * the owner while a request is held, whatever its file says. `null` when it runs no more.
 */
export function followLive(sessionId: string, record: FollowedLive | null): void {
  if (record) followed.set(sessionId, record);
  else followed.delete(sessionId);
}

/** The live files' records with what is followed here; one whose process ended is left out. */
function withFollowed(live: Map<string, LiveRecord>): Map<string, LiveRecord> {
  for (const [id, own] of followed) {
    if (!pidAlive(own.pid)) continue;
    const { status, waitingFor, statusAt } = own;
    const file = live.get(id);
    if (!file) {
      const times = { startedAt: null, updatedAt: statusAt, statusAt };
      live.set(id, {
        sessionId: id,
        pid: own.pid,
        name: null,
        cwd: own.cwd,
        status,
        waitingFor,
        ...times,
      });
    } else if (
      file.pid === own.pid &&
      (status !== 'idle' || file.status === 'waiting' || file.status === null)
    ) {
      // Idle: the file may know of background work, which holds no turn open. One that names no
      // status would read as busy for as long as the session runs.
      live.set(id, { ...file, status, waitingFor, statusAt });
    }
  }
  return live;
}

/** Each live file's record: most stand unchanged between two asks. */
const records = new KeptFiles<LiveRecord | null>(readRecord);

/** Forgets the live files read (tests). */
export const forgetLive = (): void => records.clear();

/** The newest record per session id among the live session files whose process runs. */
export function readLive(): Map<string, LiveRecord> {
  return withFollowed(readLiveFiles());
}

/**
 * The record of every process that runs a session here, for the trace of a caller to its session
 * (vault/caller.ts). Two may have one session open (resumed in a second terminal): `readLive` keeps
 * the newest of them, and what the other one started would then look like no session's. A `claude`
 * in a folder of Vitrine's own is in it too, which the board's lists leave out: the trace tells
 * itself which of those the server started.
 */
export function liveProcesses(): LiveRecord[] {
  const files = liveFiles();
  const named = new Set(files.map((rec) => rec.sessionId));
  const own = [...withFollowed(new Map()).values()].filter((rec) => !named.has(rec.sessionId));
  return [...files, ...own];
}

function readLiveFiles(): Map<string, LiveRecord> {
  const live = new Map<string, LiveRecord>();
  for (const rec of liveFiles()) {
    if (isVitrineFolder(rec.cwd)) continue;
    const seen = live.get(rec.sessionId);
    // A copy: the kept one is no caller's to change.
    if (!seen || (rec.updatedAt ?? 0) > (seen.updatedAt ?? 0)) live.set(rec.sessionId, { ...rec });
  }
  return live;
}

/** The records of the live session files whose process runs, in whatever folder. */
function liveFiles(): LiveRecord[] {
  const dir = join(claudeDir(), 'sessions');
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const paths = names.map((name) => join(dir, name));
  records.keepOnly(new Set(paths));
  const live: LiveRecord[] = [];
  for (const path of paths) {
    const rec = records.get(path);
    if (rec && pidAlive(rec.pid)) live.push(rec);
  }
  return live;
}

/** Each live file's pid, as last read, with the size and time it had then. */
const pidsSeen = new Map<string, { stamp: string; pid: number | null }>();

/**
 * A cheap summary of the live session files: which there are, the size and
 * time of each, and whether each one's process still runs. Nothing is
 * parsed but a file that changed. While it stays the same, syncLive would
 * find nothing new in the files, or in what is followed here.
 */
export function liveSignature(): string {
  const own = [...followed].map(
    ([id, r]) => `${id}:${r.pid}:${r.status}:${r.statusAt}:${pidAlive(r.pid) ? 1 : 0}`,
  );
  return [filesSignature(), ...own].join('\n');
}

function filesSignature(): string {
  const dir = join(claudeDir(), 'sessions');
  let names: string[];
  try {
    names = readdirSync(dir)
      .filter((n) => n.endsWith('.json'))
      .sort();
  } catch {
    return '';
  }
  const parts: string[] = [];
  const present = new Set<string>();
  for (const name of names) {
    const path = join(dir, name);
    let stamp: string;
    try {
      const st = statSync(path);
      stamp = `${st.size}:${Math.trunc(st.mtimeMs)}`;
    } catch {
      continue;
    }
    present.add(path);
    let seen = pidsSeen.get(path);
    if (seen?.stamp !== stamp) {
      seen = { stamp, pid: readRecord(path)?.pid ?? null };
      pidsSeen.set(path, seen);
    }
    const alive = seen.pid !== null && pidAlive(seen.pid);
    parts.push(`${name}:${stamp}:${alive ? 1 : 0}`);
  }
  for (const path of pidsSeen.keys()) if (!present.has(path)) pidsSeen.delete(path);
  return parts.join('\n');
}

function liveStatus(status: string | null): SessionStatus {
  if (status === 'shell') return 'busy';
  if (status === 'busy' || status === 'waiting' || status === 'idle') return status;
  return status ? 'busy' : 'idle';
}

/** Only the fields whose value differs from the row. */
function changes(row: MirrorRow, next: Partial<MirrorRow>): Partial<MirrorRow> {
  const diff: Partial<MirrorRow> = {};
  for (const [key, value] of Object.entries(next) as [keyof MirrorRow, unknown][]) {
    if (row[key] !== value) Object.assign(diff, { [key]: value });
  }
  return diff;
}

/**
 * Removes the sessions of Vitrine's own folders that an older version stored
 * (or one that did not know the folder yet), the folder roots they left and
 * the projects nothing else uses any more.
 * Returns whether anything was removed.
 */
function forgetOwnFolders(db: Db, known: Map<string, SessionRow>): boolean {
  const projects = new Set<string>();
  let removed = false;
  for (const [id, row] of known) {
    if (!isVitrineFolder(row.cwd)) continue;
    if (row.projectId) projects.add(row.projectId);
    db.delete(t.sessions).where(eq(t.sessions.id, id)).run();
    known.delete(id);
    removed = true;
  }
  for (const root of db.select().from(t.projectRoots).all()) {
    if (!isVitrineFolder(root.path)) continue;
    projects.add(root.projectId);
    db.delete(t.projectRoots)
      .where(and(eq(t.projectRoots.host, root.host), eq(t.projectRoots.path, root.path)))
      .run();
    removed = true;
  }
  for (const id of projects) {
    const used =
      db.select({ id: t.sessions.id }).from(t.sessions).where(eq(t.sessions.projectId, id)).get() ??
      db
        .select({ id: t.projectRoots.projectId })
        .from(t.projectRoots)
        .where(eq(t.projectRoots.projectId, id))
        .get() ??
      db
        .select({ id: t.workItems.id })
        .from(t.workItems)
        .where(eq(t.workItems.projectId, id))
        .get() ??
      db
        .select({ id: t.pullRequests.id })
        .from(t.pullRequests)
        .where(eq(t.pullRequests.projectId, id))
        .get();
    if (!used) db.delete(t.projects).where(eq(t.projects.id, id)).run();
  }
  return removed;
}

/** What a live session's file makes of its row. */
function mirrored(row: MirrorRow, rec: LiveRecord): Partial<MirrorRow> {
  const name = rec.name ?? row.name;
  // A session that moved folders gets the new folder's project; otherwise
  // the project (and its name, which may differ from the folder's) stays.
  const moved = rec.cwd !== row.cwd;
  const next: Partial<MirrorRow> = {
    name,
    cwd: rec.cwd,
    project: moved || row.project === null ? deriveProject(rec.cwd) : row.project,
    status: liveStatus(rec.status),
    waitingFor: rec.waitingFor,
    pid: rec.pid,
    host: HOST,
    // The earliest start ever seen: a resumed session keeps the day it began.
    startedAt: earliest(row.startedAt, rec.startedAt),
    updatedAt: Math.max(row.updatedAt ?? 0, rec.updatedAt ?? rec.startedAt ?? 0),
    endedAt: null,
    statusAt: rec.statusAt ?? row.statusAt,
    processStartedAt: rec.startedAt ?? row.processStartedAt,
  };
  if (!row.ticket) next.ticket = deriveTicket(name, rec.cwd) ?? row.ticket;
  return next;
}

/** Whether a stored session no live file names is to be ended: one of this machine, not ended yet. */
const hasEnded = (row: MirrorRow): boolean =>
  row.status !== 'ended' && (row.host === null || row.host === HOST);

/** Whether syncLive has anything to write, read without the write lock; it may say so for nothing. */
function mirrorDiffers(db: Db, live: ReadonlyMap<string, LiveRecord>): boolean {
  const rows = db
    .select(MIRROR)
    .from(t.sessions)
    .where(
      or(
        isNull(t.sessions.status),
        ne(t.sessions.status, 'ended'),
        inArray(t.sessions.id, [...live.keys()]),
      ),
    )
    .all();
  const starts = startsKept(db, [...live.keys()]);
  let found = 0;
  for (const row of rows) {
    const rec = live.get(row.id);
    if (rec) found++;
    if (rec?.cwd && !starts.has(row.id)) return true;
    if (rec ? Object.keys(changes(row, mirrored(row, rec))).length > 0 : hasEnded(row)) return true;
  }
  if (found < live.size) return true;
  // The ticket a session was started for, kept until now (src/core/tickets/start-ticket.ts).
  if (startTicketsDue(db)) return true;
  // What forgetOwnFolders removes.
  const folders = db.selectDistinct({ path: t.sessions.cwd }).from(t.sessions).all();
  const roots = db.select({ path: t.projectRoots.path }).from(t.projectRoots).all();
  return [...folders, ...roots].some(({ path }) => isVitrineFolder(path));
}

/** The live sessions without the copies that answer an Ask (src/core/asks.ts): never the board's. */
function withoutAsks(db: Db, live: Map<string, LiveRecord>): Map<string, LiveRecord> {
  if (live.size === 0) return live;
  const asks = db
    .select({ id: t.sessionAsks.id })
    .from(t.sessionAsks)
    .where(inArray(t.sessionAsks.id, [...live.keys()]))
    .all();
  for (const { id } of asks) live.delete(id);
  // One that has moved away, resumed here by hand, or one that has not arrived yet (moves.ts).
  for (const id of leftOut(db)) live.delete(id);
  return live;
}

/**
 * Brings the store in line with the live session files. Writes only what
 * differs and returns whether anything changed.
 */
export function syncLive(db: Db): boolean {
  const live = withoutAsks(db, readLive());
  // The server asks after every write of another process, and nearly always nothing differs:
  // found out without the write lock, which would hold up the other writers, or wait for one.
  if (!mirrorDiffers(db, live)) return false;
  const ts = nowMs();
  let changed = false;
  atomic(db, () => {
    // Read under the write lock: another writer (the server and a command both sync) may have
    // added a session since this one last looked, and inserting it again would fail.
    const known = new Map(
      db
        .select()
        .from(t.sessions)
        .all()
        .map((row) => [row.id, row]),
    );
    changed = forgetOwnFolders(db, known);
    const starts = startsKept(db, [...live.keys()]);
    for (const [id, rec] of live) {
      const row = known.get(id);
      if (row && !starts.has(id)) keepStart(db, id, rec.cwd);
      if (!row) {
        // Removed for good: back only once its transcript is written again (resumed).
        if (staysRemoved(db, id, transcriptWrittenAt(id, rec.cwd), rec.cwd)) continue;
        db.insert(t.sessions)
          .values({
            id,
            name: rec.name,
            cwd: rec.cwd,
            project: deriveProject(rec.cwd),
            ticket: deriveTicket(rec.name, rec.cwd),
            status: liveStatus(rec.status),
            waitingFor: rec.waitingFor,
            pid: rec.pid,
            host: HOST,
            // The process may be a resume: its transcript knows when the session began.
            startedAt: earliest(rec.startedAt, transcriptStart(db, id)),
            updatedAt: rec.updatedAt ?? rec.startedAt,
            statusAt: rec.statusAt,
            processStartedAt: rec.startedAt,
          })
          .run();
        syncSession(db, id);
        keepStart(db, id, rec.cwd);
        changed = true;
        continue;
      }
      const diff = changes(row, mirrored(row, rec));
      if (Object.keys(diff).length === 0) continue;
      db.update(t.sessions).set(diff).where(eq(t.sessions.id, id)).run();
      if (diff.cwd !== undefined || diff.ticket !== undefined || diff.project !== undefined) {
        syncSession(db, id);
      }
      changed = true;
    }
    for (const [id, row] of known) {
      if (live.has(id) || !hasEnded(row)) continue;
      db.update(t.sessions)
        .set({
          status: 'ended',
          waitingFor: null,
          endedAt: ts,
          statusAt: ts,
          processStartedAt: null,
        })
        .where(eq(t.sessions.id, id))
        .run();
      changed = true;
    }
    if (giveStartTickets(db, ts).length > 0) changed = true;
  });
  return changed;
}

interface TranscriptInfo {
  cwd: string | null;
  title: string | null;
  started: number | null;
  branch: string | null;
}

/** A cheap read of a transcript's head: cwd, first timestamp, branch and title. */
function scanTranscript(path: string, maxBytes = 3 << 20): TranscriptInfo {
  const info: TranscriptInfo = { cwd: null, title: null, started: null, branch: null };
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return info;
  }
  const buffer = Buffer.alloc(1 << 16);
  const decoder = new TextDecoder();
  let pending = '';
  let read = 0;
  const take = (line: string): boolean => {
    if (line.includes('"ai-title"') || line.includes('"custom-title"') || line.includes('"cwd"')) {
      let rec: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(line);
        if (parsed && typeof parsed === 'object') rec = parsed as Record<string, unknown>;
      } catch {}
      if (rec.type === 'ai-title' || rec.type === 'custom-title') {
        info.title = str(rec.customTitle) || str(rec.aiTitle) || info.title;
      }
      const cwd = str(rec.cwd);
      if (cwd && !info.cwd) {
        info.cwd = cwd;
        info.branch = str(rec.gitBranch);
        const stamp = str(rec.timestamp);
        const ms = stamp ? Date.parse(`${stamp.slice(0, 19)}Z`) : Number.NaN;
        if (Number.isFinite(ms)) info.started = ms;
      }
    }
    return Boolean(info.cwd && info.title);
  };
  try {
    for (let n = readSync(fd, buffer); n > 0; n = readSync(fd, buffer)) {
      read += n;
      pending += decoder.decode(buffer.subarray(0, n), { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      if (lines.some(take) || read > maxBytes) return info;
    }
    if (pending) take(pending);
  } catch {
    // a transcript that cannot be read adds what was found so far
  } finally {
    closeSync(fd);
  }
  return info;
}

/**
 * Adds past sessions from transcripts, skipping files already read, and fills
 * in what known sessions lack. Returns how many were added.
 */
export function importHistory(
  db: Db,
  { days = 30, log }: { days?: number; log?: (line: string) => void } = {},
): number {
  const cutoff = Date.now() / 1000 - days * 86400;
  const seen = new Map(
    db
      .select()
      .from(t.historyFiles)
      .all()
      .map((r) => [r.path, `${r.mtime}:${r.size}`]),
  );
  const root = join(claudeDir(), 'projects');
  const paths: string[] = [];
  if (existsSync(root)) {
    for (const project of readdirSync(root)) {
      try {
        for (const name of readdirSync(join(root, project))) {
          if (name.endsWith('.jsonl')) paths.push(join(root, project, name));
        }
      } catch {
        // not a folder
      }
    }
  }
  let added = 0;
  atomic(db, () => {
    const elsewhere = leftOut(db);
    for (const path of paths) {
      let mtime: number;
      let size: number;
      try {
        const st = statSync(path);
        mtime = st.mtimeMs / 1000;
        size = st.size;
      } catch {
        continue;
      }
      if (mtime < cutoff || seen.get(path) === `${Math.trunc(mtime)}:${size}`) continue;
      const id = basename(path, extname(path));
      // Its transcript stays when a session moves away: it counts where the session is.
      if (elsewhere.has(id)) continue;
      const info = scanTranscript(path);
      const record = { path, mtime: Math.trunc(mtime), size };
      db.insert(t.historyFiles)
        .values(record)
        .onConflictDoUpdate({ target: t.historyFiles.path, set: record })
        .run();
      if (!info.cwd || info.cwd.includes('/scratchpad') || isVitrineFolder(info.cwd)) continue;
      const mtimeMs = Math.trunc(mtime * 1000);
      const row = db.select().from(t.sessions).where(eq(t.sessions.id, id)).get();
      if (row) {
        const fill = changesToFill(row, info);
        if (fill) db.update(t.sessions).set(fill).where(eq(t.sessions.id, id)).run();
        continue;
      }
      // Removed for good: back only once its transcript is written after the removal (resumed).
      if (staysRemoved(db, id, mtimeMs, info.cwd)) continue;
      db.insert(t.sessions)
        .values({
          id,
          name: info.title,
          cwd: info.cwd,
          project: deriveProject(info.cwd),
          ticket: deriveTicket(info.title, info.cwd),
          status: 'ended',
          host: HOST,
          branch: info.branch,
          startedAt: info.started ?? mtimeMs,
          updatedAt: mtimeMs,
          endedAt: mtimeMs,
        })
        .run();
      syncSession(db, id);
      added++;
      log?.(`${id.slice(0, 8)}  ${info.title ?? info.cwd}`);
    }
  });
  return added;
}

/** What a transcript adds to a known session: a missing name and branch, an earlier start. */
function changesToFill(row: SessionRow, info: TranscriptInfo): Partial<SessionRow> | null {
  const fill: Partial<SessionRow> = {};
  if (row.name === null && info.title !== null) fill.name = info.title;
  if (row.branch === null && info.branch !== null) fill.branch = info.branch;
  if (info.started !== null && (row.startedAt === null || info.started < row.startedAt)) {
    fill.startedAt = info.started;
  }
  return Object.keys(fill).length > 0 ? fill : null;
}
