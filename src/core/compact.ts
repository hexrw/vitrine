// Self-compaction (docs/compaction.md): how full a session's context is, where Claude Code
// compacts it by itself, when Vitrine reminds Claude to compact the session itself first, and
// where handoffs are written. Reads of files, and the handoff's write for `vitrine compact`; the
// hooks (src/hooks/compact.ts), the command (src/cli/compact.ts) and the server use it.
//
// What Claude Code does (its documentation for 2.1.341, checked against transcripts):
// - It compacts automatically about 33k tokens below the session's auto-compact window: 967k of
//   1M and 972k were seen, 367k of the 400k `auto` window. The window is, first that says:
//   CLAUDE_CODE_AUTO_COMPACT_WINDOW; the `--autocompact` flag (invisible here); a settings file's
//   modelSettings[<model>].autoCompactWindow, then its autoCompactWindow (managed settings, then
//   local, project, user); else `auto`: 400k on models with a native 1M window, 200k with
//   CLAUDE_CODE_DISABLE_1M_CONTEXT, the model's window otherwise. It is never more than the
//   model's window. DISABLE_AUTO_COMPACT (or DISABLE_COMPACT) and autoCompactEnabled: false turn
//   automatic compaction off; CLAUDE_AUTOCOMPACT_PCT_OVERRIDE moves it to a percentage of the
//   window and makes a native 1M model's default window 1M.
// - Idle compaction also compacts a conversation left about an hour once it holds 200k tokens.
// - The status line's used_percentage is the context as a share of the auto-compact window, the
//   share the reminders count in.
import {
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { parse } from 'jsonc-parser';
import { stateFile } from '../hooks/state.ts';
import type { CompactHost } from './compact-store.ts';
import type { Db } from './db.ts';
import { getHosted, type HostedRow, lifecycleOf, TERMINAL_ENV } from './hosted.ts';
import { KeptFiles } from './kept-file.ts';
import { claudeDir } from './paths.ts';
import { locate } from './projects.ts';
import { contextWindow, replyMeta, stateLineKind } from './session-state.ts';
import { managedSettingsFile } from './skill-settings.ts';

type Json = Record<string, unknown>;
type Env = Record<string, string | undefined>;
const obj = (v: unknown): Json | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;

// ------------------------------------------------------------ where Claude Code compacts

/** How far below its auto-compact window Claude Code compacts. */
export const AUTO_MARGIN = 33_000;
/** The smallest auto-compact window Claude Code takes. */
export const MIN_WINDOW = 100_000;
/** The `auto` window of models with a native 1M context window. */
export const AUTO_1M = 400_000;
/** Models with a native 1M window (Fable, Opus 4.7 and later, Sonnet 5 and later, Haiku 5.5). */
const NATIVE_1M = /^claude-(fable|opus-(4-[7-9]|[5-9])|sonnet-[5-9]|haiku-(5-[5-9]|[6-9]))/;

const truthy = (v: string | undefined) => v !== undefined && /^(1|true|yes|on)$/i.test(v.trim());

/**
 * A token count as Claude Code takes it: 200000, 200k, 1M (a bare number is tokens). Null when it
 * is not one.
 */
export function parseTokens(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== 'string') return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*([kKmM]?)\s*$/.exec(value);
  if (!m) return null;
  const unit = m[2]?.toLowerCase() === 'k' ? 1000 : m[2]?.toLowerCase() === 'm' ? 1_000_000 : 1;
  const n = Math.round(Number(m[1]) * unit);
  return n > 0 ? n : null;
}

/** A model's context window: Claude Code's model list, a `[1m]` id, a native 1M model, else 200k. */
export function modelWindow(model: string | null, now = Date.now()): number {
  const known = contextWindow(model, now);
  if (known) return known;
  return model && NATIVE_1M.test(model) ? 1_000_000 : 200_000;
}

export interface CompactPoint {
  /** The auto-compact window; the model's window when automatic compaction is off. */
  window: number;
  /** About where Claude Code compacts by itself; null when its automatic compaction is off. */
  autoAt: number | null;
  /** What decided the window. */
  from: 'env' | 'settings' | 'default' | 'off';
}

/**
 * Where Claude Code compacts a session by itself, from its model, the model's window, the
 * session's environment and its settings files (highest precedence first).
 */
