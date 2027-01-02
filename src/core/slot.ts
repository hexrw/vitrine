// The heavy slot: a limited number of heavy processes at a time on this machine (one unless the
// count says more, src/core/slot-count.ts), across every Claude Code session. A session holds a
// slot while it runs a dev server, an end-to-end run, a test run, a build or an install
// (src/core/slot-config.ts says which commands those are); once every slot is held, the others
// wait their turn in one queue. Subagents run under their session's id, so they share its hold.
//
// State lives in <data>/slot/slot.db, a small SQLite file of its own: the PreToolUse hook, the
// `vitrine slot` commands and the web server all read and write it, with or without a server
// running. Every change is one IMMEDIATE transaction, so two processes never both see a slot
// free and both take it. A file that is not a database is moved aside and started afresh.
// Version 1 of the file had one hold (`hold`, `runs`); version 2 keeps every hold (`holds`,
// `hold_runs`) and shows slot 1 under the old names, so an older build still reads and writes it.
// Version 3 notes when each waiter last asked.
//
// What a hold's heavy commands started is recorded, never guessed from a name: when the hook
// lets a heavy command through it records the command, and the next pass of the reaper (or a
// release) looks for the shell Claude Code started for it, a child of that session's claude
// process, leading a process group of its own, started after the hook, its command line holding
// the command. That group is the command's. Only recorded groups are ever stopped, and only
// while a process recorded in them (pid and start time) is still alive in them, so a group id
// that came free and was reused is never touched.
//
// The reaper ends a hold that is not kept when it reached its cap (3 h), when its session's
// claude process is gone, when its dev server used no CPU for 15 minutes, or when nothing heavy
// ran for 5 minutes; each hold by its own rules. The web server runs it every 30 s; the hook and
// the commands run it too when it is due, so a slot never stays held because no server runs.
import { Database } from 'bun:sqlite';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { strainAdvice } from '../shared/load-words.ts';
import type { MachineLoad, SlotCount } from '../shared/types.ts';
import { lastLoad } from './load-file.ts';
import { claudeDir, homeDir } from './paths.ts';
import { rest } from './rest.ts';
import { runCommand } from './run.ts';
import {
  type Heavy,
  readConfig,
  type SlotConfig,
  type SlotKindId,
  type SlotLimits,
  slotDir,
} from './slot-config.ts';
import { type MachineFacts, machine, slotCount } from './slot-count.ts';
import { mayStartByItself, type StartHold } from './start-gate.ts';

/** History kept for the page: the last day. */
export const HISTORY_MS = 24 * 3600_000;
/** A note for a session whose hold the reaper ended, told on its next request, kept this long. */
const NOTICE_MS = 6 * 3600_000;
/** How often a pass of the reaper runs at most, unless asked for (status, the server's timer). */
export const REAP_EVERY_MS = 30_000;
/** A heavy command whose shell was never found stops being looked for after this long. */
const SETTLE_MS = 10 * 60_000;
/** A dev server using more than this share of one core between two passes is serving. */
const CPU_ACTIVE = 0.01;
/** `keep forever`: this far ahead. */
const FOREVER_MS = 100 * 365 * 86_400_000;
/**
 * A waiter that did not ask for this long, of the time somebody looked at the queue, is dropped:
 * it asks every 2 s, so it lives and no longer does, and would keep the slot from those behind it.
 */
export const SILENT_MS = 30_000;
/** The most one look at the queue adds to that time, however long ago the last one was. */
const LOOK_MS = 10_000;
/** How long a stopped group gets after SIGTERM before SIGKILL. */
const STOP_GRACE_MS = 3000;

// ------------------------------------------------------------------ processes

export interface Proc {
  pid: number;
  ppid: number;
  pgid: number;
  /** When it started, in ms, to the second (ps's lstart). */
  start: number;
  /** CPU time used, in seconds. */
  cpu: number;
  command: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** ps's lstart ("Mon Dec  7 12:59:01 2026", local time) in ms; NaN when it is not one. */
export function parseStart(text: string): number {
  const m = /^\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})$/.exec(text.trim());
  if (!m) return Number.NaN;
  const month = MONTHS.indexOf(m[1] ?? '');
  if (month < 0) return Number.NaN;
  return new Date(
    Number(m[6]),
    month,
    Number(m[2]),
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
  ).getTime();
}

/** ps's time ("1:02.50", "01:02:03", "2-01:02:03") in seconds. */
export function parseCpu(text: string): number {
  let rest = text;
  let days = 0;
  const dash = rest.indexOf('-');
  if (dash > 0) {
    days = Number(rest.slice(0, dash));
    rest = rest.slice(dash + 1);
  }
  let total = 0;
  for (const part of rest.split(':')) total = total * 60 + Number(part);
  return Number.isFinite(total) ? total + days * 86_400 : 0;
}

const PS_LINE =
  /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+[\d:]{8}\s+\d{4})\s+(\S+)\s(.*)$/;

export function parsePs(out: string): Proc[] {
  const procs: Proc[] = [];
  for (const line of out.split('\n')) {
    const m = PS_LINE.exec(line);
    if (!m) continue;
    const start = parseStart(m[4] ?? '');
    if (Number.isNaN(start)) continue;
    procs.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      pgid: Number(m[3]),
      start,
      cpu: parseCpu(m[5] ?? '0'),
      command: m[6] ?? '',
    });
  }
  return procs;
}

/** Every process on the machine, from one `ps`; null when ps cannot be run. */
export async function listProcesses(): Promise<Proc[] | null> {
  const ran = await runCommand(['ps', '-axww', '-o', 'pid=,ppid=,pgid=,lstart=,time=,command='], {
    timeoutMs: 5000,
    env: { ...process.env, LC_ALL: 'C' },
  });
  return ran.code === 0 ? parsePs(ran.out) : null;
}

export function pidAlive(pid: number | null): boolean {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The machine as the slot sees it; tests give their own clock. */
export interface SlotDeps {
  now(): number;
  processes(): Promise<Proc[] | null>;
  alive(pid: number | null): boolean;
  /** A signal to a process, or to a process group when `target` is negative. */
  signal(target: number, signal: 'SIGTERM' | 'SIGKILL'): void;
  sleep(ms: number): Promise<void>;
  /** What the machine has, for the automatic count; without it, `auto` gives one slot. */
  machine?(): Promise<MachineFacts | null>;
  /** Why no session may be given a slot it does not hold (src/core/start-gate.ts); null: it may. */
  gate?(): StartHold | null;
  /** This machine's load as last read, for the advice a session gets; null: not known. */
  load?(): MachineLoad | null;
}

/** Now, or the fixed time a test gives in $VITRINE_SLOT_NOW (ms). */
export function clock(): number {
  const fixed = Number(process.env.VITRINE_SLOT_NOW);
  return Number.isFinite(fixed) && fixed > 0 ? fixed : Date.now();
}

export const systemDeps = (): SlotDeps => ({
  now: clock,
  processes: listProcesses,
  alive: pidAlive,
  signal: (target, signal) => {
    try {
      process.kill(target, signal);
    } catch {
      // gone already
    }
  },
  sleep: (ms) => Bun.sleep(ms),
  machine,
  gate: () => mayStartByItself('slot'),
  load: () => lastLoad(),
});

/** The same for a command, which waits for nothing else while what it stopped ends (rest.ts). */
export const commandDeps = (): SlotDeps => ({ ...systemDeps(), sleep: rest });

// ------------------------------------------------------------------- sessions

/** A Claude Code session (or a person's shell) asking for the slot. */
export interface Who {
  session: string;
  /** What messages call it until the page puts Vitrine's name on it: Claude's name, else its folder. */
  label: string;
  cwd: string | null;
  /** The process whose end ends the hold: the session's claude, else the shell that asked. */
  pid: number | null;
}

/** The claude process of a session and its name, from Claude Code's live session files. */
export function claudeProcess(session: string): { pid: number; name: string | null } | null {
  const dir = join(claudeDir(), 'sessions');
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return null;
  }
  for (const name of names) {
    try {
      const rec = JSON.parse(readFileSync(join(dir, name), 'utf8')) as Record<string, unknown>;
      if (rec.sessionId !== session) continue;
      const pid = typeof rec.pid === 'number' ? rec.pid : Number(rec.pid);
      if (!pidAlive(pid)) continue;
      return { pid, name: typeof rec.name === 'string' && rec.name ? rec.name : null };
    } catch {
      // a file being written: the next one
    }
  }
  return null;
}

