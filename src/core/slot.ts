// The heavy slot: one heavy process at a time on this machine, across every Claude Code session.
// A session holds it while it runs a dev server, an end-to-end run, a test run, a build or an
// install (src/core/slot-config.ts says which commands those are); the others wait their turn.
// Subagents run under their session's id, so they share its hold.
//
// State lives in <data>/slot/slot.db, a small SQLite file of its own: the PreToolUse hook, the
// `vitrine slot` commands and the web server all read and write it, with or without a server
// running. Every change is one IMMEDIATE transaction, so two processes never both see the slot
// free and both take it. A file that is not a database is moved aside and started afresh.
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
// ran for 5 minutes. The web server runs it every 30 s; the hook and the commands run it too when
// it is due, so a slot never stays held because no server runs.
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
import { claudeDir, homeDir } from './paths.ts';
import { runCommand } from './run.ts';
import {
  type Heavy,
  readConfig,
  type SlotConfig,
  type SlotKindId,
  type SlotLimits,
  slotDir,
} from './slot-config.ts';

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
});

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
}

export type SlotEventKind =
  | 'granted'
  | 'refused'
  | 'waiting'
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
  hold: Hold | null;
  runs: Run[];
  queue: Waiter[];
  events: SlotEvent[];
}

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

const VERSION = 1;
const version = (db: Database) =>
  Number((db.query('PRAGMA user_version').get() as Row | null)?.user_version ?? 0);