export function compactPoint(
  model: string | null,
  window: number,
  env: Env,
  settings: readonly Json[],
): CompactPoint {
  const enabled = settings.find(
    (s) => typeof s.autoCompactEnabled === 'boolean',
  )?.autoCompactEnabled;
  if (truthy(env.DISABLE_AUTO_COMPACT) || truthy(env.DISABLE_COMPACT) || enabled === false) {
    return { window, autoAt: null, from: 'off' };
  }
  const pct = Number(env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE);
  const override = Number.isFinite(pct) && pct >= 1 && pct <= 100 ? pct : null;
  const capped = (n: number) => Math.min(Math.max(n, MIN_WINDOW), window);
  let chosen: number | null = null;
  let from: CompactPoint['from'] = 'default';
  const fromEnv = parseTokens(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW);
  if (fromEnv) {
    chosen = capped(fromEnv);
    from = 'env';
  } else {
    for (const s of settings) {
      const own = model ? obj(obj(s.modelSettings)?.[model])?.autoCompactWindow : undefined;
      const set = parseTokens(own) ?? parseTokens(s.autoCompactWindow);
      if (set) {
        chosen = capped(set);
        from = 'settings';
        break;
      }
    }
  }
  if (chosen === null) {
    const native = window >= 1_000_000 && !/\[1m\]$/i.test(model ?? '');
    if (truthy(env.CLAUDE_CODE_DISABLE_1M_CONTEXT) && window > 200_000) chosen = 200_000;
    else chosen = native && override === null ? Math.min(AUTO_1M, window) : window;
  }
  const autoAt = Math.max(
    0,
    Math.min(chosen - AUTO_MARGIN, override === null ? chosen : (chosen * override) / 100),
  );
  return { window: chosen, autoAt, from };
}

/** Reads a settings file leniently (comments, trailing commas); null when it is not there. */
function readSettings(path: string): Json | null {
  try {
    if (statSync(path).size > 1 << 20) return null;
    return obj(parse(readFileSync(path, 'utf8'), [], { allowTrailingComma: true }));
  } catch {
    return null;
  }
}

/**
 * The settings files Claude Code reads for a session in `cwd`, highest precedence first: managed,
 * local (the checkout's, then the main checkout's for a worktree), project, user.
 */
export function settingsFiles(cwd: string | null): string[] {
  const files: string[] = [];
  const managed = managedSettingsFile();
  if (managed) files.push(managed);
  if (cwd) {
    const where = locate(cwd);
    const root = where.worktreeRoot ?? where.mainRoot ?? cwd;
    files.push(join(root, '.claude', 'settings.local.json'));
    if (where.mainRoot && where.mainRoot !== root) {
      files.push(join(where.mainRoot, '.claude', 'settings.local.json'));
    }
    files.push(join(root, '.claude', 'settings.json'));
  }
  files.push(join(claudeDir(), 'settings.json'));
  return files;
}

/**
 * The point for a session: its model, its folder's settings files and the given environment, with
 * the variables those files' `env` blocks set over it, as Claude Code applies them (a hook already
 * has them; the server does not).
 */
export function sessionPoint(
  model: string | null,
  cwd: string | null,
  env: Env = process.env,
  now = Date.now(),
): CompactPoint {
  const settings = settingsFiles(cwd)
    .map(readSettings)
    .filter((s): s is Json => s !== null);
  const fromFiles: Env = {};
  for (const s of [...settings].reverse()) {
    for (const [key, value] of Object.entries(obj(s.env) ?? {})) {
      if (typeof value === 'string') fromFiles[key] = value;
    }
  }
  return compactPoint(model, modelWindow(model, now), { ...env, ...fromFiles }, settings);
}

const POINT_KEPT_MS = 30_000;
/** As many sessions as a list may name at once: with fewer kept, each answer would read all again. */
const KEPT_SESSIONS = 2000;
const points = new Map<string, { at: number; point: CompactPoint }>();

/** sessionPoint, kept 30 s per model and folder: the Activity panel asks every 1.5 s. */
export function cachedPoint(
  model: string | null,
  cwd: string | null,
  now = Date.now(),
): CompactPoint {
  const key = `${model}\n${cwd}`;
  const kept = points.get(key);
  if (kept && now - kept.at < POINT_KEPT_MS) return kept.point;
  const point = sessionPoint(model, cwd, process.env, now);
  if (points.size >= KEPT_SESSIONS) points.clear();
  points.set(key, { at: now, point });
  return point;
}

