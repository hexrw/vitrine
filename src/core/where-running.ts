// Where a Claude session that runs outside Vitrine runs: the terminal app, multiplexer, editor or
// SSH login that holds its process, read from that process's ancestors in one `ps` of the whole
// process table, with its terminal device and since when it runs (Claude Code's live session
// file). Nothing is guessed: a program the table below does not know is named by its own name,
// and a process with no terminal and nothing known above it runs in the background.
//
// Each process is read once and kept while it lives (keyed by pid and start time, so a reused pid
// is read again). A list only looks at what is kept (whereOf); a process not read yet is read in
// the background (whereSoon) and the listeners are told once it is, so a slow or failing `ps`
// never holds a request: such a session shows as "Running elsewhere" without details. The web
// server reads every live session's process when Claude Code's live files change (serve.ts).
import { basename } from 'node:path';
import type { LiveWhere, LiveWhereKind } from '../shared/types.ts';
import { runCommand } from './run.ts';

/** One line of `ps`: a process, its parent, its terminal and its program (a path on macOS). */
export interface ProcessRow {
  pid: number;
  ppid: number;
  tty: string | null;
  comm: string;
}

export type ProcessTable = ReadonlyMap<number, ProcessRow>;

/** What a live session's process is known by: Claude Code's live file's pid and start. */
export interface LiveProcess {
  pid: number;
  startedAt?: number | null;
}

// ------------------------------------------------------------------ the table of programs

export interface Program {
  name: string;
  kind: Exclude<LiveWhereKind, 'background' | 'unknown'>;
}

const entries = (kind: Program['kind'], list: [string, string[]][]) =>
  list.flatMap(([name, keys]) => keys.map((key) => [key, { name, kind }] as const));

/**
 * Well-known programs, by their own name in lower case: an app bundle's name on macOS, else the
 * executable's (Linux's `ps` cuts it at 15 characters, so some appear cut).
 */
const PROGRAMS = new Map<string, Program>([
  ...entries('terminal', [
    ['Terminal', ['terminal']],
    ['iTerm2', ['iterm', 'iterm2']],
    ['Ghostty', ['ghostty']],
    ['WezTerm', ['wezterm', 'wezterm-gui']],
    ['kitty', ['kitty']],
    ['Alacritty', ['alacritty']],
    ['Warp', ['warp', 'warpterminal']],
    ['Hyper', ['hyper']],
    ['Tabby', ['tabby']],
    ['Rio', ['rio']],
    ['foot', ['foot', 'footclient']],
    ['GNOME Terminal', ['gnome-terminal-server', 'gnome-terminal-', 'gnome-terminal']],
    ['Console', ['kgx']],
    ['Ptyxis', ['ptyxis', 'ptyxis-agent']],
    ['Konsole', ['konsole']],
    ['Xfce Terminal', ['xfce4-terminal']],
    ['Tilix', ['tilix']],
    ['Terminator', ['terminator']],
    ['xterm', ['xterm']],
    ['urxvt', ['urxvt', 'rxvt']],
    ['Windows Terminal', ['windowsterminal']],
  ]),
  ...entries('multiplexer', [
    ['tmux', ['tmux']],
    ['screen', ['screen']],
    ['Zellij', ['zellij']],
    ['herdr', ['herdr']],
    ['abduco', ['abduco']],
    ['dtach', ['dtach']],
  ]),
  ...entries('editor', [
    [
      'VS Code',
      ['visual studio code', 'code', 'code helper', 'code - insiders', 'code-insiders', 'codium'],
    ],
    ['Cursor', ['cursor']],
    ['Windsurf', ['windsurf']],
    ['Zed', ['zed', 'zed-editor']],
    ['IntelliJ IDEA', ['intellij idea', 'intellij idea ce', 'idea']],
    ['PyCharm', ['pycharm', 'pycharm ce']],
    ['WebStorm', ['webstorm']],
    ['GoLand', ['goland']],
    ['Android Studio', ['android studio']],
    ['Neovim', ['nvim']],
    ['Vim', ['vim']],
    ['Emacs', ['emacs']],
  ]),
  ...entries('ssh', [['SSH', ['sshd', 'sshd-session']]]),
]);