const folderName = (cwd: string | null) => (cwd ? basename(cwd.replace(/\/+$/, '')) || cwd : '');

/** Who a Claude session is: its claude process from its live file, named as Claude names it. */
export function whoIs(session: string, cwd: string | null, fallbackPid: number | null): Who {
  const claude = claudeProcess(session);
  return {
    session,
    label: claude?.name || folderName(cwd) || session.slice(0, 8),
    cwd,
    pid: claude?.pid ?? fallbackPid,
  };
}

// ---------------------------------------------------------------------- state

export interface Member {
  pid: number;
  start: number;
}

export interface Run {
  id: number;
  /** The slot of the hold it belongs to. */
  slot: number;
  kind: SlotKindId | null;
  command: string;
  at: number;
  /** The process group recorded as this command's; null until found. */
  pgid: number | null;
  leaderStart: number | null;
  /** The group's processes at the last pass. */
  members: Member[];
  /** No longer looked for: found and gone, or never found. */
  settled: boolean;
}

export interface Hold extends Who {
  /** Which of the slots, from 1. */
  slot: number;
  kind: SlotKindId | null;
  phrase: string;
  command: string;
  acquiredAt: number;
  lastActive: number;
  /** Kept until then (ms); 0 when not kept. */
  keepUntil: number;
  cpu: number | null;
  cpuAt: number | null;
}

export interface Waiter extends Who {
  id: number;
  since: number;
  /** When it last asked, in watched time (`Slot.#watched`); null: an older build's, which never says. */
  seen: number | null;
}

export type SlotEventKind =
  | 'granted'
  | 'refused'
  | 'waiting'
  | 'dropped'
  | 'released'
  | 'reaped'
  | 'kept'
  | 'unkept';

export interface SlotEvent {
  id: number;
  at: number;
  what: SlotEventKind;
  session: string | null;
  label: string | null;
  detail: string | null;
}

export interface SlotState {
  /** The first hold (the lowest slot); null when none. */
  hold: Hold | null;
  /** Every hold, by slot. */
  holds: Hold[];
  /** The runs of every hold. */
  runs: Run[];
  queue: Waiter[];
  events: SlotEvent[];
}

/** Version 1: one hold. Made as it was, then upgraded, so every file takes the same path. */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS hold (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  session TEXT NOT NULL, label TEXT NOT NULL, cwd TEXT, pid INTEGER,
  kind TEXT, phrase TEXT NOT NULL, command TEXT NOT NULL,
  acquired_at INTEGER NOT NULL, last_active INTEGER NOT NULL,
  keep_until INTEGER NOT NULL DEFAULT 0, cpu REAL, cpu_at INTEGER
);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT, command TEXT NOT NULL, at INTEGER NOT NULL,
  pgid INTEGER, leader_start INTEGER, members TEXT NOT NULL DEFAULT '[]',
  settled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS waiters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session TEXT NOT NULL, label TEXT NOT NULL, cwd TEXT, pid INTEGER, since INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL, what TEXT NOT NULL, session TEXT, label TEXT, detail TEXT
);
CREATE INDEX IF NOT EXISTS events_at ON events (at);
CREATE TABLE IF NOT EXISTS notices (session TEXT PRIMARY KEY, at INTEGER NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const HOLD_COLUMNS =
  'session, label, cwd, pid, kind, phrase, command, acquired_at, last_active, keep_until, cpu, cpu_at';
const RUN_COLUMNS = 'kind, command, at, pgid, leader_start, members, settled';

/**
 * Version 2: a hold per slot (`holds`, keyed by its slot from 1, one per session) and their runs
 * (`hold_runs`, by slot). The one hold of version 1 becomes slot 1's, its runs with it, so a hold
 * running through the upgrade carries on. Under the old names, `hold` and `runs` become views of
 * slot 1 whose writes go to it: a build of version 1 (a hook still running the previous binary
 * during a deploy) reads and changes slot 1 as if it were the only slot, and leaves the others
 * alone.
 */
const UPGRADE_2 = `
CREATE TABLE holds (
  slot INTEGER PRIMARY KEY CHECK (slot >= 1),
  session TEXT NOT NULL UNIQUE, label TEXT NOT NULL, cwd TEXT, pid INTEGER,
  kind TEXT, phrase TEXT NOT NULL, command TEXT NOT NULL,
  acquired_at INTEGER NOT NULL, last_active INTEGER NOT NULL,
  keep_until INTEGER NOT NULL DEFAULT 0, cpu REAL, cpu_at INTEGER
);
CREATE TABLE hold_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slot INTEGER NOT NULL,
  kind TEXT, command TEXT NOT NULL, at INTEGER NOT NULL,
  pgid INTEGER, leader_start INTEGER, members TEXT NOT NULL DEFAULT '[]',
  settled INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX hold_runs_slot ON hold_runs (slot);
INSERT INTO holds (slot, ${HOLD_COLUMNS}) SELECT 1, ${HOLD_COLUMNS} FROM hold;
INSERT INTO hold_runs (id, slot, ${RUN_COLUMNS}) SELECT id, 1, ${RUN_COLUMNS} FROM runs;
DROP TABLE hold;
DROP TABLE runs;
CREATE VIEW hold AS SELECT slot AS id, ${HOLD_COLUMNS} FROM holds WHERE slot = 1;
CREATE VIEW runs AS SELECT id, ${RUN_COLUMNS} FROM hold_runs WHERE slot = 1;
CREATE TRIGGER hold_insert INSTEAD OF INSERT ON hold BEGIN
  UPDATE hold_runs SET slot = 1
    WHERE slot IN (SELECT slot FROM holds WHERE session = NEW.session AND slot <> 1);
  DELETE FROM holds WHERE session = NEW.session AND slot <> 1;
  INSERT OR REPLACE INTO holds (slot, ${HOLD_COLUMNS}) VALUES (1, NEW.session, NEW.label,
    NEW.cwd, NEW.pid, NEW.kind, NEW.phrase, NEW.command, NEW.acquired_at, NEW.last_active,
    COALESCE(NEW.keep_until, 0), NEW.cpu, NEW.cpu_at);
END;
CREATE TRIGGER hold_update INSTEAD OF UPDATE ON hold BEGIN
  UPDATE holds SET session = NEW.session, label = NEW.label, cwd = NEW.cwd, pid = NEW.pid,
    kind = NEW.kind, phrase = NEW.phrase, command = NEW.command, acquired_at = NEW.acquired_at,
    last_active = NEW.last_active, keep_until = NEW.keep_until, cpu = NEW.cpu,
    cpu_at = NEW.cpu_at
  WHERE slot = OLD.id;
END;
CREATE TRIGGER hold_delete INSTEAD OF DELETE ON hold BEGIN
  DELETE FROM holds WHERE slot = OLD.id;
END;
CREATE TRIGGER runs_insert INSTEAD OF INSERT ON runs BEGIN
  INSERT INTO hold_runs (id, slot, ${RUN_COLUMNS}) VALUES (NEW.id, 1, NEW.kind, NEW.command,
    NEW.at, NEW.pgid, NEW.leader_start, COALESCE(NEW.members, '[]'), COALESCE(NEW.settled, 0));
END;
CREATE TRIGGER runs_update INSTEAD OF UPDATE ON runs BEGIN
  UPDATE hold_runs SET kind = NEW.kind, command = NEW.command, at = NEW.at, pgid = NEW.pgid,
    leader_start = NEW.leader_start, members = NEW.members, settled = NEW.settled
  WHERE id = OLD.id;
END;
CREATE TRIGGER runs_delete INSTEAD OF DELETE ON runs BEGIN
  DELETE FROM hold_runs WHERE id = OLD.id;
END;
`;

/**
 * Version 3: when each waiter last asked. A waiter an older build adds has none, and that build
 * never queues again one that was dropped, so such a waiter goes only with its process.
 */
const UPGRADE_3 = 'ALTER TABLE waiters ADD COLUMN seen INTEGER;';

/** A line in <data>/hooks/errors.log, where the hooks' failures go. */
export function logSlotError(what: string, error: unknown): void {
  try {
    const dir = join(homeDir(), 'hooks');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'errors.log');
    if (existsSync(file) && statSync(file).size > 256_000) return;
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    appendFileSync(file, `${new Date().toISOString()} slot ${what}: ${message}\n`);
  } catch {
    // nowhere to say it
  }
}