/**
 * The window a session's context is counted in, wherever a share of it shows (the State section,
 * the reminders), as Claude Code's status line counts `used_percentage`: the auto-compact window
 * of the session's model (its newest reply's, as the transcript records it) in the session's own
 * environment. The hooks run in that environment and keep the point they found with the model
 * (compact.json); the server, which does not, takes that one for the same model, and otherwise
 * works it out from the folder's settings files in its own environment.
 */
export function sessionWindow(
  sessionId: string,
  model: string | null,
  cwd: string | null,
  now = Date.now(),
): CompactPoint {
  const kept = hookPoint(sessionId, model);
  return kept ?? cachedPoint(model, cwd, now);
}

const FROM: readonly CompactPoint['from'][] = ['env', 'settings', 'default', 'off'];

/** The file hookPoint reads for a session. */
export const hookPointFile = (sessionId: string): string | null =>
  stateFile(sessionId, 'compact.json');

/** What each session's hooks saved, as parsed; null when there is none or it cannot be read. */
const saidByHooks = new KeptFiles<Json | null>((path) => {
  try {
    return obj(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return null;
  }
});

/** The point the session's hooks found last, when it is for this model. */
function hookPoint(sessionId: string, model: string | null): CompactPoint | null {
  if (!model) return null;
  try {
    const path = hookPointFile(sessionId);
    const saved = path ? saidByHooks.get(path) : null;
    const size = saved?.window;
    const autoAt = saved?.autoAt;
    if (saved?.model !== model || typeof size !== 'number' || !(size > 0)) return null;
    const from = FROM.find((f) => f === saved?.from) ?? (autoAt === null ? 'off' : 'default');
    return {
      window: size,
      autoAt: typeof autoAt === 'number' && autoAt >= 0 ? autoAt : null,
      from,
    };
  } catch {
    return null;
  }
}

/** Forgets the points kept (tests). */
export function forgetPoints(): void {
  points.clear();
  saidByHooks.clear();
}

// ------------------------------------------------------------ how full the context is

export interface ContextNow {
  /** Tokens in the context after the newest reply (or the newest compaction's result). */
  tokens: number;
  /** The newest reply's model. */
  model: string | null;
  /** The reading is a compaction's result (`postTokens`), newer than every reply. */
  compacted?: boolean;
}

const FIRST_READ = 256 << 10;
const LAST_READ = 4 << 20;

/** The last `bytes` of a file (all of it when shorter), and whether that is the whole file. */
export function tail(path: string, bytes: number): { text: Buffer; whole: boolean } | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    const size = statSync(path).size;
    const start = Math.max(0, size - bytes);
    const text = Buffer.alloc(size - start);
    let read = 0;
    while (read < text.length) {
      const n = readSync(fd, text, read, text.length - read, start + read);
      if (n <= 0) break;
      read += n;
    }
    return { text: text.subarray(0, read), whole: start === 0 };
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

const POST_TOKENS = /"postTokens":(\d+)/;

function scan(text: Buffer, whole: boolean): ContextNow | null {
  let end = text.length;
  let tokens: number | null = null;
  let model: string | null = null;
  let compacted = false;
  while (end > 0) {
    const nl = text.lastIndexOf(10, end - 1);
    const begin = nl + 1;
    if (nl < 0 && !whole) break; // the first line was cut
    const line = text.subarray(begin, end);
    end = Math.max(nl, 0);
    if (line.length < 20) continue;
    const start = line.toString('latin1', 0, Math.min(line.length, 1024));
    const kind = stateLineKind(start);
    if (kind === 'system' && tokens === null && start.includes('"compact_boundary"')) {
      tokens = Number(POST_TOKENS.exec(line.toString('latin1', 0, 4096))?.[1] ?? 0);
      compacted = true;
    } else if (kind === 'reply') {
      const meta = replyMeta(line, start);
      if (meta.tokens !== null && tokens === null) tokens = meta.tokens;
      if (meta.model && meta.model !== '<synthetic>') model ??= meta.model;
    }
    if (tokens !== null && model !== null) break;
  }
  return tokens === null ? null : { tokens, model, ...(compacted ? { compacted } : {}) };
}

/**
 * How full a session's context is, from its transcript's end: the newest reply of the main
 * conversation, or the newest compaction when it came after. Reads 256 KB, 4 MB at most.
 */
export function readContext(path: string | null): ContextNow | null {
  if (!path) return null;
  const first = tail(path, FIRST_READ);
  if (!first) return null;
  const found = scan(first.text, first.whole);
  if (found?.model || first.whole) return found;
  const more = tail(path, LAST_READ);
  return more ? (scan(more.text, more.whole) ?? found) : found;
}

/** Each transcript's reading, kept until the file changes. */
const readings = new Map<string, { size: number; mtime: number; found: ContextNow | null }>();

/**
 * How full a session's context is, as every place shows it (the Sessions list's rows, the bar,
 * the send confirm): the newest reply's tokens or a newer compaction's result (readContext, as the
 * reminders read it) in the window its reminders count in (sessionWindow), as of the transcript's
 * last write. The file is read again only when its size or time changed. Null when nothing says.
 */
export function sessionContext(
  sessionId: string,
  path: string | null,
  cwd: string | null,
  now = Date.now(),
): { tokens: number; window: number | null; at: number | null } | null {
  if (!path) return null;
  let size = 0;
  let mtime = 0;
  try {
    const stat = statSync(path);
    size = stat.size;
    mtime = Math.round(stat.mtimeMs);
  } catch {
    return null;
  }
  let kept = readings.get(path);
  if (!kept || kept.size !== size || kept.mtime !== mtime) {
    if (readings.size >= KEPT_SESSIONS) readings.clear();
    kept = { size, mtime, found: readContext(path) };
    readings.set(path, kept);
  }
  const found = kept.found;
  if (!found || !(found.tokens > 0)) return null;
  const { window } = sessionWindow(sessionId, found.model, cwd, now);
  return { tokens: found.tokens, window: window > 0 ? window : null, at: mtime || null };
}

// ------------------------------------------------------------ the reminders

/** Points before where Claude Code compacts at which the reminder says it is near. */
export const NEAR_POINTS = 10;

export interface ReminderState {
  /** Counts the drops (compactions, /clear) seen: a new count starts the levels again. */
  epoch: number;
  level: number;
  late: boolean;
  tokens: number;
  /**
   * The last reading was a compaction's result: the next reply's reading, once Claude Code has
   * rebuilt the context (system prompt, tools, instructions, the summary), is the new floor.
   */
  fresh?: boolean;
}

export const NO_REMINDER: ReminderState = { epoch: 0, level: 0, late: false, tokens: 0 };

/** The context's size as a percentage of the point's window. */
export const shareOf = (tokens: number, point: CompactPoint) =>
  point.window > 0 ? (tokens * 100) / point.window : 0;

/**
 * What a reading means for the reminders: past `at` percent of the window, level 1, and one
 * level more for each further `every` points; `late` once within NEAR_POINTS of where Claude
 * Code compacts (or of the window, with automatic compaction off). A reminder goes out when the
 * level rises or `late` begins. A drop to under 70% of the last reading (a compaction, /clear)
 * starts over. After a compaction (`compacted`: the reading is its result) the first reply's
 * reading sets the levels without a reminder, so a context whose fixed part alone is past the
 * threshold is not told to compact again at once.
 */
export function nextReminder(
  prev: ReminderState,
  tokens: number,
  point: CompactPoint,
  at: number,
  every: number,
  compacted = false,
): { state: ReminderState; remind: 'level' | 'late' | null } {
  const dropped = prev.tokens > 0 && tokens < prev.tokens * 0.7;
  const base: ReminderState = dropped ? { ...NO_REMINDER, epoch: prev.epoch + 1 } : prev;
  if (compacted) return { state: { ...base, tokens, fresh: true }, remind: null };
  const share = shareOf(tokens, point);
  const level = share + 1e-9 < at ? 0 : 1 + Math.floor((share - at) / Math.max(1, every) + 1e-9);
  const edge = point.autoAt ?? point.window;
  const late = tokens >= edge - (NEAR_POINTS / 100) * point.window;
  if (base.fresh) {
    return { state: { epoch: base.epoch, level, late, tokens }, remind: null };
  }
  const remind = late && !base.late ? 'late' : level > base.level ? 'level' : null;
  return {
    state: {
      epoch: base.epoch,
      level: Math.max(level, base.level),
      late: late || base.late,
      tokens,
    },
    remind,
  };
}

/** 640k, 1.2M. */
export function tokenWords(n: number): string {
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(2))}M`;
  return `${Math.round(n / 1000)}k`;
}

/** The one command the vitrine-compact skill shows, in the words the reminders use. */
const ONE_COMMAND = 'vitrine compact "<focus>" with the handoff as a here-document';

/** The reminder: a small fixed text with the numbers in it. */
export function reminderText(tokens: number, point: CompactPoint, late: boolean): string {
  const size = `${tokenWords(tokens)} tokens, ${Math.round(shareOf(tokens, point))}% of`;
  const of =
    point.autoAt === null
      ? `the ${tokenWords(point.window)} context window (automatic compaction is off)`
      : `the ${tokenWords(point.window)} at which Claude Code compacts by itself`;
  if (late) {
    return (
      `Vitrine note: this session's context is getting full: ${size} ${of}, which is near. ` +
      'Keep finishing the task at hand, but save its handoff now so it comes back after any ' +
      'compaction: vitrine compact --save-only with the handoff as a here-document (the ' +
      'vitrine-compact skill shows it). Once the task is done, compact the session yourself ' +
      'with that skill.'
    );
  }
  return (
    `Vitrine note: this session's context is getting full: ${size} ${of}. Not mid-task; once ` +
    'the task at hand is finished and verified, and before you end a turn to wait on the ' +
    'person, compact the session yourself, without asking: load the vitrine-compact skill and ' +
    `run its one command, ${ONE_COMMAND}.`
  );
}