/** Where an ancestry ends: the system's first process. */
const ROOTS = new Set(['launchd', 'init', 'systemd', 'kernel_task']);

/** Programs that only pass a terminal on (shells and launchers): never named as the place. */
const PASSING = new Set([
  'sh',
  'bash',
  'zsh',
  'fish',
  'dash',
  'ksh',
  'tcsh',
  'csh',
  'nu',
  'xonsh',
  'login',
  'sudo',
  'su',
  'doas',
  'env',
  'nohup',
  'script',
  'caffeinate',
  'time',
  'timeout',
  'node',
  'bun',
  'npm',
  'npx',
  'bunx',
  'pnpm',
  'yarn',
  'volta',
  'volta-shim',
  'mise',
  'direnv',
  'claude',
]);

/** A program's own name: the outermost app bundle's on macOS, else the executable's, never a path. */
export function programName(comm: string): string {
  const bundle = /(?:^|\/)([^/]+)\.app(?:\/|$)/.exec(comm);
  if (bundle?.[1]) return bundle[1];
  return basename(comm.trim()).replace(/^-/, '');
}

const known = (program: string) => PROGRAMS.get(program.toLowerCase()) ?? null;

/** The table, by each program's own name in lower case: for tests that go over every entry. */
export const KNOWN_PROGRAMS: ReadonlyMap<string, Readonly<Program>> = PROGRAMS;

// ------------------------------------------------------------------ reading ps

/** The table `ps -A -o pid=,ppid=,tty=,comm=` prints; lines it cannot read are left out. */
export function parseProcessTable(text: string): Map<number, ProcessRow> {
  const table = new Map<number, ProcessRow>();
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const pid = Number(m[1]);
    const tty = m[3] ?? '';
    table.set(pid, {
      pid,
      ppid: Number(m[2]),
      tty: /^\?+$|^-$/.test(tty) ? null : tty,
      comm: m[4] ?? '',
    });
  }
  return table;
}

/** How long `ps` may take: past it the details stay unknown. */
export const PS_TIMEOUT_MS = 2000;

/** Reads every process's pid, parent, terminal and program; null when `ps` failed or was slow. */
export async function readProcessTable(timeoutMs = PS_TIMEOUT_MS): Promise<ProcessTable | null> {
  const bin = process.env.VITRINE_PS_BIN || 'ps';
  const out = await runCommand([bin, '-A', '-o', 'pid=,ppid=,tty=,comm='], {
    timeoutMs,
    stderr: 'ignore',
    graceMs: 200,
  });
  if (out.failed || out.timedOut || out.code !== 0) return null;
  const table = parseProcessTable(out.out);
  return table.size > 0 ? table : null;
}

// ------------------------------------------------------------------ the place

/** The process's ancestors, nearest first, up to (not with) the system's first process. */
function ancestors(table: ProcessTable, pid: number): ProcessRow[] {
  const out: ProcessRow[] = [];
  const seen = new Set<number>([pid]);
  let row = table.get(table.get(pid)?.ppid ?? -1);
  while (row && !seen.has(row.pid) && row.pid > 1 && !ROOTS.has(programName(row.comm))) {
    out.push(row);
    seen.add(row.pid);
    row = table.get(row.ppid);
  }
  return out;
}

interface Found {
  kind: LiveWhereKind;
  program: string;
  name: string;
}

/** The known programs up a process's ancestry, nearest first, each once. */
function knownAbove(table: ProcessTable, pid: number): (Found & { row: ProcessRow })[] {
  const out: (Found & { row: ProcessRow })[] = [];
  for (const row of ancestors(table, pid)) {
    const program = programName(row.comm);
    const hit = known(program);
    if (!hit || out.some((o) => o.name === hit.name)) continue;
    out.push({ ...hit, program, row });
  }
  return out;
}

/** The app at the top of an ancestry that no table names, when it is not a shell or a launcher. */
function topProgram(table: ProcessTable, pid: number): Found | null {
  const top = ancestors(table, pid).at(-1);
  if (!top) return null;
  const program = programName(top.comm);
  if (!program || PASSING.has(program.toLowerCase())) return null;
  return { kind: 'unknown', program, name: program };
}