const corrupt = (error: unknown) =>
  error instanceof Error &&
  /not a database|malformed|SQLITE_NOTADB|SQLITE_CORRUPT|file is encrypted/i.test(
    `${error.message} ${(error as { code?: string }).code ?? ''}`,
  );

export const VERSION = 3;
const version = (db: Database) =>
  Number((db.query('PRAGMA user_version').get() as Row | null)?.user_version ?? 0);

const BUSY_MS = 5000;

/**
 * Turns a new file to WAL. SQLite does not wait here, whatever `busy_timeout` says: several
 * commands that open the slot for the first time at once would fail but one, so each tries again.
 */
function toWal(db: Database): void {
  const until = Date.now() + BUSY_MS;
  for (;;) {
    try {
      db.exec('PRAGMA journal_mode = WAL');
      return;
    } catch (error) {
      const busy = String((error as { code?: string }).code).startsWith('SQLITE_BUSY');
      if (!busy || Date.now() >= until) throw error;
      Bun.sleepSync(10);
    }
  }
}

function init(path: string): Database {
  const db = new Database(path, { create: true });
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`);
    if (version(db) < VERSION) {
      toWal(db);
      db.transaction(() => {
        const was = version(db);
        if (was >= VERSION) return;
        if (was < 1) db.exec(SCHEMA);
        if (was < 2) db.exec(UPGRADE_2);
        if (was < 3) db.exec(UPGRADE_3);
        db.exec(`PRAGMA user_version = ${VERSION}`);
      }).immediate();
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** The state database; one that is not a database is moved aside (and said in the log). */
export function openSlotDb(dir = slotDir()): Database {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'slot.db');
  try {
    return init(path);
  } catch (error) {
    if (!corrupt(error)) throw error;
    const aside = `${path}.corrupt-${Date.now()}`;
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(path + suffix)) renameSync(path + suffix, aside + suffix);
    }
    logSlotError(
      'state',
      `${path} was not readable (${(error as Error).message}); moved to ${aside}`,
    );
    return init(path);
  }
}

type Row = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function members(raw: unknown): Member[] {
  try {
    const list: unknown = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(list)
      ? list.filter(
          (m): m is Member =>
            !!m &&
            typeof m === 'object' &&
            typeof m.pid === 'number' &&
            typeof m.start === 'number',
        )
      : [];
  } catch {
    return [];
  }
}

const toHold = (r: Row): Hold => ({
  slot: Number(r.slot),
  session: String(r.session),
  label: String(r.label),
  cwd: text(r.cwd),
  pid: num(r.pid),
  kind: text(r.kind) as SlotKindId | null,
  phrase: String(r.phrase),
  command: String(r.command),
  acquiredAt: Number(r.acquired_at),
  lastActive: Number(r.last_active),
  keepUntil: Number(r.keep_until ?? 0),
  cpu: num(r.cpu),
  cpuAt: num(r.cpu_at),
});

const toRun = (r: Row): Run => ({
  id: Number(r.id),
  slot: Number(r.slot),
  kind: text(r.kind) as SlotKindId | null,
  command: String(r.command),
  at: Number(r.at),
  pgid: num(r.pgid),
  leaderStart: num(r.leader_start),
  members: members(r.members),
  settled: Boolean(r.settled),
});

const toWaiter = (r: Row): Waiter => ({
  id: Number(r.id),
  session: String(r.session),
  label: String(r.label),
  cwd: text(r.cwd),
  pid: num(r.pid),
  since: Number(r.since),
  seen: num(r.seen),
});

const toEvent = (r: Row): SlotEvent => ({
  id: Number(r.id),
  at: Number(r.at),
  what: String(r.what) as SlotEventKind,
  session: text(r.session),
  label: text(r.label),
  detail: text(r.detail),
});

// ------------------------------------------------------------------- wording

/** 45s, 12m, 3h05m. */
export function span(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 90) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}

export const clockTime = (ms: number) =>
  new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export const keptForever = (hold: Hold, now: number) =>
  hold.keepUntil > now + 10 * 365 * 86_400_000;

/** How many processes are recorded alive for the hold, as of the last pass. */
export const recordedCount = (runs: readonly Run[]) =>
  runs.reduce((n, r) => n + r.members.length, 0);

/** The runs of one hold. */
export const runsOf = (runs: readonly Run[], hold: Pick<Hold, 'slot'>) =>
  runs.filter((r) => r.slot === hold.slot);

/** 1st, 2nd, 3rd, 4th, 11th, 21st. */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

/** "held by api (session 1a2b3c4d) for 12m, 3 processes recorded, kept until 14:30". */
export function describeHold(hold: Hold | null, runs: readonly Run[], now: number): string {
  if (!hold) return 'free';
  let out = `held by ${hold.label} (session ${hold.session.slice(0, 8)}) for ${span(now - hold.acquiredAt)}`;
  const live = recordedCount(runs);
  if (live > 0) out += `, ${live} process${live === 1 ? '' : 'es'} recorded`;
  if (runs.some((r) => r.kind === 'server' && r.members.length > 0)) {
    out += `, dev server up, last active ${span(now - hold.lastActive)} ago`;
  }
  if (hold.keepUntil > now) {
    out += keptForever(hold, now)
      ? ', kept until released'
      : `, kept until ${clockTime(hold.keepUntil)}`;
  }
  return out;
}

/** "by api (session 1a2b3c4d) for 12m; by web (session 5e6f7a8b) for 3m, kept until 14:30". */
export const describeEach = (holds: readonly Hold[], runs: readonly Run[], now: number) =>
  holds.map((h) => describeHold(h, runsOf(runs, h), now).replace(/^held /, '')).join('; ');

/**
 * The holds in a line. One slot: as `describeHold` says it ("held by api (session ...) for 12m").
 * More: "2 of 3 held: by api (session ...) for 12m; by web (session ...) for 3m".
 */
export function describeSlots(
  holds: readonly Hold[],
  runs: readonly Run[],
  count: number,
  now: number,
): string {
  const [first] = holds;
  if (!first) return count <= 1 ? 'free' : `free (${count} slots)`;
  if (count <= 1 && holds.length === 1) return describeHold(first, runsOf(runs, first), now);
  return `${holds.length} of ${count} held: ${describeEach(holds, runs, now)}`;
}

/**
 * Why a session that asked was refused, after "Vitrine says": every slot held (by whom), more
 * held than the count allows (it was lowered), or a slot free that goes to a session waiting.
 */
export function refusalState(
  holds: readonly Hold[],
  runs: readonly Run[],
  count: number,
  now: number,
): string {
  const free = count - holds.length;
  if (free > 0) {
    return count <= 1
      ? 'the slot is about to go to the next session waiting'
      : `${free} of the ${count} ${free === 1 ? 'is free but goes' : 'are free but go'} to the sessions waiting ahead`;
  }
  const [first] = holds;
  if (count <= 1 && first && holds.length === 1) {
    return `the slot is ${describeHold(first, runsOf(runs, first), now)}`;
  }
  const each = describeEach(holds, runs, now);
  return holds.length > count
    ? `${holds.length} sessions hold one, more than the ${count} allowed now: ${each}`
    : `all ${count} are held: ${each}`;
}

/** What the holder is told about its hold: release it, the reaper's limits, keep. */
export function holdHint(limits: SlotLimits): string {
  return (
    'Release it with `vitrine slot release` as soon as the dev server or tests are no longer ' +
    'needed; that stops what Vitrine recorded for this hold. Start a dev server with ' +
    'run_in_background: true, so Vitrine can record and stop it. A dev server idle for ' +
    `${limits.idleServerMinutes}m is stopped, a hold with nothing heavy running ends after ` +
    `${limits.idleEmptyMinutes}m, and any hold ends after ${span(limits.capMinutes * 60_000)}. ` +
    'If the owner asks to keep the server running, or wants to look at or click through ' +
    'something on it, run `vitrine slot keep` first (`vitrine slot keep 240` for four hours, ' +
    '`vitrine slot keep forever` until released) and `vitrine slot unkeep` when they are done. ' +
    'Subagents share this hold and never release it.'
  );
}

/** What a session that got a slot from the hook is told. */
export function grantText(phrase: string, limits: SlotLimits, note: string, count = 1): string {
  const which =
    count <= 1
      ? 'the heavy slot (one heavy process at a time on this machine)'
      : `one of the heavy slots (${count} heavy processes at a time on this machine)`;
  return `Vitrine: this session now holds ${which}, because this starts ${phrase}.${note} ${holdHint(limits)}`;
}

/** Where a refused session stands in the queue. */
export interface Place {
  /** Sessions waiting ahead of it. */
  ahead: number;
  /** It waits already (`vitrine slot acquire` runs for it). */
  queued: boolean;
}

/**
 * What a session refused a slot is told: the count, who holds (`says`, from refusalState), its
 * place in the queue, what to run.
 */
export function refusalText(
  phrase: string,
  says: string,
  place: Place,
  note: string,
  count = 1,
): string {
  const where = place.queued
    ? ` This session is ${ordinal(place.ahead + 1)} in the queue.`
    : place.ahead > 0
      ? ` ${place.ahead} session${place.ahead === 1 ? ' is' : 's are'} already waiting; this session would be ${ordinal(place.ahead + 1)}.`
      : ' Nobody is waiting; this session would be 1st in the queue.';
  const needs =
    count <= 1
      ? `which needs this machine's one heavy slot, and Vitrine says ${says}`
      : `which needs one of this machine's ${count} heavy slots, and Vitrine says ${says}`;
  return (
    `This starts ${phrase}, ${needs}.${where}${note} Wait for ${count <= 1 ? 'it' : 'one'}: ` +
    'run `vitrine slot acquire` with run_in_background: true, carry on with anything light, ' +
    'and rerun this command once that background command exits. Do not skip or replace the ' +
    'command, and do not start it another way. Only if this command starts nothing heavy (a ' +
    'false match), rerun it with `VITRINE_SLOT=light ` in front.'
  );
}