/** At the end of a turn after an unanswered reminder: a small fixed text with the numbers. */
export function stopText(tokens: number, point: CompactPoint): string {
  const size = `${tokenWords(tokens)} tokens, ${Math.round(shareOf(tokens, point))}% of`;
  const of =
    point.autoAt === null
      ? `the ${tokenWords(point.window)} context window`
      : `the ${tokenWords(point.window)} at which Claude Code compacts by itself`;
  return (
    `Vitrine note, before this turn ends: this session's context is getting full (${size} ` +
    `${of}) and you were reminded to compact. If the task at hand is finished and verified, or ` +
    'the person is next, compact the session now, without asking (the person set Vitrine up ' +
    `for this): load the vitrine-compact skill and run its one command, ${ONE_COMMAND}. ` +
    'Mid-task, end the turn as you meant to.'
  );
}

// ------------------------------------------------------------------ where it runs

/** Where a session runs, as far as Vitrine typing /compact into it goes. */
export interface CompactPlace {
  host: CompactHost;
  target: string | null;
  /** Why it cannot type into this session, for host none. */
  why: string | null;
}

/**
 * Where session `sid` runs, from the environment of the process asking (a hook or `vitrine
 * compact`, both started by the session): a Vitrine terminal ($VITRINE_TERMINAL) that runs this
 * session, or a herdr pane ($HERDR_PANE_ID) with herdr on PATH. Anywhere else (a terminal of the
 * person's own) Vitrine cannot type into it. One read of the store at most and no network call, so
 * the hooks decide with it which reminder a session gets.
 */