/**
 * The terminal a multiplexer is attached from: the place of each of its clients (its processes
 * with a terminal), when there is one server and all its clients agree. Null when detached, when
 * its clients sit in different places, or when more than one server runs.
 */
function attachedFrom(table: ProcessTable, server: ProcessRow): Found | null {
  const program = programName(server.comm).toLowerCase();
  const same = [...table.values()].filter((r) => programName(r.comm).toLowerCase() === program);
  const servers = same.filter((r) => r.tty === null);
  if (servers.length !== 1 || servers[0]?.pid !== server.pid) return null;
  const places = new Map<string, Found>();
  for (const client of same) {
    if (client.tty === null) continue;
    const outer = knownAbove(table, client.pid).find((f) => f.kind !== 'multiplexer');
    const place = outer ?? topProgram(table, client.pid);
    if (!place) return null;
    places.set(place.name, place);
  }
  return places.size === 1 ? ([...places.values()][0] ?? null) : null;
}

/**
 * Where a process runs, from a process table: the nearest known program above it (a terminal
 * app, a multiplexer, an editor, an SSH login) and what that one runs in when it is known; else
 * the app at the top of its ancestry by its own name; else, with no terminal, the background.
 * Null when the process is not in the table (it ended).
 */
export function placeOf(table: ProcessTable, proc: LiveProcess): LiveWhere | null {
  const self = table.get(proc.pid);
  if (!self) return null;
  const base = { tty: self.tty, pid: proc.pid, since: proc.startedAt ?? null };
  const chain = knownAbove(table, proc.pid);
  const near = chain[0];
  if (near) {
    let inside: Found | null = chain.find((f, i) => i > 0 && f.kind !== near.kind) ?? null;
    if (!inside && near.kind === 'multiplexer') inside = attachedFrom(table, near.row);
    return {
      kind: near.kind,
      program: near.program,
      name: near.name,
      inside: inside ? { kind: inside.kind, name: inside.name } : null,
      ...base,
    };
  }
  const top = topProgram(table, proc.pid);
  if (top) return { kind: top.kind, program: top.program, name: top.name, inside: null, ...base };
  return {
    kind: self.tty === null ? 'background' : 'unknown',
    program: null,
    name: null,
    inside: null,
    ...base,
  };
}

// ------------------------------------------------------------------ in words

/** The word for the concept, the pages' as well (TERMINAL.elsewhere in the web app's glossary). */
export const RUNNING_ELSEWHERE = 'Running elsewhere';

/**
 * Where, as commands and the helper say it: "in kitty", "in tmux inside iTerm2", "in tmux over
 * SSH", "over SSH", "in the background, with no terminal"; null when nothing names the place. The
 * Sessions page says the same with its glossary's words (web/src/lib/where-running.ts).
 */
export function wherePhrase(w: LiveWhere | null | undefined): string | null {
  if (!w) return null;
  if (w.kind === 'background') return 'in the background, with no terminal';
  if (w.kind === 'ssh') return 'over SSH';
  if (!w.name) return null;
  const around = w.inside
    ? w.inside.kind === 'ssh'
      ? ' over SSH'
      : ` inside ${w.inside.name}`
    : '';
  return `in ${w.name}${around}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A time as commands write it: 10:02 today, else with its date. */
function clockOf(ms: number, now: number): string {
  const d = new Date(ms);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === new Date(now).toDateString()) return time;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`;
}

/**
 * The whole line: "Running elsewhere: in Terminal, since 10:02 (pid 4711, ttys003)"; only
 * "Running elsewhere" when nothing was read.
 */
export function whereLine(w: LiveWhere | null | undefined, now = Date.now()): string {
  if (!w) return RUNNING_ELSEWHERE;
  const head = [wherePhrase(w), w.since ? `since ${clockOf(w.since, now)}` : null]
    .filter(Boolean)
    .join(', ');
  const ids = [`pid ${w.pid}`, w.tty].filter(Boolean).join(', ');
  return head ? `${RUNNING_ELSEWHERE}: ${head} (${ids})` : `${RUNNING_ELSEWHERE} (${ids})`;
}