function init(path: string): Database {
  const db = new Database(path, { create: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (version(db) < VERSION) {
      db.exec('PRAGMA journal_mode = WAL');
      db.transaction(() => {
        if (version(db) >= VERSION) return;
        db.exec(SCHEMA);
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

/** What a session that got the slot from the hook is told. */
export function grantText(phrase: string, limits: SlotLimits, note: string): string {
  return (
    'Vitrine: this session now holds the heavy slot (one heavy process at a time on this ' +
    `machine), because this starts ${phrase}.${note} ${holdHint(limits)}`
  );
}

/** What a session refused the slot is told. */
export function refusalText(phrase: string, state: string, waiting: number, note: string): string {
  const queue =
    waiting > 0 ? ` ${waiting} session${waiting === 1 ? ' is' : 's are'} already waiting.` : '';
  return (
    `This starts ${phrase}, which needs this machine's one heavy slot, and Vitrine says the slot ` +
    `is ${state}.${queue}${note} Wait for it: run \`vitrine slot acquire\` with ` +
    'run_in_background: true, carry on with anything light, and rerun this command once that ' +
    'background command exits. Do not skip or replace the command, and do not start it another ' +
    'way. Only if this command starts nothing heavy (a false match), rerun it with ' +
    '`VITRINE_SLOT=light ` in front.'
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

export interface Released {
  /** False when the slot was free already, or held by another session and not forced. */
  released: boolean;
  holder: Hold | null;
  stopped: number[];
}

/**
 * Whether a shell Claude Code started for a heavy command is that command: its command line
 * holds the command as Claude Code passes it (`eval '<command>'`, single quotes escaped) or as
 * it is.
 */
export function holdsCommand(commandLine: string, command: string): boolean {
  if (!command) return false;
  const quoted = `'${command.replaceAll("'", `'"'"'`)}'`;
  const quoted2 = `'${command.replaceAll("'", `'\\''`)}'`;
  return (
    commandLine.includes(quoted) || commandLine.includes(quoted2) || commandLine.includes(command)
  );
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

  // -------------------------------------------------------------- reading

  #hold(): Hold | null {
    const row = this.db.query('SELECT * FROM hold WHERE id = 1').get() as Row | null;
    return row ? toHold(row) : null;
  }

  #runs(): Run[] {
    return (this.db.query('SELECT * FROM runs ORDER BY id').all() as Row[]).map(toRun);
  }

  /** The waiters whose process still runs, in order; the others are dropped. */
  #queue(): Waiter[] {
    const all = (this.db.query('SELECT * FROM waiters ORDER BY id').all() as Row[]).map(toWaiter);
    const live: Waiter[] = [];
    for (const w of all) {
      if (this.deps.alive(w.pid)) live.push(w);
      else this.db.query('DELETE FROM waiters WHERE id = ?').run(w.id);
    }
    return live;
  }

  /** The state as it is; dead waiters are dropped on the way. */
  state(): SlotState {
    return this.#tx(() => ({
      hold: this.#hold(),
      runs: this.#runs(),
      queue: this.#queue(),
      events: (
        this.db
          .query('SELECT * FROM events WHERE at >= ? ORDER BY id DESC LIMIT 200')
          .all(this.deps.now() - HISTORY_MS) as Row[]
      ).map(toEvent),
    }));
  }

  /** A signature of what the page shows, to tell it when something changed. Reads only. */
  signature(): string {
    const hold = this.db
      .query('SELECT session, acquired_at, keep_until FROM hold WHERE id = 1')
      .get() as Row | null;
    const last = this.db.query('SELECT MAX(id) AS id FROM events').get() as Row | null;
    const waiters = this.db
      .query('SELECT GROUP_CONCAT(id) AS ids FROM waiters')
      .get() as Row | null;
    const runs = this.db
      .query("SELECT GROUP_CONCAT(members, '|') AS m FROM runs")
      .get() as Row | null;
    return JSON.stringify([hold, last?.id, waiters?.ids, runs?.m]);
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

  #grant(me: Who, heavy: Heavy, command: string): void {
    const now = this.deps.now();
    this.db.query('DELETE FROM runs').run();
    this.db
      .query(
        `INSERT OR REPLACE INTO hold (id, session, label, cwd, pid, kind, phrase, command,
           acquired_at, last_active, keep_until, cpu, cpu_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL)`,
      )
      .run(me.session, me.label, me.cwd, me.pid, heavy.kind, heavy.phrase, command, now, now);
    this.db.query('DELETE FROM waiters WHERE session = ?').run(me.session);
    this.#event('granted', me, heavy.phrase);
  }

  #record(heavy: Heavy, command: string): void {
    if (!command) return;
    this.db
      .query('INSERT INTO runs (kind, command, at) VALUES (?, ?, ?)')
      .run(heavy.kind, command, this.deps.now());
  }

  /** Frees the slot; the runs it held are returned, to be stopped. */
  #free(hold: Hold, what: 'released' | 'reaped', detail: string): Run[] {
    const runs = this.#runs();
    this.db.query('DELETE FROM hold WHERE id = 1').run();
    this.db.query('DELETE FROM runs').run();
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
   * The hook's question: a heavy command of `me`'s. Held by `me`: recorded, go ahead. Free (and
   * nobody waiting ahead): granted. Otherwise refused, with what to do. A hold that plainly
   * ended (its cap, its session gone, nothing recorded and idle) is ended first.
   */
  request(me: Who, heavy: Heavy, command: string): Request {
    const limits = this.config().limits;
    return this.#tx((): Request => {
      let hold = this.#hold();
      if (hold && hold.session !== me.session) {
        const runs = this.#runs();
        // Without a process list only a hold with nothing recorded can be known to be idle; one
        // with recorded groups is left to the reaper, which stops them.
        const quiet = runs.length === 0 ? { server: false, any: false } : null;
        const why = runs.some((r) => r.pgid !== null) ? null : this.#reason(hold, quiet, limits);
        if (why) {
          this.#free(hold, 'reaped', why);
          hold = null;
        }
      }
      if (hold && hold.session === me.session) {
        this.#record(heavy, command);
        this.db
          .query('UPDATE hold SET last_active = ?, pid = COALESCE(pid, ?) WHERE id = 1')
          .run(this.deps.now(), me.pid);
        return { outcome: 'held' };
      }
      const queue = this.#queue();
      if (!hold && (queue.length === 0 || queue[0]?.session === me.session)) {
        const note = this.#takeNotice(me.session);
        this.#grant(me, heavy, command);
        this.#record(heavy, command);
        return { outcome: 'granted', text: grantText(heavy.phrase, limits, note) };
      }
      const note = this.#takeNotice(me.session);
      this.#event('refused', me, heavy.phrase);
      const state = hold
        ? describeHold(hold, this.#runs(), this.deps.now())
        : 'about to go to the next session waiting';
      const others = queue.filter((w) => w.session !== me.session).length;
      return { outcome: 'refused', text: refusalText(heavy.phrase, state, others, note) };
    });
  }

  /** Joins the queue; the ticket says where. */
  enqueue(me: Who, pid: number): number {
    return this.#tx(() => {
      const row = this.db
        .query(
          'INSERT INTO waiters (session, label, cwd, pid, since) VALUES (?, ?, ?, ?, ?) RETURNING id',
        )
        .get(me.session, me.label, me.cwd, pid, this.deps.now()) as Row;
      this.#event('waiting', me, null);
      return Number(row.id);
    });
  }

  dequeue(ticket: number): void {
    this.#tx(() => this.db.query('DELETE FROM waiters WHERE id = ?').run(ticket));
  }

  /** One try of a waiter: held by its session already, granted now (its turn), or waiting. */
  take(ticket: number, me: Who): { take: Take; text: string } {
    const limits = this.config().limits;
    return this.#tx(() => {
      const hold = this.#hold();
      if (hold && hold.session === me.session) {
        this.db.query('DELETE FROM waiters WHERE id = ?').run(ticket);
        return { take: 'held' as const, text: `already held by this session. ${holdHint(limits)}` };
      }
      const queue = this.#queue();
      const first = queue[0];
      if (!hold && first && (first.id === ticket || first.session === me.session)) {
        const note = this.#takeNotice(me.session);
        this.#grant(me, { kind: null, phrase: 'what this session runs next' }, '');
        return {
          take: 'granted' as const,
          text: `acquired for ${me.label}.${note} ${holdHint(limits)}`,
        };
      }
      const ahead = queue.filter((w) => w.id < ticket).map((w) => w.label);
      const where = describeHold(hold, this.#runs(), this.deps.now());
      const line = ahead.length > 0 ? `; ahead in the queue: ${ahead.join(', ')}` : '';
      return { take: 'waiting' as const, text: `waiting; ${where}${line}` };
    });
  }

  /**
   * Frees the slot and stops what was recorded for the hold. `me`: only when it is that
   * session's; null: whoever holds it (the owner, from the page or with --force).
   */
  async release(me: { session: string } | null, by: string): Promise<Released> {
    const pre = this.state();
    if (!pre.hold) return { released: false, holder: null, stopped: [] };
    if (me && pre.hold.session !== me.session) {
      return { released: false, holder: pre.hold, stopped: [] };
    }
    const procs = pre.runs.length > 0 ? await this.deps.processes() : [];
    let runs: Run[] = [];
    let holder: Hold | null = null;
    this.#tx(() => {
      const hold = this.#hold();
      if (!hold || hold.acquiredAt !== pre.hold?.acquiredAt || hold.session !== pre.hold.session) {
        return;
      }
      if (procs) this.#adopt(hold, procs);
      holder = hold;
      runs = this.#free(hold, 'released', by);
    });
    if (!holder) return { released: false, holder: this.state().hold, stopped: [] };
    return { released: true, holder, stopped: await this.#stop(runs) };
  }

  /** Pauses the reaper and the cap; null minutes: until released. */
  keep(minutes: number | null): Hold | null {
    return this.#tx(() => {
      const hold = this.#hold();
      if (!hold) return null;
      const now = this.deps.now();
      const until = minutes === null ? now + FOREVER_MS : now + minutes * 60_000;
      this.db.query('UPDATE hold SET keep_until = ?, last_active = ? WHERE id = 1').run(until, now);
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

  unkeep(): Hold | null {
    return this.#tx(() => {
      const hold = this.#hold();
      if (!hold) return null;
      const now = this.deps.now();
      this.db.query('UPDATE hold SET keep_until = 0, last_active = ? WHERE id = 1').run(now);
      if (hold.keepUntil > 0) this.#event('unkept', hold, null);
      return { ...hold, keepUntil: 0, lastActive: now };
    });
  }

  /** The session ended: its hold goes (unless kept) with what it ran, its waiters too. */
  async sessionEnded(session: string): Promise<boolean> {
    const pre = this.state();
    this.#tx(() => this.db.query('DELETE FROM waiters WHERE session = ?').run(session));
    if (!pre.hold || pre.hold.session !== session || pre.hold.keepUntil > this.deps.now()) {
      return false;
    }
    return (await this.release({ session }, 'its session ended')).released;
  }

  /** Whether a pass of the reaper is due (the last one is REAP_EVERY_MS old). */
  reapDue(): boolean {
    const row = this.db.query("SELECT value FROM meta WHERE key = 'last_reap'").get() as Row | null;
    return this.deps.now() - Number(row?.value ?? 0) >= REAP_EVERY_MS;
  }

  /**
   * One pass of the reaper: finds the groups of the hold's heavy commands, tells whether they
   * are busy, ends the hold by its rules and stops what it recorded. Runs only when due, unless
   * `force`. Returns why it ended the hold, or null.
   */
  async reap({ force = false } = {}): Promise<string | null> {
    if (!force && !this.reapDue()) return null;
    const pre = this.state();
    if (!pre.hold) {
      this.#tx(() => this.#stamp());
      return null;
    }
    const procs = pre.runs.length > 0 ? await this.deps.processes() : [];
    const limits = this.config().limits;
    let reason: string | null = null;
    let runs: Run[] = [];
    this.#tx(() => {
      this.#stamp();
      const hold = this.#hold();
      if (!hold || hold.acquiredAt !== pre.hold?.acquiredAt || hold.session !== pre.hold.session) {
        return;
      }
      let activity: Activity | null = null;
      if (procs) {
        const now = this.deps.now();
        const live = this.#adopt(hold, procs);
        const servers = live.filter((r) => r.kind === 'server');
        let busy = live.some((r) => r.kind !== 'server');
        if (servers.length > 0) {
          const pids = new Set(servers.flatMap((r) => r.members.map((m) => m.pid)));
          const cpu = procs.filter((p) => pids.has(p.pid)).reduce((n, p) => n + p.cpu, 0);
          const seconds = hold.cpuAt === null ? 0 : (now - hold.cpuAt) / 1000;
          // A server just found counts as busy; after that, by the CPU it used since the last pass.
          if (hold.cpu === null || seconds <= 0 || (cpu - hold.cpu) / seconds >= CPU_ACTIVE) {
            busy = true;
          }
          this.db.query('UPDATE hold SET cpu = ?, cpu_at = ? WHERE id = 1').run(cpu, now);
        } else this.db.query('UPDATE hold SET cpu = NULL, cpu_at = NULL WHERE id = 1').run();
        if (busy) {
          this.db.query('UPDATE hold SET last_active = ? WHERE id = 1').run(now);
          hold.lastActive = now;
        }
        activity = { server: servers.length > 0, any: live.length > 0 };
      } else if (pre.runs.length === 0) activity = { server: false, any: false };
      reason = this.#reason(hold, activity, limits);
      if (reason) runs = this.#free(hold, 'reaped', reason);
    });
    if (runs.length > 0) await this.#stop(runs);
    return reason;
  }

  #stamp(): void {
    this.db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('last_reap', ?)")
      .run(String(this.deps.now()));
  }

  /**
   * Finds and refreshes the groups of the hold's heavy commands from a process list, and drops
   * the runs that are over; returns the runs with live processes. Inside a transaction.
   */
  #adopt(hold: Hold, procs: readonly Proc[]): Run[] {
    const now = this.deps.now();
    const runs = this.#runs();
    const taken = new Set(runs.map((r) => r.pgid).filter((g): g is number => g !== null));
    const byGroup = new Map<number, Proc[]>();
    for (const p of procs) byGroup.set(p.pgid, [...(byGroup.get(p.pgid) ?? []), p]);
    const live: Run[] = [];
    for (const run of runs) {
      if (run.pgid === null) {
        const leader =
          hold.pid === null
            ? undefined
            : procs
                .filter(
                  (p) =>
                    p.ppid === hold.pid &&
                    p.pgid === p.pid &&
                    !taken.has(p.pid) &&
                    p.start >= Math.floor(run.at / 1000) * 1000 - 1000 &&
                    holdsCommand(p.command, run.command),
                )
                .sort((a, b) => a.start - b.start)[0];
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
        if (run.members.length === 0) run.settled = true;
      }
      if (run.settled) {
        this.db.query('DELETE FROM runs WHERE id = ?').run(run.id);
        continue;
      }
      this.db
        .query('UPDATE runs SET pgid = ?, leader_start = ?, members = ? WHERE id = ?')
        .run(run.pgid, run.leaderStart, JSON.stringify(run.members), run.id);
      if (run.members.length > 0) live.push(run);
    }
    return live;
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