export function compactPlace(
  db: Db,
  sid: string,
  env: Record<string, string | undefined> = process.env,
): CompactPlace {
  const terminal = env[TERMINAL_ENV];
  if (terminal) {
    const row = getHosted(db, terminal);
    if (!row) return { host: 'none', target: null, why: `no Vitrine terminal ${terminal}` };
    if (row.claudeSessionId && row.claudeSessionId !== sid) {
      return {
        host: 'none',
        target: null,
        why: 'this Vitrine terminal runs another Claude session (is this a claude inside it?)',
      };
    }
    return { host: 'vitrine', target: terminal, why: null };
  }
  const pane = env.HERDR_PANE_ID;
  if (pane) {
    if (env.VITRINE_HERDR_BIN || Bun.which('herdr')) {
      return { host: 'herdr', target: pane, why: null };
    }
    return { host: 'none', target: null, why: 'herdr is not on PATH' };
  }
  return {
    host: 'none',
    target: null,
    why: 'this session runs in neither a Vitrine terminal nor a herdr pane',
  };
}

/** How full the context is, and of what, in the reminders' words. */
function fullness(tokens: number, point: CompactPoint): string {
  const size = `${tokenWords(tokens)} tokens, ${Math.round(shareOf(tokens, point))}% of`;
  return point.autoAt === null
    ? `${size} the ${tokenWords(point.window)} context window`
    : `${size} the ${tokenWords(point.window)} at which Claude Code compacts by itself`;
}