// ------------------------------------------------------------------ kept while the process lives

const keyOf = (p: LiveProcess) => `${p.pid}:${p.startedAt ?? ''}`;

const kept = new Map<string, LiveWhere>();
const listeners = new Set<() => void>();
/** Moves whenever a place is kept or forgotten. */
let places = 0;
const waiting = new Map<string, LiveProcess>();
let reading: Promise<void> | null = null;
/** When `ps` last failed: no new read is started for a while after, so a list never keeps trying. */
let failedAt = 0;
const RETRY_MS = 30_000;
let reader: (timeoutMs?: number) => Promise<ProcessTable | null> = readProcessTable;

/** Where a live session's process runs, as read before; null when not read (yet). Never waits. */
export function whereOf(proc: LiveProcess | null | undefined): LiveWhere | null {
  return proc ? (kept.get(keyOf(proc)) ?? null) : null;
}

/** whereOf, starting a read in the background when this process was not read yet. */
export function whereSoon(proc: LiveProcess | null | undefined): LiveWhere | null {
  if (!proc) return null;
  const found = kept.get(keyOf(proc));
  if (found) return found;
  if (Date.now() - failedAt >= RETRY_MS) {
    waiting.set(keyOf(proc), proc);
    void drain();
  }
  return null;
}

/** Changes when whereOf may answer something new. */
export const whereVersion = (): number => places;

/** Told once a read in the background found something new. */
export function onWhereChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function drain(): Promise<void> {
  if (reading) return reading;
  reading = (async () => {
    while (waiting.size > 0) {
      const batch = [...waiting.values()];
      waiting.clear();
      if (await fill(batch)) for (const listener of listeners) listener();
    }
  })().finally(() => {
    reading = null;
  });
  return reading;
}

/** Reads the processes not read yet; true when something new was kept. */
async function fill(procs: readonly LiveProcess[], timeoutMs?: number): Promise<boolean> {
  const missing = procs.filter((p) => !kept.has(keyOf(p)));
  if (missing.length === 0) return false;
  const table = await reader(timeoutMs);
  if (!table) {
    failedAt = Date.now();
    return false;
  }
  failedAt = 0;
  let changed = false;
  for (const p of missing) {
    const place = placeOf(table, p);
    if (place) {
      kept.set(keyOf(p), place);
      places++;
      changed = true;
    }
  }
  return changed;
}

/**
 * Reads the processes not read yet and waits for it, at most `timeoutMs`: for answers that wait
 * anyway (a command, the herdr import's plan). Never throws; what could not be read stays unknown.
 */
export async function whereNow(
  procs: Iterable<LiveProcess>,
  timeoutMs = PS_TIMEOUT_MS,
): Promise<void> {
  if (await fill([...procs], timeoutMs)) for (const listener of listeners) listener();
}

/**
 * Brings what is kept up to date with the live sessions' processes: reads those not read yet (one
 * `ps`) and forgets those no longer live. True when something changed. For the server's watch of
 * Claude Code's live files and for a command that answers once (`vitrine session list`).
 */
export async function refreshWhere(
  live: Iterable<LiveProcess>,
  timeoutMs = PS_TIMEOUT_MS,
): Promise<boolean> {
  const procs = [...live].filter((p) => Number.isInteger(p.pid) && p.pid > 0);
  const now = new Set(procs.map(keyOf));
  let changed = false;
  for (const key of [...kept.keys()]) {
    if (!now.has(key)) {
      kept.delete(key);
      places++;
      changed = true;
    }
  }
  if (await fill(procs, timeoutMs)) changed = true;
  if (changed) for (const listener of listeners) listener();
  return changed;
}

/** Tests: how the process table is read, and nothing kept. */
export function resetWhere(read?: (timeoutMs?: number) => Promise<ProcessTable | null>): void {
  kept.clear();
  waiting.clear();
  failedAt = 0;
  reader = read ?? readProcessTable;
}