const endedNote = (reason: string, at: number) =>
  `this session's earlier hold of the heavy slot was ended at ${clockTime(at)} because ` +
  `${reason}; Vitrine stopped what it had recorded for it.`;

// ------------------------------------------------------------------- the slot

export type Request =
  | { outcome: 'held' }
  | { outcome: 'granted'; text: string }
  | { outcome: 'refused'; text: string };

export type Take = 'held' | 'granted' | 'waiting';

/** Why a free slot is given to nobody: this machine is under load. */
export const gateState = (hold: StartHold, count: number): string =>
  `${count <= 1 ? 'the slot is' : 'they are'} given to nobody new for now: ${hold.words}`;

/** A person's own shell (`vitrine slot acquire` typed in a terminal): nothing holds it back. */
const byHand = (who: Who) => who.session.startsWith('manual-');

export interface Released {
  /** False when no hold was released: none, or not this session's and not forced. */
  released: boolean;
  /** The first hold released; when none: the first hold there is, or null. */
  holder: Hold | null;
  /** Every hold released. */
  holders: Hold[];
  stopped: number[];
}

/**
 * Which hold: a session's (`orOnly`: else the only hold there is, as `vitrine slot keep` from
 * another session always did), every hold (`all`, a forced release), or null: the first.
 */
export type Which = { session: string; orOnly?: boolean } | { all: true } | null;

/**
 * A text as macOS's ps prints it under LC_ALL=C: a line's end is `\012`, a tab `\011`, a byte
 * past ASCII `M-b` or `M-^@` (vis(3)). Printable ASCII stands as it is.
 */
function asPsPrints(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  let out = '';
  for (const byte of Buffer.from(text)) {
    const low = byte & 0x7f;
    if (byte >= 0x20 && byte < 0x7f) out += String.fromCharCode(byte);
    else if (byte === 9 || byte === 10 || low === 0x20) {
      out += `\\${byte.toString(8).padStart(3, '0')}`;
    } else {
      if (byte > 0x7f) out += 'M';
      if (low === 0x7f) out += '^?';
      else if (low < 0x20) out += `^${String.fromCharCode(low + 0x40)}`;
      else out += `-${String.fromCharCode(low)}`;
    }
  }
  return out;
}