/** The checkpoint a session that cannot be compacted by Vitrine saves, in the reminders' words. */
const SAVE_ONLY =
  'save its handoff with vitrine compact --save-only and the handoff as a here-document (the ' +
  'vitrine-compact skill shows it)';

/**
 * The reminder for a session Vitrine cannot type into (compactPlace: host none), at the same
 * thresholds: its context is getting full, so it saves its handoff and asks its person to run
 * /compact themselves, as the vitrine-compact skill says for a session it cannot type into.
 */
export function selfReminderText(
  tokens: number,
  point: CompactPoint,
  late: boolean,
  why: string,
): string {
  const head =
    `Vitrine note: this session's context is getting full: ${fullness(tokens, point)}` +
    `${late ? ', which is near' : ''}. Vitrine cannot type /compact into this session (${why}).`;
  if (late) {
    return (
      `${head} Keep finishing the task at hand, but ${SAVE_ONLY} now; once the task is done, ` +
      "give the person the handoff's path and ask them to run /compact <focus> themselves."
    );
  }
  return (
    `${head} Not mid-task; once the task at hand is finished and verified, ${SAVE_ONLY}, then ` +
    "give the person the handoff's path and ask them to run /compact <focus> themselves."
  );
}

/** The end-of-turn nudge for a session Vitrine cannot type into, after an unanswered reminder. */
export function selfStopText(tokens: number, point: CompactPoint, why: string): string {
  return (
    `Vitrine note, before this turn ends: this session's context is getting full ` +
    `(${fullness(tokens, point)}) and you were reminded. Vitrine cannot type /compact into this ` +
    `session (${why}). If the task at hand is finished and verified, or the person is next, ` +
    `${SAVE_ONLY} now, give the person its path and ask them to run /compact <focus> ` +
    'themselves. Mid-task, end the turn as you meant to.'
  );
}

// ------------------------------------------------------------ a hosted session that stopped

/**
 * What the run that types /compact does with a hosted session that is not running when it would
 * type: wake it (the daemon's prompt call wakes a session in its turn in the wake queue, as an
 * answer sent now does) only when the daemon stopping put it to sleep, which nobody chose; give
 * up, saying why, when the owner stopped or archived it, the idle rule put it to sleep, or Claude
 * ended.
 */
export function notRunning(row: HostedRow): { wake: true } | { wake: false; why: string } {
  const life = lifecycleOf(row);
  if (life.archivedAt !== null) return { wake: false, why: 'the session was archived' };
  if (row.state === 'sleeping') {
    if (life.sleptWhy === 'idle') {
      return { wake: false, why: 'the session went to sleep after being idle' };
    }
    if (life.sleptWhy === null) return { wake: true };
    return { wake: false, why: 'the session was put to sleep' };
  }
  const why =
    row.exitReason === 'stopped'
      ? 'the session was stopped'
      : row.exitReason === 'crashed'
        ? 'Claude ended unexpectedly'
        : 'Claude exited';
  return { wake: false, why };
}

// ------------------------------------------------------------ handoffs

/** A project's Claude Code settings can place its handoffs with this variable. */
export const HANDOFF_ENV = 'VITRINE_HANDOFF_DIR';

const expandHome = (path: string, home: string) =>
  path === '~' ? home : path.startsWith('~/') ? join(home, path.slice(2)) : path;

/**
 * Where a session in `cwd` writes its handoffs: $VITRINE_HANDOFF_DIR, else the setting, else
 * `.claude/handoffs`; a relative one counts from the project's main checkout, so a worktree's
 * handoffs outlive it. `fallback` is true for the default folder.
 */
export function handoffDir(
  cwd: string,
  setting: string,
  env: Env = process.env,
  home = homedir(),
): { dir: string; fallback: boolean } {
  const where = locate(cwd);
  const root = where.mainRoot ?? cwd;
  const chosen = env[HANDOFF_ENV]?.trim() || setting.trim();
  if (!chosen) return { dir: join(root, '.claude', 'handoffs'), fallback: true };
  const path = expandHome(chosen, home);
  return { dir: isAbsolute(path) ? resolve(path) : resolve(root, path), fallback: false };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A handoff's file name: `<date>-<hhmm>-<first 8 of the session id>.md`, in local time. */
export function handoffName(sid: string, at: Date): string {
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  return `${day}-${pad(at.getHours())}${pad(at.getMinutes())}-${sid.slice(0, 8)}.md`;
}

/**
 * The most a handoff may hold. One that comes back whole after a compaction is under about 7,800
 * characters (HANDOFF_NOTE_MAX in src/hooks/compact.ts), and Claude Code asks before running any
 * command over 10,000 characters, a here-document included; past this it is not a handoff.
 */
export const HANDOFF_MAX_BYTES = 50_000;

/** Why a handoff cannot be taken (empty, too long); null when it can. */
export function checkHandoff(body: Uint8Array): string | null {
  if (Buffer.from(body).toString('utf8').trim() === '') return 'the handoff is empty';
  if (body.byteLength > HANDOFF_MAX_BYTES) {
    return (
      `the handoff is ${Math.ceil(body.byteLength / 1000)} kB, at most ` +
      `${HANDOFF_MAX_BYTES / 1000} kB: keep facts, paths, ids and next steps`
    );
  }
  return null;
}

/**
 * Saves a session's handoff, as given, at the rule's path in `where` (the folder made, the default
 * one kept out of git) and returns that path. Written by Vitrine's own command, so no file
 * permission of Claude Code's is asked for.
 */
export function saveHandoff(
  where: { dir: string; fallback: boolean },
  sid: string,
  body: Uint8Array,
  at = new Date(),
): string {
  prepareHandoffDir(where);
  const path = resolve(where.dir, handoffName(sid, at));
  writeFileSync(path, body);
  return path;
}

/** Makes the folder; the default one gets a .gitignore that keeps it out of the repository. */
export function prepareHandoffDir(where: { dir: string; fallback: boolean }): void {
  mkdirSync(where.dir, { recursive: true });
  if (!where.fallback) return;
  const ignore = join(where.dir, '.gitignore');
  try {
    writeFileSync(ignore, '*\n', { flag: 'wx' });
  } catch {
    // there already
  }
}

/**
 * The newest handoff of a session in `dir`, modified at or after `since`: a Markdown file whose
 * name ends with the session id's first 8 characters (as this module names them) or holds the
 * whole id.
 */
export function latestHandoff(
  dir: string,
  sid: string,
  since = 0,
): { path: string; mtimeMs: number } | null {
  const short = `-${sid.slice(0, 8)}.md`;
  let best: { path: string; mtimeMs: number } | null = null;
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  for (const name of names) {
    if (!name.endsWith('.md') || !(name.endsWith(short) || name.includes(sid))) continue;
    try {
      const path = join(dir, basename(name));
      const st = statSync(path);
      if (!st.isFile() || st.mtimeMs < since) continue;
      if (!best || st.mtimeMs > best.mtimeMs) best = { path, mtimeMs: st.mtimeMs };
    } catch {
      // gone
    }
  }
  return best;
}

const BOUNDARY_AT = /"timestamp":"([^"]{10,40})"/;

/**
 * The newest compaction in a transcript's last megabyte made at or after `since`: its time and
 * trigger. Null when there is none (yet).
 */
export function compactionSince(
  path: string | null,
  since: number,
): { at: number; trigger: string | null; before: number | null; after: number | null } | null {
  if (!path) return null;
  const read = tail(path, 1 << 20);
  if (!read) return null;
  const lines = read.text.toString('utf8').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? '';
    if (!line.includes('"compact_boundary"') || line.includes('"isSidechain":true')) continue;
    const at = Date.parse(BOUNDARY_AT.exec(line)?.[1] ?? '');
    if (!Number.isFinite(at) || at < since - 2000) return null;
    const num = (key: string) => {
      const m = new RegExp(`"${key}":(\\d+)`).exec(line);
      return m ? Number(m[1]) : null;
    };
    return {
      at,
      trigger: /"trigger":"(\w+)"/.exec(line)?.[1] ?? null,
      before: num('preTokens'),
      after: num('postTokens'),
    };
  }
  return null;
}