/** Whether `line` holds `text` as Linux's ps prints it: any one character for each such byte. */
function holdsMasked(line: string, text: string): boolean {
  const bytes = Buffer.from(text).toString('latin1');
  const parts = [...bytes.matchAll(/[\x20-\x7e]+/g)];
  const [first] = parts;
  if (!first || parts.length === 1) return false;
  for (let at = line.indexOf(first[0]); at >= 0; at = line.indexOf(first[0], at + 1)) {
    if (parts.every((part) => line.startsWith(part[0], at + part.index - first.index))) return true;
  }
  return false;
}

/**
 * Whether a shell Claude Code started for a heavy command is that command: its command line, as ps
 * prints it, holds the command as Claude Code passes it (`eval '<command>'`, single quotes escaped)
 * or ends with it as it is. A command of several lines or with a letter past ASCII is printed in
 * other characters than it was written in.
 */
export function holdsCommand(commandLine: string, command: string): boolean {
  const text = command.trim();
  if (!text) return false;
  const line = commandLine.trimEnd();
  if (line.endsWith(` ${asPsPrints(text)}`)) return true;
  return [`'"'"'`, `'\\''`].some((quote) => {
    const quoted = `'${text.replaceAll("'", quote)}'`;
    return line.includes(asPsPrints(quoted)) || holdsMasked(line, quoted);
  });
}

/**
 * Whether a process group is still the one recorded: its leader with the start time recorded,
 * or a process recorded in it (pid and start time). While one of them lives the group id cannot
 * have been given to another group.
 */
function proven(run: Run, group: readonly Proc[]): boolean {
  return group.some(
    (p) =>
      (p.pid === run.pgid && p.start === run.leaderStart) ||
      run.members.some((m) => m.pid === p.pid && m.start === p.start),
  );
}

/** What a pass knows of the hold's processes; null when it cannot tell. */
interface Activity {
  server: boolean;
  any: boolean;
}

/** The same hold as one read before: same slot, session and start. */
const same = (a: Hold, b: Hold | undefined) =>
  !!b && a.slot === b.slot && a.session === b.session && a.acquiredAt === b.acquiredAt;

export class Slot {
  readonly db: Database;
  readonly deps: SlotDeps;
  readonly #config: () => SlotConfig;

  constructor({
    dir = slotDir(),
    deps = systemDeps(),
    config,
  }: { dir?: string; deps?: SlotDeps; config?: () => SlotConfig } = {}) {
    this.db = openSlotDb(dir);
    this.deps = deps;
    this.#config = config ?? (() => readConfig(join(dir, 'config.json')));
  }

  close(): void {
    this.db.close();
  }

  config(): SlotConfig {
    return this.#config();
  }

  #tx<T>(fn: () => T): T {
    return this.db.transaction(fn).immediate();
  }

  // -------------------------------------------------------------- the count

  /** What the machine has, as last measured; null when it never was. */
  facts(): MachineFacts | null {
    const row = this.db.query("SELECT value FROM meta WHERE key = 'machine'").get() as Row | null;
    if (!row) return null;
    try {
      const f = JSON.parse(String(row.value)) as Partial<MachineFacts>;
      return typeof f.memoryGb === 'number' &&
        typeof f.performanceCores === 'number' &&
        typeof f.efficiencyCores === 'number'
        ? {
            memoryGb: f.memoryGb,
            performanceCores: f.performanceCores,
            efficiencyCores: f.efficiencyCores,
          }
        : null;
    } catch {
      return null;
    }
  }

  /** Keeps what the machine has, for the automatic count. */
  remember(facts: MachineFacts): void {
    this.#tx(() =>
      this.db
        .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('machine', ?)")
        .run(JSON.stringify(facts)),
    );
  }

  /** Measures the machine and keeps it; unless `fresh`, only when it was never measured. */
  async measure({ fresh = false } = {}): Promise<MachineFacts | null> {
    const known = this.facts();
    if (known && !fresh) return known;
    const facts = (await this.deps.machine?.()) ?? null;
    if (facts) this.remember(facts);
    return facts ?? known;
  }

  /** How many may hold a slot at once, and how that came about. */
  count(config = this.config()): SlotCount {
    return slotCount(config.count, this.facts());
  }

  // -------------------------------------------------------------- reading

  #holds(): Hold[] {
    return (this.db.query('SELECT * FROM holds ORDER BY slot').all() as Row[]).map(toHold);
  }

  #holdOf(session: string): Hold | null {
    const row = this.db.query('SELECT * FROM holds WHERE session = ?').get(session) as Row | null;
    return row ? toHold(row) : null;
  }

  #runs(slot?: number): Run[] {
    const rows =
      slot === undefined
        ? this.db.query('SELECT * FROM hold_runs ORDER BY id').all()
        : this.db.query('SELECT * FROM hold_runs WHERE slot = ? ORDER BY id').all(slot);
    return (rows as Row[]).map(toRun);
  }

  /**
   * The time in which somebody looked at the queue, in ms: what a waiter's silence is measured in.
   * It runs while waiters ask and passes run, and stands still while nobody does. So a computer
   * that slept for hours drops nobody as it wakes: who still asks is heard again within seconds,
   * in the old order. Inside a transaction.
   */
  #watched(): number {
    const now = this.deps.now();
    const row = this.db.query("SELECT value FROM meta WHERE key = 'watched'").get() as Row | null;
    const [at = now, total = 0] = String(row?.value ?? '')
      .split(' ')
      .filter(Boolean)
      .map(Number);
    const watched = total + Math.min(Math.max(now - at, 0), LOOK_MS);
    this.db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('watched', ?)")
      .run(`${now} ${watched}`);
    return watched;
  }

  /**
   * The waiters, in order. Those whose process ended are dropped, and those that live and stopped
   * asking; `asking` is the ticket of the one that asks now. Inside a transaction.
   */
  #queue(asking?: number): Waiter[] {
    const all = (this.db.query('SELECT * FROM waiters ORDER BY id').all() as Row[]).map(toWaiter);
    if (all.length === 0) return [];
    const watched = this.#watched();
    const live: Waiter[] = [];
    for (const w of all) {
      const alive = this.deps.alive(w.pid);
      const silent = w.id !== asking && w.seen !== null && watched - w.seen > SILENT_MS;
      if (alive && !silent) {
        live.push(w);
        continue;
      }
      this.db.query('DELETE FROM waiters WHERE id = ?').run(w.id);
      if (alive) this.#event('dropped', w, 'stopped asking');
    }
    if (asking !== undefined)
      this.db.query('UPDATE waiters SET seen = ? WHERE id = ?').run(watched, asking);
    return live;
  }

  /** The state as it is; waiters that are gone or silent are dropped on the way. */
  state(): SlotState {
    return this.#tx(() => {
      const holds = this.#holds();
      return {
        hold: holds[0] ?? null,
        holds,
        runs: this.#runs(),
        queue: this.#queue(),
        events: (
          this.db
            .query('SELECT * FROM events WHERE at >= ? ORDER BY id DESC LIMIT 200')
            .all(this.deps.now() - HISTORY_MS) as Row[]
        ).map(toEvent),
      };
    });
  }

  /** A signature of what the page shows, to tell it when something changed. Reads only. */
  signature(): string {
    const holds = this.db
      .query(
        "SELECT GROUP_CONCAT(slot || ':' || session || ':' || acquired_at || ':' || keep_until, '|') AS h FROM holds",
      )
      .get() as Row | null;
    const last = this.db.query('SELECT MAX(id) AS id FROM events').get() as Row | null;
    const waiters = this.db
      .query('SELECT GROUP_CONCAT(id) AS ids FROM waiters')
      .get() as Row | null;
    const runs = this.db
      .query("SELECT GROUP_CONCAT(members, '|') AS m FROM hold_runs")
      .get() as Row | null;
    return JSON.stringify([holds?.h, last?.id, waiters?.ids, runs?.m, this.config().count]);
  }

  /**
   * Where a session stands: the sessions waiting ahead of its first ticket (all of them when it
   * has none), sessions that hold a slot left out.
   */
  #place(queue: readonly Waiter[], session: string, holds: readonly Hold[]) {
    const holding = new Set(holds.map((h) => h.session));
    const first = queue.find((w) => w.session === session)?.id ?? Number.POSITIVE_INFINITY;
    const ahead: Waiter[] = [];
    for (const w of queue) {
      if (w.id >= first || w.session === session || holding.has(w.session)) continue;
      if (!ahead.some((a) => a.session === w.session)) ahead.push(w);
    }
    return { ahead, queued: Number.isFinite(first) };
  }

  /** Why this machine gives `me` no slot now, whether or not one is free; null when it may. */
  #gate(me: Who): StartHold | null {
    return byHand(me) ? null : (this.deps.gate?.() ?? null);
  }

  /** The machine's state for a session that asks, with what to do about it; '' while it is fine. */
  #strain(): string {
    const advice = strainAdvice(this.deps.load?.() ?? null);
    return advice && ` ${advice}`;
  }

  // -------------------------------------------------------------- writing

  #event(
    what: SlotEventKind,
    who: { session: string; label: string } | null,
    detail: string | null,
  ): void {
    const now = this.deps.now();
    this.db
      .query('INSERT INTO events (at, what, session, label, detail) VALUES (?, ?, ?, ?, ?)')
      .run(now, what, who?.session ?? null, who?.label ?? null, detail);
    this.db.query('DELETE FROM events WHERE at < ?').run(now - HISTORY_MS);
  }

  /** The note left for a session whose hold the reaper ended, taken (told once). */
  #takeNotice(session: string): string {
    const now = this.deps.now();
    this.db.query('DELETE FROM notices WHERE at < ?').run(now - NOTICE_MS);
    const row = this.db
      .query('SELECT text FROM notices WHERE session = ?')
      .get(session) as Row | null;
    if (!row) return '';
    this.db.query('DELETE FROM notices WHERE session = ?').run(session);
    return ` Note: ${String(row.text)}`;
  }

  /** Gives `me` the lowest slot not held; returns it. */
  #grant(me: Who, heavy: Heavy, command: string): number {
    const now = this.deps.now();
    const taken = new Set(this.#holds().map((h) => h.slot));
    let slot = 1;
    while (taken.has(slot)) slot++;
    this.db.query('DELETE FROM hold_runs WHERE slot = ?').run(slot);
    this.db
      .query(
        `INSERT INTO holds (slot, ${HOLD_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL)`,
      )
      .run(slot, me.session, me.label, me.cwd, me.pid, heavy.kind, heavy.phrase, command, now, now);
    this.db.query('DELETE FROM waiters WHERE session = ?').run(me.session);
    this.#event('granted', me, heavy.phrase);
    return slot;
  }

  #record(slot: number, heavy: Heavy, command: string): void {
    if (!command) return;
    this.db
      .query('INSERT INTO hold_runs (slot, kind, command, at) VALUES (?, ?, ?, ?)')
      .run(slot, heavy.kind, command, this.deps.now());
  }

  /** Frees a hold's slot; the runs it held are returned, to be stopped. */
  #free(hold: Hold, what: 'released' | 'reaped', detail: string): Run[] {
    const runs = this.#runs(hold.slot);
    this.db.query('DELETE FROM holds WHERE slot = ?').run(hold.slot);
    this.db.query('DELETE FROM hold_runs WHERE slot = ?').run(hold.slot);
    this.#event(what, hold, detail);
    if (what === 'reaped') {
      const now = this.deps.now();
      this.db
        .query('INSERT OR REPLACE INTO notices (session, at, text) VALUES (?, ?, ?)')
        .run(hold.session, now, endedNote(detail, now));
    }
    return runs;
  }

  /**
   * Why the reaper ends a hold, or null: kept holds never; the cap; the session gone; a dev
   * server idle; nothing heavy running. `activity` null: the processes are not known, so only
   * the first two.
   */
  #reason(hold: Hold, activity: Activity | null, limits: SlotLimits): string | null {
    const now = this.deps.now();
    if (hold.keepUntil > now) return null;
    const cap = limits.capMinutes * 60_000;
    if (now - hold.acquiredAt > cap) return `the ${span(cap)} cap was reached`;
    if (hold.pid !== null && !this.deps.alive(hold.pid)) return 'its session was gone';
    if (!activity) return null;
    const idle = now - hold.lastActive;
    if (activity.server && idle > limits.idleServerMinutes * 60_000) {
      return `the dev server was idle for ${span(idle)}`;
    }
    if (!activity.any && idle > limits.idleEmptyMinutes * 60_000) {
      return `nothing heavy was running for ${span(idle)}`;
    }
    return null;
  }

  /**
   * The hook's question: a heavy command of `me`'s. Holding a slot: recorded, go ahead. A slot
   * free that no session waiting ahead will take: granted. Otherwise refused, with what to do.
   * Other sessions' holds that plainly ended (their cap, their session gone, nothing recorded
   * and idle) are ended first.
   */
  request(me: Who, heavy: Heavy, command: string): Request {
    const config = this.config();
    const limits = config.limits;
    const count = this.count(config).value;
    const gate = this.#gate(me);
    const strain = this.#strain();
    return this.#tx((): Request => {
      for (const hold of this.#holds()) {
        if (hold.session === me.session) continue;
        const runs = this.#runs(hold.slot);
        // Without a process list only a hold with nothing recorded can be known to be idle; one
        // with recorded groups is left to the reaper, which stops them.
        const quiet = runs.length === 0 ? { server: false, any: false } : null;
        const why = runs.some((r) => r.pgid !== null) ? null : this.#reason(hold, quiet, limits);
        if (why) this.#free(hold, 'reaped', why);
      }
      const holds = this.#holds();
      const mine = holds.find((h) => h.session === me.session);
      if (mine) {
        this.#record(mine.slot, heavy, command);
        this.db
          .query('UPDATE holds SET last_active = ?, pid = COALESCE(?, pid) WHERE slot = ?')
          .run(this.deps.now(), me.pid, mine.slot);
        return { outcome: 'held' };
      }
      const queue = this.#queue();
      const { ahead, queued } = this.#place(queue, me.session, holds);
      const free = count - holds.length;
      if (free > ahead.length && !gate) {
        const note = this.#takeNotice(me.session) + strain;
        const slot = this.#grant(me, heavy, command);
        this.#record(slot, heavy, command);
        return { outcome: 'granted', text: grantText(heavy.phrase, limits, note, count) };
      }
      const note = this.#takeNotice(me.session) + strain;
      this.#event('refused', me, heavy.phrase);
      const says =
        gate && free > ahead.length
          ? gateState(gate, count)
          : refusalState(holds, this.#runs(), count, this.deps.now());
      return {
        outcome: 'refused',
        text: refusalText(heavy.phrase, says, { ahead: ahead.length, queued }, note, count),
      };
    });
  }

  /** Joins the queue; the ticket says where. */
  enqueue(me: Who, pid: number): number {
    return this.#tx(() => this.#join(me, pid));
  }

  #join(me: Who, pid: number): number {
    const row = this.db
      .query(
        'INSERT INTO waiters (session, label, cwd, pid, since, seen) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
      )
      .get(me.session, me.label, me.cwd, pid, this.deps.now(), this.#watched()) as Row;
    this.#event('waiting', me, null);
    return Number(row.id);
  }

  /** Whether a waiter that asks was dropped and still has a session to wait for. */
  #dropped(ticket: number, me: Who): boolean {
    const row = this.db.query('SELECT id FROM waiters WHERE id = ?').get(ticket);
    return !row && (me.pid === null || this.deps.alive(me.pid));
  }

  dequeue(ticket: number): void {
    this.#tx(() => this.db.query('DELETE FROM waiters WHERE id = ?').run(ticket));
  }

  /**
   * One try of a waiter: its session holds a slot already, it gets one now (a slot is free and
   * fewer sessions wait ahead of it than there are free slots), or it waits. The try is also what
   * keeps it in the queue. One that was dropped for its silence queues again, at the end, under
   * the ticket returned; `pid` is its own process.
   */
  take(
    ticket: number,
    me: Who,
    pid: number | null = null,
  ): { take: Take; text: string; ticket: number; gate?: StartHold } {
    const config = this.config();
    const limits = config.limits;
    const count = this.count(config).value;
    const gate = this.#gate(me);
    const strain = this.#strain();
    return this.#tx(() => {
      const holds = this.#holds();
      if (holds.some((h) => h.session === me.session)) {
        this.db.query('DELETE FROM waiters WHERE id = ?').run(ticket);
        return {
          take: 'held' as const,
          text: `already held by this session. ${holdHint(limits)}`,
          ticket,
        };
      }
      const mine = pid !== null && this.#dropped(ticket, me) ? this.#join(me, pid) : ticket;
      const queue = this.#queue(mine);
      const { ahead, queued } = this.#place(queue, me.session, holds);
      const turn = queued && count - holds.length > ahead.length;
      if (turn && gate) {
        return { take: 'waiting' as const, text: `waiting; ${gate.words}`, ticket: mine, gate };
      }
      if (turn) {
        const note = this.#takeNotice(me.session) + strain;
        const slot = this.#grant(me, { kind: null, phrase: 'what this session runs next' }, '');
        const which = count <= 1 ? '' : ` slot ${slot} of ${count}`;
        return {
          take: 'granted' as const,
          text: `acquired${which} for ${me.label}.${note} ${holdHint(limits)}`,
          ticket: mine,
        };
      }
      const where = describeSlots(holds, this.#runs(), count, this.deps.now());
      const line =
        ahead.length > 0 ? `; ahead in the queue: ${ahead.map((w) => w.label).join(', ')}` : '';
      return { take: 'waiting' as const, text: `waiting; ${where}${line}`, ticket: mine };
    });
  }

  /** The holds `which` names, from those there are. */
  #pick(holds: readonly Hold[], which: Which): Hold[] {
    if (which === null) return holds.slice(0, 1);
    if ('all' in which) return [...holds];
    const own = holds.filter((h) => h.session === which.session);
    return own.length > 0 || !which.orOnly || holds.length !== 1 ? own : [...holds];
  }

  /**
   * Frees holds and stops what was recorded for them. `which`: that session's hold (a session
   * releasing its own; the page naming one), every hold (`--force`), or null: the first.
   */
  async release(which: Which, by: string): Promise<Released> {
    const pre = this.state();
    const targets = this.#pick(pre.holds, which);
    if (targets.length === 0) {
      return { released: false, holder: pre.hold, holders: [], stopped: [] };
    }
    const wanted = new Set(targets.map((h) => h.slot));
    const procs = pre.runs.some((r) => wanted.has(r.slot)) ? await this.deps.processes() : [];
    const runs: Run[] = [];
    const freed: Hold[] = [];
    this.#tx(() => {
      const taken = new Set(this.#runs().flatMap((r) => (r.pgid === null ? [] : [r.pgid])));
      for (const hold of this.#holds()) {
        if (
          !same(
            hold,
            targets.find((t) => t.slot === hold.slot),
          )
        )
          continue;
        if (procs) this.#adopt(hold, procs, taken);
        freed.push(hold);
        runs.push(...this.#free(hold, 'released', by));
      }
    });
    if (freed.length === 0) {
      return { released: false, holder: this.state().hold, holders: [], stopped: [] };
    }
    return {
      released: true,
      holder: freed[0] ?? null,
      holders: freed,
      stopped: await this.#stop(runs),
    };
  }

  /** Pauses the reaper and the cap for a hold; null minutes: until released. */
  keep(minutes: number | null, which: Which = null): Hold | null {
    return this.#tx(() => {
      const hold = this.#pick(this.#holds(), which)[0];
      if (!hold) return null;
      const now = this.deps.now();
      const until = minutes === null ? now + FOREVER_MS : now + minutes * 60_000;
      this.db
        .query('UPDATE holds SET keep_until = ?, last_active = ? WHERE slot = ?')
        .run(until, now, hold.slot);
      const kept = { ...hold, keepUntil: until, lastActive: now };
      this.#event(
        'kept',
        hold,
        // The page writes the time its own way: the moment, in ms.
        keptForever(kept, now) ? 'until released' : String(until),
      );
      return kept;
    });
  }

  unkeep(which: Which = null): Hold | null {
    return this.#tx(() => {
      const hold = this.#pick(this.#holds(), which)[0];
      if (!hold) return null;
      const now = this.deps.now();
      this.db
        .query('UPDATE holds SET keep_until = 0, last_active = ? WHERE slot = ?')
        .run(now, hold.slot);
      if (hold.keepUntil > 0) this.#event('unkept', hold, null);
      return { ...hold, keepUntil: 0, lastActive: now };
    });
  }

  /** The session ended: its hold goes (unless kept) with what it ran, its waiters too. */
  async sessionEnded(session: string): Promise<boolean> {
    this.#tx(() => this.db.query('DELETE FROM waiters WHERE session = ?').run(session));
    const hold = this.#tx(() => this.#holdOf(session));
    if (!hold || hold.keepUntil > this.deps.now()) return false;
    return (await this.release({ session }, 'its session ended')).released;
  }

  /** Whether a pass of the reaper is due (the last one is REAP_EVERY_MS old). */
  reapDue(): boolean {
    const row = this.db.query("SELECT value FROM meta WHERE key = 'last_reap'").get() as Row | null;
    return this.deps.now() - Number(row?.value ?? 0) >= REAP_EVERY_MS;
  }

  /**
   * One pass of the reaper: finds the groups of each hold's heavy commands, tells whether they
   * are busy, ends a hold by its rules and stops what it recorded. Runs only when due, unless
   * `force`. Returns why it ended a hold (the first, by slot), or null.
   */
  async reap({ force = false } = {}): Promise<string | null> {
    if (!force && !this.reapDue()) return null;
    const pre = this.state();
    if (pre.holds.length === 0) {
      this.#tx(() => this.#stamp());
      return null;
    }
    const procs = pre.runs.length > 0 ? await this.deps.processes() : [];
    const limits = this.config().limits;
    const reasons: string[] = [];
    const runs: Run[] = [];
    this.#tx(() => {
      this.#stamp();
      const now = this.deps.now();
      const taken = new Set(this.#runs().flatMap((r) => (r.pgid === null ? [] : [r.pgid])));
      for (const hold of this.#holds()) {
        if (
          !same(
            hold,
            pre.holds.find((h) => h.slot === hold.slot),
          )
        )
          continue;
        let activity: Activity | null = null;
        if (procs) {
          const { live, ended } = this.#adopt(hold, procs, taken);
          const servers = live.filter((r) => r.kind === 'server');
          // One that ended since the last pass ran until some moment before this one: the hold's
          // minutes with nothing running count from now.
          let busy = ended || live.some((r) => r.kind !== 'server');
          if (servers.length > 0) {
            const pids = new Set(servers.flatMap((r) => r.members.map((m) => m.pid)));
            const cpu = procs.filter((p) => pids.has(p.pid)).reduce((n, p) => n + p.cpu, 0);
            const seconds = hold.cpuAt === null ? 0 : (now - hold.cpuAt) / 1000;
            // A server just found counts as busy; after that, by the CPU it used since the last pass.
            if (hold.cpu === null || seconds <= 0 || (cpu - hold.cpu) / seconds >= CPU_ACTIVE) {
              busy = true;
            }
            this.db
              .query('UPDATE holds SET cpu = ?, cpu_at = ? WHERE slot = ?')
              .run(cpu, now, hold.slot);
          } else {
            this.db
              .query('UPDATE holds SET cpu = NULL, cpu_at = NULL WHERE slot = ?')
              .run(hold.slot);
          }
          if (busy) {
            this.db.query('UPDATE holds SET last_active = ? WHERE slot = ?').run(now, hold.slot);
            hold.lastActive = now;
          }
          activity = { server: servers.length > 0, any: live.length > 0 };
        } else if (!pre.runs.some((r) => r.slot === hold.slot)) {
          activity = { server: false, any: false };
        }
        const reason = this.#reason(hold, activity, limits);
        if (reason) {
          reasons.push(reason);
          runs.push(...this.#free(hold, 'reaped', reason));
        }
      }
    });
    if (runs.length > 0) await this.#stop(runs);
    return reasons[0] ?? null;
  }

  #stamp(): void {
    this.db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('last_reap', ?)")
      .run(String(this.deps.now()));
  }

  /**
   * Finds and refreshes the groups of a hold's heavy commands from a process list, and drops the
   * runs that are over; returns the runs with live processes, and whether one other than a server
   * ended since the last pass. `taken`: the groups already recorded for any hold, which no other
   * run adopts. Inside a transaction.
   *
   * While the session's claude process is not known, whose a shell with the command is cannot be
   * told from its parent: it keeps the hold, and is not recorded, so nothing of it is stopped.
   */
  #adopt(hold: Hold, procs: readonly Proc[], taken: Set<number>): { live: Run[]; ended: boolean } {
    const now = this.deps.now();
    const runs = this.#runs(hold.slot);
    const byGroup = new Map<number, Proc[]>();
    for (const p of procs) byGroup.set(p.pgid, [...(byGroup.get(p.pgid) ?? []), p]);
    const live: Run[] = [];
    let ended = false;
    for (const run of runs) {
      if (run.pgid === null) {
        const leader = procs
          .filter(
            (p) =>
              (hold.pid === null || p.ppid === hold.pid) &&
              p.pgid === p.pid &&
              !taken.has(p.pid) &&
              p.start >= Math.floor(run.at / 1000) * 1000 - 1000 &&
              holdsCommand(p.command, run.command),
          )
          .sort((a, b) => a.start - b.start)[0];
        if (leader && hold.pid === null) {
          const members = byGroup.get(leader.pid) ?? [];
          live.push({ ...run, members: members.map((p) => ({ pid: p.pid, start: p.start })) });
          continue;
        }
        if (leader) {
          taken.add(leader.pid);
          run.pgid = leader.pid;
          run.leaderStart = leader.start;
          run.members = (byGroup.get(leader.pid) ?? []).map((p) => ({
            pid: p.pid,
            start: p.start,
          }));
        } else if (now - run.at > SETTLE_MS) run.settled = true;
      } else {
        const group = byGroup.get(run.pgid) ?? [];
        run.members = proven(run, group) ? group.map((p) => ({ pid: p.pid, start: p.start })) : [];
        if (run.members.length === 0) {
          run.settled = true;
          ended ||= run.kind !== 'server';
        }
      }
      if (run.settled) {
        this.db.query('DELETE FROM hold_runs WHERE id = ?').run(run.id);
        continue;
      }
      this.db
        .query('UPDATE hold_runs SET pgid = ?, leader_start = ?, members = ? WHERE id = ?')
        .run(run.pgid, run.leaderStart, JSON.stringify(run.members), run.id);
      if (run.members.length > 0) live.push(run);
    }
    return { live, ended };
  }

  /**
   * Stops the recorded groups that are still provably theirs: SIGTERM to the group, SIGKILL to
   * what is left after a grace. Returns the pids it signalled.
   */
  async #stop(runs: readonly Run[]): Promise<number[]> {
    const targets = runs.filter((r) => r.pgid !== null && r.pgid > 1 && r.pgid !== process.pid);
    if (targets.length === 0) return [];
    const procs = await this.deps.processes();
    if (!procs) return [];
    const stopping: { run: Run; group: Proc[] }[] = [];
    for (const run of targets) {
      const group = procs.filter((p) => p.pgid === run.pgid);
      if (group.length > 0 && proven(run, group)) {
        stopping.push({ run, group });
        this.deps.signal(-(run.pgid as number), 'SIGTERM');
      }
    }
    const pids = stopping.flatMap((s) => s.group.map((p) => p.pid));
    const deadline = Date.now() + STOP_GRACE_MS;
    while (Date.now() < deadline && pids.some((p) => this.deps.alive(p))) {
      await this.deps.sleep(100);
    }
    if (pids.some((p) => this.deps.alive(p))) {
      const after = (await this.deps.processes()) ?? [];
      for (const { run, group } of stopping) {
        const left = after.filter((p) => p.pgid === run.pgid);
        const seen = { ...run, members: group.map((p) => ({ pid: p.pid, start: p.start })) };
        if (left.length > 0 && proven(seen, left))
          this.deps.signal(-(run.pgid as number), 'SIGKILL');
      }
    }
    return pids;
  }
}
