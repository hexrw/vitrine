// Routines (docs/scheduling.md, "Routines"): what Vitrine runs by itself at its times, or on Run
// now. A routine either starts a hosted session with its prompt (action start), fresh each run or
// prompting one continued session, or runs one command line in its folder with no agent at all
// (action run). Each time it is due is one `schedules` entry (kind routine, the routine's action,
// target the routine, id `<routine>:<time>`), so the scheduler's one clock and its gaps serve it as
// they serve wake-ups and reminders; the next entry is made as one is taken. Each run is a
// `routine_runs` row: when, how it went, its session or its command's exit and output's end.
//
// Only the owner makes, changes and resumes a routine (the page, or `vitrine routine add` in their
// own shell); a session may only propose one, which runs nothing until the owner accepts it. The
// runner is src/server/routine-runner.ts; this file holds the rows and the plain rules.
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lt } from 'drizzle-orm';
import {
  localZone,
  nextOccurrence,
  type Repeat,
  readRepeat,
  repeatWords,
  wallOf,
} from '../shared/repeat.ts';
import { EFFORTS, PERMISSION_MODES } from '../shared/start-options.ts';
import { clockText, type TimePrefs, whenText } from '../shared/time-format.ts';
import type {
  AppSettings,
  HostedRoutineMark,
  HostedStartOptions,
  PlanHeld,
  RoutineAction,
  RoutineCalendarItem,
  RoutineMissed,
  RoutineNotify,
  RoutineOutcome,
  RoutinePermissionMode,
  RoutineRunView,
  RoutineView,
  RoutineWhen,
  StartEffort,
} from '../shared/types.ts';
import { ACCESS_RULE } from './access.ts';
import { atomic, type Db, newId } from './db.ts';
import { redact } from './redact.ts';
import { resultLine } from './replies.ts';
import { MINUTE, type ScheduleWhy } from './schedule.ts';
import { cancelEntry, type ScheduleRow } from './schedule-store.ts';
import * as t from './schema.ts';
import { folderProblem } from './start.ts';

export type RoutineRow = typeof t.routines.$inferSelect;
export type RoutineRunRow = typeof t.routineRuns.$inferSelect;

export const ROUTINE_ID = /^r-[0-9a-f]{8}$/;
export const newRoutineId = (): string => `r-${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;

/** How late a time may be taken and still count as on time. */
export const ROUTINE_LATE_MS = 15 * MINUTE;
export const NAME_MAX = 80;
export const PROMPT_MAX = 20_000;
export const COMMAND_MAX = 2000;
/** What is kept of a command's output: its last lines, at most this many characters. */
export const OUTPUT_LINES = 40;
/** Of a session's last reply, its first characters: as many. */
export const OUTPUT_MAX = 4000;
/** What the finished notice shows of a reply. */
const NOTICE_REPLY_CHARS = 600;
/** Failed or limited runs in a row that pause a routine. */
export const FAILURES_TO_PAUSE = 3;
/** A routine's own runs a day when it sets none. */
export const RUNS_PER_ROUTINE_DAY = 24;
/** The times to come shown of a routine. */
const NEXT_TIMES = 5;
/** Proposals one session may make a day. */
export const PROPOSALS_PER_SESSION_DAY = 5;
/** A run waiting on the owner this long raises one Inbox notification. */
export const WAITING_NOTE_MS = 60 * MINUTE;
/** A session run that could not start is tried again after these. */
export const RETRY_AFTER_MS = [5 * MINUTE, 30 * MINUTE] as const;
/** What a session run past its time or spend is told. */
export const LIMIT_TEXT = 'Limit reached: write down where you are and stop.';

/** Outcomes of a run still under way. */
export const OPEN_OUTCOMES: readonly RoutineOutcome[] = ['running', 'waiting'];
/** Outcomes of a run that ran (counted against the day's caps). */
const LIVE_STATES = ['proposed', 'active', 'paused'] as const;

// ------------------------------------------------------------------ limits

export interface RoutineLimits {
  /** schedulerRuns: Vitrine starts routines at their times. */
  on: boolean;
  runsPerDay: number;
  maxWorkMinutes: number;
  spendUsd: number;
  scriptMinutes: number;
  daySpendUsd: number;
  atOnce: number;
}

export function routineLimits(s: Partial<AppSettings>): RoutineLimits {
  return {
    on: s.schedulerRuns ?? true,
    runsPerDay: s.routineRunsPerDay ?? 30,
    maxWorkMinutes: s.routineMaxWorkMinutes ?? 60,
    spendUsd: s.routineSpendUsd ?? 5,
    scriptMinutes: s.routineScriptMinutes ?? 10,
    daySpendUsd: s.scheduledSpendDayUsd ?? 25,
    atOnce: s.scheduledAtOnce ?? 3,
  };
}

/** A routine's own limits, never above the settings'. */
export function limitsOf(r: RoutineRow, l: RoutineLimits) {
  const lower = (own: number | null, cap: number) =>
    own !== null && own > 0 ? Math.min(own, cap) : cap;
  return {
    maxWorkMinutes: lower(r.maxWorkMinutes, l.maxWorkMinutes),
    maxSpendUsd: lower(r.maxSpendUsd, l.spendUsd),
    maxRunsPerDay:
      r.maxRunsPerDay !== null && r.maxRunsPerDay > 0 ? r.maxRunsPerDay : RUNS_PER_ROUTINE_DAY,
    timeoutMinutes: lower(r.timeoutMinutes, l.scriptMinutes),
  };
}

export type StartWhy = 'off' | 'routine-day' | 'day' | 'spend' | 'at-once' | 'sessions';

export interface StartRefusal {
  why: StartWhy;
  /** What it says: the cap, the count, and where to change it. */
  words: string;
  /** The setting that holds the cap, when one does. */
  setting: keyof AppSettings | null;
  /** At once: a scheduled run waits its turn instead of being refused. */
  wait: boolean;
}

export interface StartFacts {
  name: string;
  /** The switch applies (a time came due; the owner's Run now ignores it). */
  scheduled: boolean;
  limits: RoutineLimits;
  routineMax: number;
  routineToday: number;
  allToday: number;
  daySpent: number;
  runningNow: number;
}

const money = (usd: number) => `$${usd.toFixed(2)}`;

/** Why a run may not start now, or null. Each names its cap and where to change it. */
export function startRefusal(f: StartFacts): StartRefusal | null {
  const { limits: l } = f;
  if (f.scheduled && !l.on) {
    return {
      why: 'off',
      words:
        'Vitrine does not start anything by itself now (Settings, Scheduling: Let Vitrine wake and start sessions by itself).',
      setting: 'schedulerRuns',
      wait: false,
    };
  }
  if (f.routineToday >= f.routineMax) {
    return {
      why: 'routine-day',
      words: `${f.name} ran ${f.routineToday} of ${f.routineMax} times today (its own limit: Runs per day, on the routine’s page).`,
      setting: null,
      wait: false,
    };
  }
  if (f.allToday >= l.runsPerDay) {
    return {
      why: 'day',
      words: `${f.allToday} of ${l.runsPerDay} routine runs today (Settings, Scheduling: Routine runs a day).`,
      setting: 'routineRunsPerDay',
      wait: false,
    };
  }
  if (f.daySpent >= l.daySpendUsd) {
    return {
      why: 'spend',
      words: `Scheduled work spent ${money(f.daySpent)} of ${money(l.daySpendUsd)} today at list price (Settings, Scheduling: Spend per day, all scheduled work); new runs start after midnight.`,
      setting: 'scheduledSpendDayUsd',
      wait: false,
    };
  }
  if (f.runningNow >= l.atOnce) {
    return {
      why: 'at-once',
      words: `${f.runningNow} scheduled sessions or scripts run now, the most at once (Settings, Scheduling: Woken sessions working at once).`,
      setting: 'scheduledAtOnce',
      wait: f.scheduled,
    };
  }
  return null;
}

// ------------------------------------------------------------------ making one

export interface NewRoutine {
  name: string;
  action: RoutineAction;
  prompt?: string | null;
  command?: string | null;
  cwd: string;
  projectId?: string | null;
  model?: string | null;
  /** How its session is started; absent, null or default: as any new session is. */
  permissionMode?: RoutinePermissionMode | null;
  effort?: StartEffort | null;
  sessionMode?: 'fresh' | 'continued';
  when: RoutineWhen;
  missed?: RoutineMissed;
  maxWorkMinutes?: number | null;
  maxSpendUsd?: number | null;
  maxRunsPerDay?: number | null;
  timeoutMinutes?: number | null;
  notify?: RoutineNotify;
  keepRuns?: number;
  createdBy: 'owner' | 'session' | 'helper';
  createdByRef?: string | null;
  createdVia: 'page' | 'command' | 'helper' | 'api';
  /** proposed: from a session or the helper, waiting for the owner. */
  state?: 'active' | 'proposed';
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const MISSED: readonly RoutineMissed[] = ['late-once', 'skip', 'ask'];
export const NOTIFY: readonly RoutineNotify[] = ['always', 'news', 'failure', 'never'];
/** When a routine tells of a run's end; a value this build does not know reads as always. */
export const notifyOf = (r: Pick<RoutineRow, 'notify'>): RoutineNotify =>
  NOTIFY.find((n) => n === r.notify) ?? 'always';
/** The permission modes a routine may name. */
export const ROUTINE_MODES: readonly RoutinePermissionMode[] = [
  'default',
  ...PERMISSION_MODES.flatMap((m) => (m.value === 'bypassPermissions' ? [] : [m.value])),
];
const positive = (v: number | null | undefined) =>
  v === null || v === undefined || (Number.isFinite(v) && v > 0);

/** What is wrong with how a routine's session is to be started, in words, or null. */
function startProblem(r: NewRoutine): string | null {
  const mode: string = r.permissionMode ?? 'default';
  const effort: string | null = r.effort ?? null;
  if (mode === 'bypassPermissions')
    return 'A routine never bypasses permissions: nobody watches its runs. Choose another permission mode.';
  if (!ROUTINE_MODES.some((m) => m === mode)) return `Permissions: ${ROUTINE_MODES.join(', ')}.`;
  if (effort !== null && !EFFORTS.some((e) => e.value === effort))
    return `Effort: ${EFFORTS.map((e) => e.value).join(', ')}.`;
  if (
    (r.createdBy !== 'owner' || r.state === 'proposed') &&
    (mode !== 'default' || effort !== null)
  )
    return 'Only you choose a routine’s permissions and effort, on the Routines page or in your own terminal.';
  return null;
}

/** What is wrong with a routine as given, in words, or null. */
export function routineProblem(r: NewRoutine, now: number): string | null {
  if (!oneLine(r.name ?? '')) return 'Give the routine a name.';
  if (oneLine(r.name).length > NAME_MAX) return `A name has at most ${NAME_MAX} characters.`;
  if (r.action !== 'start' && r.action !== 'run')
    return 'A routine starts a session or runs a command.';
  if (r.action === 'start') {
    if (!r.prompt?.trim()) return 'A routine that starts a session needs its prompt.';
    if (r.prompt.length > PROMPT_MAX) return `A prompt has at most ${PROMPT_MAX} characters.`;
    const start = startProblem(r);
    if (start) return start;
  } else {
    if (!r.command?.trim()) return 'A routine that runs a command needs its command line.';
    if (r.command.length > COMMAND_MAX)
      return `A command line has at most ${COMMAND_MAX} characters.`;
    if (r.createdBy !== 'owner' || r.state === 'proposed')
      return 'Only you make a routine that runs a command, on the Routines page or in your own terminal.';
  }
  const folder = folderProblem(r.cwd ?? '');
  if (folder) return folder;
  const w = r.when;
  if (!w || !['demand', 'once', 'repeat'].includes(w.kind))
    return 'Say when it runs: on demand, once, or a repeat.';
  if (w.kind === 'once' && !(Number.isFinite(w.at) && w.at > now)) return 'That time has passed.';
  if (w.kind === 'repeat') {
    if (!Number.isFinite(w.first)) return 'A repeat needs its first time.';
    if (!readRepeat(JSON.stringify(w.repeat))) return 'Not a repeat this understands.';
  }
  if (r.missed !== undefined && !MISSED.includes(r.missed))
    return 'When missed: late-once, skip or ask.';
  if (r.notify !== undefined && !NOTIFY.includes(r.notify))
    return 'Notify: always, news, failure or never.';
  if (r.sessionMode !== undefined && r.sessionMode !== 'fresh' && r.sessionMode !== 'continued')
    return 'A session routine is fresh each run or continued.';
  for (const v of [
    r.maxWorkMinutes,
    r.maxSpendUsd,
    r.maxRunsPerDay,
    r.timeoutMinutes,
    r.keepRuns,
  ]) {
    if (!positive(v)) return 'Limits are positive numbers.';
  }
  return null;
}

/** routines.options with this effort; every other key in it, one of another build's too, stays. */
function withEffort(record: string | null, effort: StartEffort | null): string | null {
  const { effort: _before, ...rest } = readOptions(record);
  const next = effort === null ? rest : { effort, ...rest };
  return Object.keys(next).length > 0 ? JSON.stringify(next) : null;
}

function readOptions(record: string | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(record ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const modeOf = (r: Pick<RoutineRow, 'permissionMode'>): RoutinePermissionMode =>
  ROUTINE_MODES.find((m) => m === r.permissionMode) ?? 'default';
const effortOf = (r: Pick<RoutineRow, 'options'>): StartEffort | null => {
  const { effort } = readOptions(r.options);
  return EFFORTS.find((e) => e.value === effort)?.value ?? null;
};

/**
 * The start options a routine names itself; none: its session starts as any new one does. Throws
 * for a permission mode this build does not know, since without it the run could do more than it
 * was allowed.
 */
export function ownStart(r: Pick<RoutineRow, 'permissionMode' | 'options'>): HostedStartOptions {
  const mode = modeOf(r);
  if (mode !== r.permissionMode)
    throw new Error(`its permission mode ${r.permissionMode} is not one a routine may have`);
  const effort = effortOf(r);
  return { ...(mode !== 'default' ? { permissionMode: mode } : {}), ...(effort ? { effort } : {}) };
}

/** A routine's row from what was given (checked with routineProblem first). */
function rowOf(r: NewRoutine, id: string, now: number): RoutineRow {
  const w = r.when;
  return {
    id,
    name: oneLine(r.name).slice(0, NAME_MAX),
    action: r.action,
    prompt: r.action === 'start' ? (r.prompt ?? '').trim() : null,
    command: r.action === 'run' ? (r.command ?? '').trim() : null,
    cwd: r.cwd,
    projectId: r.projectId ?? null,
    model: r.action === 'start' ? r.model?.trim() || null : null,
    permissionMode: (r.action === 'start' && r.permissionMode) || 'default',
    sessionMode: r.action === 'start' ? (r.sessionMode ?? 'fresh') : 'fresh',
    continueHostedId: null,
    ruleKind: w.kind,
    startAt: w.kind === 'once' ? w.at : w.kind === 'repeat' ? w.first : null,
    repeat: w.kind === 'repeat' ? JSON.stringify(readRepeat(JSON.stringify(w.repeat))) : null,
    tz: w.kind === 'repeat' ? (w.tz ?? null) : null,
    // A laptop sleeps through many of its times: one missed is made up for once, when it wakes.
    missed: r.missed ?? (w.kind === 'demand' ? 'skip' : 'late-once'),
    maxWorkMinutes: r.maxWorkMinutes ?? null,
    maxSpendUsd: r.maxSpendUsd ?? null,
    maxRunsPerDay: r.maxRunsPerDay ?? null,
    timeoutMinutes: r.timeoutMinutes ?? null,
    notify: r.notify ?? 'always',
    keepRuns: r.keepRuns ?? 10,
    state: r.state ?? 'active',
    failures: 0,
    createdBy: r.createdBy,
    createdByRef: r.createdByRef ?? null,
    createdVia: r.createdVia,
    createdAt: now,
    updatedAt: now,
    acceptedAt: null,
    pausedAt: null,
    pausedWhy: null,
    deletedAt: null,
    options: withEffort(null, r.action === 'start' ? (r.effort ?? null) : null),
  };
}

/** Makes a routine and, when active and timed, its first entry. Check routineProblem first. */
export function createRoutine(db: Db, r: NewRoutine, now = Date.now()): RoutineRow {
  const row = rowOf(r, newRoutineId(), now);
  atomic(db, () => {
    db.insert(t.routines).values(row).run();
    if (row.state === 'active') scheduleNext(db, row, now - 1, now);
  });
  return row;
}

export function getRoutine(db: Db, id: string): RoutineRow | null {
  return db.select().from(t.routines).where(eq(t.routines.id, id)).get() ?? null;
}

/** Every routine not deleted or dismissed, by name. */
export function listRoutines(db: Db): RoutineRow[] {
  return db
    .select()
    .from(t.routines)
    .where(inArray(t.routines.state, [...LIVE_STATES]))
    .orderBy(asc(t.routines.name))
    .all();
}

/** The routine a reference names: its id, or its name (any case); none or many when not one. */
export function findRoutine(db: Db, ref: string): RoutineRow | 'none' | 'many' {
  const byId = ROUTINE_ID.test(ref) ? getRoutine(db, ref) : null;
  if (byId && byId.state !== 'deleted' && byId.state !== 'dismissed') return byId;
  const wanted = oneLine(ref).toLowerCase();
  const found = listRoutines(db).filter((r) => r.name.toLowerCase() === wanted);
  if (found.length === 1) return found[0] as RoutineRow;
  return found.length === 0 ? 'none' : 'many';
}

/** What a routine is as NewRoutine, for an edit to start from. */
function asNew(r: RoutineRow): NewRoutine {
  const repeat = readRepeat(r.repeat);
  const when: RoutineWhen =
    r.ruleKind === 'once' && r.startAt !== null
      ? { kind: 'once', at: r.startAt }
      : r.ruleKind === 'repeat' && r.startAt !== null && repeat
        ? { kind: 'repeat', first: r.startAt, repeat, tz: r.tz }
        : { kind: 'demand' };
  return {
    name: r.name,
    action: r.action === 'run' ? 'run' : 'start',
    prompt: r.prompt,
    command: r.command,
    cwd: r.cwd,
    projectId: r.projectId,
    model: r.model,
    permissionMode: modeOf(r),
    effort: effortOf(r),
    sessionMode: r.sessionMode === 'continued' ? 'continued' : 'fresh',
    when,
    missed: MISSED.find((m) => m === r.missed) ?? 'ask',
    maxWorkMinutes: r.maxWorkMinutes,
    maxSpendUsd: r.maxSpendUsd,
    maxRunsPerDay: r.maxRunsPerDay,
    timeoutMinutes: r.timeoutMinutes,
    notify: notifyOf(r),
    keepRuns: r.keepRuns,
    createdBy: r.createdBy === 'session' || r.createdBy === 'helper' ? r.createdBy : 'owner',
    createdByRef: r.createdByRef,
    createdVia:
      r.createdVia === 'page' || r.createdVia === 'helper' || r.createdVia === 'api'
        ? r.createdVia
        : 'command',
    state: r.state === 'proposed' ? 'proposed' : 'active',
  };
}

export type RoutineResult = { routine: RoutineRow } | { error: string; status: 400 | 404 | 409 };

/**
 * The owner's edit: any field; the times to come follow the new rule. A routine a session proposed
 * becomes the owner's once edited, so it may then run a command.
 */
export function editRoutine(
  db: Db,
  id: string,
  patch: Partial<Omit<NewRoutine, 'createdBy' | 'createdByRef' | 'createdVia' | 'state'>>,
  now = Date.now(),
): RoutineResult {
  const before = getRoutine(db, id);
  if (!before || before.state === 'deleted' || before.state === 'dismissed')
    return { error: 'No such routine.', status: 404 };
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  const merged: NewRoutine = { ...asNew(before), ...defined, createdBy: 'owner', state: 'active' };
  // A once time that has passed stays as it was when the edit does not move it.
  const sameOnce = merged.when.kind === 'once' && patch.when === undefined;
  const problem = routineProblem(sameOnce ? { ...merged, when: { kind: 'demand' } } : merged, now);
  if (problem) return { error: problem, status: 400 };
  const next = rowOf(merged, id, now);
  const row: RoutineRow = {
    ...next,
    state: before.state,
    failures: before.failures,
    createdBy: before.createdBy,
    createdByRef: before.createdByRef,
    createdVia: before.createdVia,
    createdAt: before.createdAt,
    acceptedAt: before.acceptedAt,
    pausedAt: before.pausedAt,
    pausedWhy: before.pausedWhy,
    // What the edit does not name stays as it is stored, a value of another build included.
    permissionMode:
      patch.permissionMode === undefined && next.action === 'start'
        ? before.permissionMode
        : next.permissionMode,
    options: patch.effort === undefined ? before.options : withEffort(before.options, patch.effort),
    continueHostedId: merged.sessionMode === 'continued' ? before.continueHostedId : null,
  };
  atomic(db, () => {
    db.update(t.routines).set(row).where(eq(t.routines.id, id)).run();
    cancelEntries(db, id, 'edited', now, true);
    // A skip of a time the rule no longer gives is gone with it; a single time set again is meant.
    for (const run of skipsAhead(db, id, now))
      if (nextTime(row, run.dueAt - 1) !== run.dueAt || patch.when?.kind === 'once')
        removeRun(db, run.id);
    if (row.state === 'active') scheduleNext(db, row, now, now);
  });
  return { routine: row };
}

function setState(db: Db, id: string, patch: Partial<RoutineRow>, now: number): RoutineRow | null {
  db.update(t.routines)
    .set({ ...patch, updatedAt: now })
    .where(eq(t.routines.id, id))
    .run();
  return getRoutine(db, id);
}

/** Pauses a routine (the owner, or three failures in a row): its times to come are not runs. */
export function pauseRoutine(
  db: Db,
  id: string,
  why: 'owner' | 'failures',
  now = Date.now(),
): RoutineResult {
  const r = getRoutine(db, id);
  if (!r || !LIVE_STATES.includes(r.state as (typeof LIVE_STATES)[number]))
    return { error: 'No such routine.', status: 404 };
  if (r.state !== 'active') return { error: `It is ${r.state}, not active.`, status: 409 };
  const row = atomic(db, () => {
    cancelEntries(db, id, 'paused', now, true);
    return setState(db, id, { state: 'paused', pausedAt: now, pausedWhy: why }, now);
  });
  return row ? { routine: row } : { error: 'No such routine.', status: 404 };
}

/** The owner's resume: active again from now, its failures forgotten. */
export function resumeRoutine(db: Db, id: string, now = Date.now()): RoutineResult {
  const r = getRoutine(db, id);
  if (!r || !LIVE_STATES.includes(r.state as (typeof LIVE_STATES)[number]))
    return { error: 'No such routine.', status: 404 };
  if (r.state !== 'paused') return { error: `It is ${r.state}, not paused.`, status: 409 };
  const row = atomic(db, () => {
    const after = setState(
      db,
      id,
      { state: 'active', pausedAt: null, pausedWhy: null, failures: 0 },
      now,
    );
    if (after) scheduleNext(db, after, now, now);
    return after;
  });
  return row ? { routine: row } : { error: 'No such routine.', status: 404 };
}

/** The owner accepts a session's proposal: it becomes active, made by them from now. */
export function acceptProposal(db: Db, id: string, now = Date.now()): RoutineResult {
  const r = getRoutine(db, id);
  if (r?.state !== 'proposed') return { error: 'No such proposal.', status: 404 };
  if (r.ruleKind === 'once' && (r.startAt ?? 0) <= now)
    return { error: 'Its time has passed: edit it with a new time, or dismiss it.', status: 409 };
  const row = atomic(db, () => {
    const after = setState(db, id, { state: 'active', acceptedAt: now }, now);
    if (after) scheduleNext(db, after, now, now);
    return after;
  });
  return row ? { routine: row } : { error: 'No such proposal.', status: 404 };
}

export function dismissProposal(db: Db, id: string, now = Date.now()): RoutineResult {
  const r = getRoutine(db, id);
  if (r?.state !== 'proposed') return { error: 'No such proposal.', status: 404 };
  const row = setState(db, id, { state: 'dismissed' }, now);
  return row ? { routine: row } : { error: 'No such proposal.', status: 404 };
}

/** Deletes a routine: kept for its runs' history, its times to come cancelled. */
export function deleteRoutine(db: Db, id: string, now = Date.now()): RoutineResult {
  const r = getRoutine(db, id);
  if (!r || r.state === 'deleted') return { error: 'No such routine.', status: 404 };
  const row = atomic(db, () => {
    cancelEntries(db, id, 'owner', now, false);
    return setState(db, id, { state: 'deleted', deletedAt: now }, now);
  });
  return row ? { routine: row } : { error: 'No such routine.', status: 404 };
}

/**
 * The owner skips its next time: that one's entry is cancelled and recorded as a skipped run, and
 * the time after it is the next. A retry or a Run now that waits is left alone; nothing of it
 * counts toward a cap or as a failure.
 */
export function skipNext(db: Db, id: string, now = Date.now()): RoutineResult {
  const r = getRoutine(db, id);
  if (!r || !LIVE_STATES.includes(r.state as (typeof LIVE_STATES)[number]))
    return { error: 'No such routine.', status: 404 };
  const entry = scheduledEntry(db, id);
  const dueAt = entry?.nextAt ?? null;
  const skipped =
    entry !== null &&
    dueAt !== null &&
    atomic(db, () => {
      if (!cancelEntry(db, entry.id, 'owner', 'owner', now)) return false;
      addRoutineRun(db, {
        routineId: id,
        scheduleId: entry.id,
        trigger: 'schedule',
        dueAt,
        outcome: 'skipped',
        why: 'you skipped it',
        endedAt: now,
      });
      scheduleNext(db, r, dueAt, now);
      return true;
    });
  if (skipped) return { routine: r };
  const why =
    r.state !== 'active'
      ? `It is ${r.state}`
      : r.ruleKind === 'demand'
        ? 'It runs on demand'
        : 'It has no time to come';
  return { error: `${why}: there is no next run to skip.`, status: 409 };
}

/** Puts a skipped time back while it is ahead: it is the next again unless one comes before it. */
export function unskip(db: Db, id: string, dueAt: number, now = Date.now()): RoutineResult {
  const r = getRoutine(db, id);
  if (!r || !LIVE_STATES.includes(r.state as (typeof LIVE_STATES)[number]))
    return { error: 'No such routine.', status: 404 };
  if (r.state !== 'active') return { error: `It is ${r.state}, not active.`, status: 409 };
  const run = skipsAhead(db, id, now).find((x) => x.dueAt === dueAt);
  if (!run)
    return {
      error: 'That run cannot be put back: its time came, or was not skipped.',
      status: 409,
    };
  atomic(db, () => {
    const later = scheduledEntry(db, id);
    if (later && (later.nextAt ?? 0) > dueAt) cancelEntry(db, later.id, 'owner', 'owner', now);
    removeRun(db, run.id);
    scheduleNext(db, r, now, now);
  });
  return { routine: r };
}

/**
 * The owner takes a Delete or a Decline back: the routine is what it was, active with its next time
 * made from now, paused, or a proposal.
 */
export function restoreRoutine(db: Db, id: string, now = Date.now()): RoutineResult {
  const r = getRoutine(db, id);
  if (!r) return { error: 'No such routine.', status: 404 };
  if (r.state !== 'deleted' && r.state !== 'dismissed')
    return { error: `It is ${r.state}: there is nothing to put back.`, status: 409 };
  const proposal = r.createdBy !== 'owner' && r.acceptedAt === null;
  const state = proposal ? 'proposed' : r.pausedAt !== null ? 'paused' : 'active';
  const row = atomic(db, () => {
    const after = setState(db, id, { state, deletedAt: null }, now);
    if (after) scheduleNext(db, after, now, now);
    return after;
  });
  return row ? { routine: row } : { error: 'No such routine.', status: 404 };
}

/** Proposals a session made today against the day's cap, or null. */
export function proposalRefusal(db: Db, sessionId: string, now: number): string | null {
  const made = db
    .select({ id: t.routines.id })
    .from(t.routines)
    .where(and(eq(t.routines.createdByRef, sessionId), gte(t.routines.createdAt, dayStart(now))))
    .all().length;
  return made >= PROPOSALS_PER_SESSION_DAY
    ? `This session proposed ${made} routines today, the most a session may (${PROPOSALS_PER_SESSION_DAY} a day).`
    : null;
}

// ------------------------------------------------------------------ its times

export interface EntryPayload {
  trigger: 'schedule' | 'now' | 'retry';
  attempt: number;
  /** The plan's kept share held it: told once, and no missed time. */
  kept?: true;
}

export function entryPayload(entry: Pick<ScheduleRow, 'payload'>): EntryPayload {
  try {
    const v = JSON.parse(entry.payload ?? '{}') as Partial<EntryPayload>;
    const trigger = v.trigger === 'now' || v.trigger === 'retry' ? v.trigger : 'schedule';
    const attempt = Number.isInteger(v.attempt) && (v.attempt ?? 0) > 0 ? (v.attempt as number) : 1;
    return { trigger, attempt, ...(v.kept === true ? { kept: true as const } : {}) };
  } catch {
    return { trigger: 'schedule', attempt: 1 };
  }
}

/** Marks a due entry the plan's kept share holds back. */
export function markKept(db: Db, entry: ScheduleRow, now: number): void {
  const payload: EntryPayload = { ...entryPayload(entry), kept: true };
  db.update(t.schedules)
    .set({ payload: JSON.stringify(payload), updatedAt: now })
    .where(eq(t.schedules.id, entry.id))
    .run();
}

/** Adds an entry for a routine at a time; one already there is left as it is. */
function addEntry(
  db: Db,
  r: RoutineRow,
  id: string,
  at: number,
  payload: EntryPayload,
  now: number,
): ScheduleRow | null {
  // A time cancelled by a pause or an edit comes back as itself.
  db.delete(t.schedules)
    .where(and(eq(t.schedules.id, id), eq(t.schedules.state, 'cancelled')))
    .run();
  db.insert(t.schedules)
    .values({
      id,
      kind: 'routine',
      action: r.action === 'run' ? 'run' : 'start',
      payload: JSON.stringify(payload),
      targetKind: 'routine',
      targetId: r.id,
      sessionId: null,
      ruleKind: 'once',
      rule: String(at),
      tz: r.tz,
      followMacTz: 0,
      nextAt: at,
      lastAt: null,
      state: 'active',
      why: null,
      missed: r.missed,
      lateMs: ROUTINE_LATE_MS,
      note: r.name,
      chain: 0,
      condition: null,
      machine: '',
      createdBy: r.createdBy,
      createdByRef: r.createdByRef,
      createdVia: r.createdVia,
      createdAt: now,
      updatedAt: now,
      cancelledAt: null,
      cancelledBy: null,
    })
    .onConflictDoNothing()
    .run();
  return db.select().from(t.schedules).where(eq(t.schedules.id, id)).get() ?? null;
}

/** When the routine next comes after `after` by its rule, or null (on demand, once and passed). */
export function nextTime(r: RoutineRow, after: number): number | null {
  if (r.startAt === null) return null;
  if (r.ruleKind === 'once') return r.startAt > after ? r.startAt : null;
  const rule = readRepeat(r.repeat);
  if (r.ruleKind !== 'repeat' || !rule) return null;
  return nextOccurrence(rule, r.startAt, after, r.tz ?? localZone());
}

/** The routine's entries, oldest first. */
export function routineEntries(
  db: Db,
  routineId: string,
  states?: readonly string[],
): ScheduleRow[] {
  return db
    .select()
    .from(t.schedules)
    .where(
      and(
        eq(t.schedules.targetKind, 'routine'),
        eq(t.schedules.targetId, routineId),
        states ? inArray(t.schedules.state, [...states]) : undefined,
      ),
    )
    .orderBy(asc(t.schedules.nextAt))
    .all();
}

/** The runs the owner skipped whose times are ahead, soonest first: no other run is due later than now. */
function skipsAhead(db: Db, routineId: string, now: number): RoutineRunRow[] {
  return db
    .select()
    .from(t.routineRuns)
    .where(
      and(
        eq(t.routineRuns.routineId, routineId),
        eq(t.routineRuns.outcome, 'skipped'),
        gt(t.routineRuns.dueAt, now),
      ),
    )
    .orderBy(asc(t.routineRuns.dueAt))
    .all();
}

/** Its newest run; null before the first. A time the owner skipped ahead is no run yet. */
export function newestRun(db: Db, id: string, now: number): RoutineRunRow | null {
  const ahead = skipsAhead(db, id, now).length;
  return runsOf(db, id, ahead + 1)[ahead] ?? null;
}

/** The next times after `after` its rule gives, soonest first, without those the owner skipped. */
export function nextTimes(
  db: Db,
  r: RoutineRow,
  now: number,
  after = now,
  count = NEXT_TIMES,
): number[] {
  const skipped = new Set(skipsAhead(db, r.id, now).map((run) => run.dueAt));
  const out: number[] = [];
  for (let at = nextTime(r, after); at !== null && out.length < count; at = nextTime(r, at))
    if (!skipped.has(at)) out.push(at);
  return out;
}

/** The pending entry of its rule's next time; never a retry or a Run now. */
const scheduledEntry = (db: Db, routineId: string): ScheduleRow | null =>
  routineEntries(db, routineId, ['active']).find((e) => entryPayload(e).trigger === 'schedule') ??
  null;

/** Its next time after `after` as an entry, unless a scheduled one is already pending. */
export function scheduleNext(
  db: Db,
  r: RoutineRow,
  after: number,
  now: number,
): ScheduleRow | null {
  if (r.state !== 'active') return null;
  const pending = scheduledEntry(db, r.id);
  if (pending) return pending;
  const [at] = nextTimes(db, r, now, Math.max(after, now - 1), 1);
  return at === undefined
    ? null
    : addEntry(db, r, `${r.id}:${at}`, at, { trigger: 'schedule', attempt: 1 }, now);
}

/** A retry of a run that could not start, as an entry the clock takes at its time. */
export function scheduleRetry(
  db: Db,
  r: RoutineRow,
  at: number,
  attempt: number,
  now: number,
): ScheduleRow | null {
  return addEntry(db, r, `${r.id}:retry:${at}`, at, { trigger: 'retry', attempt }, now);
}

/** The owner's Run now from their terminal: an entry the server's next tick takes. */
export function queueRunNow(db: Db, r: RoutineRow, now = Date.now()): ScheduleRow | null {
  return addEntry(db, r, `${r.id}:now:${now}`, now, { trigger: 'now', attempt: 1 }, now);
}

/** Cancels the routine's pending entries (all, or the timed ones only, keeping a queued Run now). */
function cancelEntries(
  db: Db,
  routineId: string,
  why: ScheduleWhy,
  now: number,
  keepNow: boolean,
): void {
  for (const e of routineEntries(db, routineId, ['active', 'held'])) {
    if (keepNow && entryPayload(e).trigger === 'now') continue;
    cancelEntry(db, e.id, 'owner', why, now);
  }
}

// ------------------------------------------------------------------ runs

export type NewRoutineRun = Omit<
  Partial<RoutineRunRow>,
  'id' | 'routineId' | 'trigger' | 'dueAt' | 'outcome'
> &
  Pick<RoutineRunRow, 'routineId' | 'trigger' | 'dueAt' | 'outcome'>;

export function addRoutineRun(db: Db, run: NewRoutineRun): RoutineRunRow {
  const row = { id: newId(), ...run };
  db.insert(t.routineRuns).values(row).run();
  return getRoutineRun(db, row.id) as RoutineRunRow;
}

export function getRoutineRun(db: Db, id: string): RoutineRunRow | null {
  return db.select().from(t.routineRuns).where(eq(t.routineRuns.id, id)).get() ?? null;
}

export function updateRoutineRun(
  db: Db,
  id: string,
  patch: Partial<Omit<RoutineRunRow, 'id'>>,
): void {
  db.update(t.routineRuns).set(patch).where(eq(t.routineRuns.id, id)).run();
}

const removeRun = (db: Db, id: string): void => {
  db.delete(t.routineRuns).where(eq(t.routineRuns.id, id)).run();
};

/** Runs still under way (running or waiting on the owner). */
export function openRoutineRuns(db: Db, routineId?: string): RoutineRunRow[] {
  return db
    .select()
    .from(t.routineRuns)
    .where(
      and(
        inArray(t.routineRuns.outcome, [...OPEN_OUTCOMES]),
        routineId ? eq(t.routineRuns.routineId, routineId) : undefined,
      ),
    )
    .all();
}

/** A routine's runs, newest first. */
export function runsOf(db: Db, routineId: string, limit = 100): RoutineRunRow[] {
  return db
    .select()
    .from(t.routineRuns)
    .where(eq(t.routineRuns.routineId, routineId))
    .orderBy(desc(t.routineRuns.dueAt), desc(t.routineRuns.id))
    .limit(limit)
    .all();
}

/** Runs started since `since` (skipped, refused and missed ones never started). */
export function runsStartedSince(db: Db, since: number, routineId?: string): RoutineRunRow[] {
  return db
    .select()
    .from(t.routineRuns)
    .where(
      and(
        isNotNull(t.routineRuns.startedAt),
        gte(t.routineRuns.startedAt, since),
        routineId ? eq(t.routineRuns.routineId, routineId) : undefined,
      ),
    )
    .all();
}

/** Local midnight before `now`. */
export function dayStart(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** What a run spent at list price: to its end, or until now (`total`: the session's spend now). */
export function runSpend(run: RoutineRunRow, total: number | null): number | null {
  if (run.spendBase === null) return null;
  const end = run.endedAt !== null ? run.spendEnd : total;
  return end === null ? null : Math.max(0, end - run.spendBase);
}

/** The routine runs of hosted sessions, the latest per session, for their mark on the board. */
export function routineMarks(db: Db, hostedIds: readonly string[]): Map<string, HostedRoutineMark> {
  const out = new Map<string, HostedRoutineMark>();
  if (hostedIds.length === 0) return out;
  const rows = db
    .select({ run: t.routineRuns, name: t.routines.name })
    .from(t.routineRuns)
    .innerJoin(t.routines, eq(t.routines.id, t.routineRuns.routineId))
    .where(inArray(t.routineRuns.hostedId, [...hostedIds]))
    .orderBy(asc(t.routineRuns.dueAt))
    .all();
  for (const { run, name } of rows) {
    if (!run.hostedId) continue;
    out.set(run.hostedId, {
      routineId: run.routineId,
      name,
      runId: run.id,
      outcome: outcomeOf(run.outcome),
    });
  }
  return out;
}

const OUTCOMES: readonly RoutineOutcome[] = [
  'running',
  'waiting',
  'done',
  'failed',
  'limit',
  'skipped',
  'refused',
  'missed',
];
const outcomeOf = (o: string): RoutineOutcome => OUTCOMES.find((x) => x === o) ?? 'failed';

// ------------------------------------------------------------------ what a run is given

const isoDay = (ms: number, tz: string) => {
  const w = wallOf(ms, tz);
  return `${w.y}-${String(w.m + 1).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
};

/**
 * The routine's prompt with `{date}` (YYYY-MM-DD) and `{last_run}` (its previous run in a line, with
 * what a session's one found).
 */
export function fillPrompt(
  prompt: string,
  now: number,
  last: RoutineRunRow | null,
  prefs: TimePrefs = {},
): string {
  const found = last ? runResult(last) : null;
  const lastRun = last
    ? `${whenText(last.startedAt ?? last.dueAt, prefs)}, ${last.outcome}${last.why ? ` (${last.why})` : ''}${last.sessionId ? `, session ${last.sessionId}` : ''}${found ? `, result: ${found}` : ''}`
    : 'none yet';
  return prompt.replaceAll('{date}', isoDay(now, localZone())).replaceAll('{last_run}', lastRun);
}

const RULE_INTRO = "Vitrine's rule for this run: ";

/** Whether a session's prompt is one a run is sent: its own, or the one past a limit. */
export const isRunPrompt = (text: string): boolean =>
  text.includes(RULE_INTRO) || text.trim() === LIMIT_TEXT;

/** What a run told only when it has something to say is asked for (toldWhenDone reads it). */
export const NEWS_RULE =
  'End your last message with a line starting `Result:`. When there is nothing I need to know, write exactly `Result: nothing to report`.';

/**
 * What a run's session is sent: the routine's prompt, filled, then Vitrine's rule on what is
 * missing (src/core/access.ts), since nobody watches the run to point it at `vitrine access`; and,
 * for notify `news`, how to say that there is nothing to tell.
 */
export function routineSessionPrompt(filled: string, notify: RoutineNotify = 'always'): string {
  const prompt = `${filled}\n\n${RULE_INTRO}${ACCESS_RULE}`;
  return notify === 'news' ? `${prompt}\n\n${NEWS_RULE}` : prompt;
}

/** A run's session title: "Daily review · Thu 17 Dec 09:00". */
export function runTitle(r: RoutineRow, at: number, prefs: TimePrefs = {}): string {
  return `${r.name} · ${whenText(at, prefs)}`;
}

/** The output's last lines, redacted, at most OUTPUT_MAX characters. */
export function outputTail(text: string): string {
  const lines = redact(text.replace(/\r\n?/g, '\n')).replace(/\n+$/, '').split('\n');
  const tail = lines.slice(-OUTPUT_LINES).join('\n');
  return tail.length > OUTPUT_MAX ? `…${tail.slice(-(OUTPUT_MAX - 1))}` : tail;
}

// ------------------------------------------------------------------ what a run said

/** At most `max` characters, never half of one. */
const clipped = (text: string, max: number): string =>
  text.length > max
    ? `${text
        .slice(0, max - 1)
        .replace(/[\ud800-\udbff]$/, '')
        .trimEnd()}…`
    : text;

/** What a reply says after its last "Result:", in one line; null when no line of it starts so. */
export function saidResult(text: string): string | null {
  // Where no line says "Result:", resultLine takes the first one with words: this one.
  const none = 'No such line';
  const line = resultLine(`${none}\n${text}`);
  return line === none ? null : line;
}

/**
 * What is kept of a session run's last reply: redacted, its first OUTPUT_MAX characters. The
 * "Result:" line of a longer one ends what is kept, since a reply says it last.
 */
export function replyKept(text: string): string | null {
  const all = redact(text.replace(/\r\n?/g, '\n')).trim();
  if (all.length <= OUTPUT_MAX) return all || null;
  const said = saidResult(all);
  const head = clipped(all, OUTPUT_MAX);
  if (said === null || saidResult(head) === said) return head;
  const end = `\n\nResult: ${said}`;
  return `${clipped(all, OUTPUT_MAX - end.length)}${end}`;
}

/** What a session run found, in one line; null for a command's, and when no reply was kept. */
export const runResult = (run: Pick<RoutineRunRow, 'hostedId' | 'output'>): string | null =>
  run.hostedId && run.output ? resultLine(run.output) : null;

/**
 * Whether the Inbox is told of a done run. With `news`: a command's when it printed anything, a
 * session's unless its Result line says, in the words it was given, that there is nothing to
 * report. One that forgot the line, or whose reply was not read, is told.
 */
export function toldWhenDone(
  r: Pick<RoutineRow, 'notify' | 'action'>,
  run: Pick<RoutineRunRow, 'output'>,
): boolean {
  const notify = notifyOf(r);
  if (notify !== 'news') return notify === 'always';
  if (r.action === 'run') return !!run.output?.trim();
  return !/^nothing to report\.?$/i.test(saidResult(run.output ?? '') ?? '');
}

/** A finished run's reply as its notice shows it: the line that sums it up, then its beginning. */
export function replyNotice(reply: string): string {
  const line = resultLine(reply);
  const text = clipped(reply, NOTICE_REPLY_CHARS);
  // A reply that opens with that line does not say it twice.
  return line === null || resultLine(text.split('\n')[0] ?? '') === line
    ? text
    : `${line}\n\n${text}`;
}

/** What a command run gets of the server's environment: nothing that names a login or a session. */
/** The variables a command Vitrine runs by itself is given; nothing else of the server's reaches it. */
export const KEPT_ENV = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TMPDIR',
  'TZ',
] as const;

/** The clean environment of a command run: the kept names, and which routine and run it is. */
export function scriptEnv(
  base: Record<string, string | undefined>,
  routineId: string,
  runId: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of KEPT_ENV) {
    const value = base[key];
    if (value) env[key] = value;
  }
  env.PATH ??= '/usr/bin:/bin:/usr/sbin:/sbin';
  env.VITRINE_ROUTINE = routineId;
  env.VITRINE_ROUTINE_RUN = runId;
  return env;
}

/**
 * The command line as the child runs it: /bin/sh without -l or -i reads no profile (and ENV and
 * BASH_ENV are not in its environment), its standard error joined to its output.
 */
export const scriptArgv = (command: string): string[] => ['/bin/sh', '-c', `exec 2>&1\n${command}`];

// ------------------------------------------------------------------ views

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function whenOf(r: RoutineRow): RoutineWhen {
  return asNew(r).when;
}

export function whenWords(r: RoutineRow, prefs: TimePrefs = {}, now?: number): string {
  const w = whenOf(r);
  if (w.kind === 'demand') return 'On demand';
  if (w.kind === 'once') return `Once, ${whenText(w.at, prefs, now)}`;
  return `${capital(repeatWords(w.repeat as Repeat))} at ${clockText(w.first, prefs)}`;
}

export function runView(
  run: RoutineRunRow,
  spendNow: number | null = null,
  archived: ReadonlySet<string> = new Set(),
): RoutineRunView {
  return {
    id: run.id,
    routineId: run.routineId,
    trigger: run.trigger === 'now' || run.trigger === 'retry' ? run.trigger : 'schedule',
    dueAt: run.dueAt,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    outcome: outcomeOf(run.outcome),
    why: run.why,
    attempt: run.attempt,
    late: run.late === 1,
    hostedId: run.hostedId,
    sessionId: run.sessionId,
    exitCode: run.exitCode,
    output: run.output,
    result: runResult(run),
    ...(run.hostedId && archived.has(run.hostedId) ? { archived: true } : {}),
    spendUsd: runSpend(run, spendNow),
    workMinutes: Math.round(run.workMs / MINUTE),
  };
}

export function routineView(
  db: Db,
  r: RoutineRow,
  settings: Partial<AppSettings>,
  now: number,
  prefs: TimePrefs = {},
  /** What holds back a run that starts by itself now (src/server/plan-gate.ts). */
  held: PlanHeld | null = null,
): RoutineView {
  const own = limitsOf(r, routineLimits(settings));
  const next = routineEntries(db, r.id, ['active']).find((e) => entryPayload(e).trigger !== 'now');
  const last = newestRun(db, r.id, now);
  return {
    id: r.id,
    name: r.name,
    action: r.action === 'run' ? 'run' : 'start',
    prompt: r.prompt,
    command: r.command,
    cwd: r.cwd,
    projectId: r.projectId,
    model: r.model,
    sessionMode: r.sessionMode === 'continued' ? 'continued' : 'fresh',
    when: whenOf(r),
    whenText: whenWords(r, prefs, now),
    missed: MISSED.find((m) => m === r.missed) ?? 'ask',
    ...own,
    notify: notifyOf(r),
    keepRuns: r.keepRuns,
    state:
      (['proposed', 'active', 'paused', 'dismissed', 'deleted'] as const).find(
        (s) => s === r.state,
      ) ?? 'paused',
    failures: r.failures,
    pausedAt: r.pausedAt,
    pausedWhy: r.pausedWhy,
    createdBy: r.createdBy === 'session' || r.createdBy === 'helper' ? r.createdBy : 'owner',
    createdByRef: r.createdByRef,
    createdVia: r.createdVia,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    acceptedAt: r.acceptedAt,
    nextAt: next?.nextAt ?? null,
    // It came due and waits for the plan's kept share.
    ...(next?.why === 'plan-share' && held ? { held } : {}),
    lastRun: last ? runView(last) : null,
    runsToday: runsStartedSince(db, dayStart(now), r.id).length,
    permissionMode: modeOf(r),
    effort: effortOf(r),
    skippedAt: r.state === 'active' ? (skipsAhead(db, r.id, now).at(-1)?.dueAt ?? null) : null,
  };
}

// ------------------------------------------------------------------ the calendar

/** Past runs in [from, to) with their outcome, and the times to come from each active rule. */
export function routineCalendar(
  db: Db,
  from: number,
  to: number,
  now: number,
): RoutineCalendarItem[] {
  const all = db.select().from(t.routines).all();
  const byId = new Map(all.map((r) => [r.id, r]));
  const out: RoutineCalendarItem[] = [];
  const runs = db
    .select()
    .from(t.routineRuns)
    .where(and(gte(t.routineRuns.dueAt, from - 86_400_000), lt(t.routineRuns.dueAt, to)))
    .all();
  for (const run of runs) {
    const r = byId.get(run.routineId);
    const start = run.startedAt ?? run.dueAt;
    if (!r || start < from || start >= to) continue;
    out.push({
      id: run.id,
      routineId: r.id,
      name: r.name,
      action: r.action === 'run' ? 'run' : 'start',
      start,
      end: run.endedAt,
      outcome: outcomeOf(run.outcome),
      projected: false,
      hostedId: run.hostedId,
      sessionId: run.sessionId,
    });
  }
  // A time the owner skipped is there as its skipped run.
  const skipped = new Set(
    runs
      .filter((run) => run.outcome === 'skipped' && run.dueAt > now)
      .map((run) => `${run.routineId}:${run.dueAt}`),
  );
  for (const r of all) {
    if (r.state !== 'active') continue;
    let after = Math.max(now, from - 1);
    for (let i = 0; i < 500; i++) {
      const at = nextTime(r, after);
      if (at === null || at >= to || at <= after) break;
      after = at;
      if (skipped.has(`${r.id}:${at}`)) continue;
      out.push({
        id: `${r.id}:${at}`,
        routineId: r.id,
        name: r.name,
        action: r.action === 'run' ? 'run' : 'start',
        start: at,
        end: null,
        outcome: null,
        projected: true,
        hostedId: null,
        sessionId: null,
      });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Old runs looked at for the first time after one run's end; the next one's takes the rest. */
const TIDY_AT_ONCE = 20;
/** Sessions left that are looked at again; an older one waits for the life cycle's own rule. */
const TIDY_LEFT_MAX = 50;

/** What tidying a routine's old runs remembers, in `options.tidied` (src/server/routine-tidy.ts). */
interface Tidied {
  /** Every run past keepRuns due by then was looked at. */
  upTo: number;
  /** Of those, the hosted sessions left as they were, to look at again. */
  left: string[];
}

function tidiedOf(r: Pick<RoutineRow, 'options'>): Tidied {
  const { tidied } = readOptions(r.options);
  const { upTo, left } = (tidied ?? {}) as Partial<Tidied>;
  return {
    upTo: typeof upTo === 'number' ? upTo : 0,
    left: Array.isArray(left) ? left.filter((id) => typeof id === 'string') : [],
  };
}

export function noteTidied(db: Db, id: string, upTo: number, left: readonly string[]): void {
  const r = getRoutine(db, id);
  if (!r) return;
  const tidied: Tidied = {
    upTo: Math.max(upTo, tidiedOf(r).upTo),
    left: left.slice(-TIDY_LEFT_MAX),
  };
  const options = JSON.stringify({ ...readOptions(r.options), tidied });
  db.update(t.routines).set({ options }).where(eq(t.routines.id, id)).run();
}

/**
 * Runs whose sessions are past the routine's last `keepRuns`, to archive: those left as they were,
 * then the oldest never looked at. A session a kept run, a run under way or the next one of
 * a continued routine uses is none of them.
 */
export function runsPastKeep(db: Db, r: RoutineRow): RoutineRunRow[] {
  const runs = db
    .select()
    .from(t.routineRuns)
    .where(and(eq(t.routineRuns.routineId, r.id), isNotNull(t.routineRuns.hostedId)))
    .orderBy(desc(t.routineRuns.dueAt))
    .all();
  const ended = runs.filter((run) => !OPEN_OUTCOMES.includes(outcomeOf(run.outcome)));
  const keep = Math.max(1, Math.floor(r.keepRuns));
  const used = new Set([
    r.continueHostedId,
    ...runs.filter((run) => !ended.includes(run)).map((run) => run.hostedId),
    ...ended.slice(0, keep).map((run) => run.hostedId),
  ]);
  const { upTo, left } = tidiedOf(r);
  const past = ended
    .slice(keep)
    .filter((run) => !used.has(run.hostedId))
    .reverse();
  return [
    ...past.filter((run) => run.dueAt <= upTo && left.includes(run.hostedId ?? '')),
    ...past.filter((run) => run.dueAt > upTo).slice(0, TIDY_AT_ONCE),
  ];
}

/** The hosted sessions among these runs' that are archived. */
export function archivedAmong(db: Db, runs: readonly RoutineRunRow[]): Set<string> {
  const ids = [...new Set(runs.flatMap((run) => (run.hostedId ? [run.hostedId] : [])))];
  if (ids.length === 0) return new Set();
  const rows = db
    .select({ id: t.hostedSessions.id })
    .from(t.hostedSessions)
    .where(and(inArray(t.hostedSessions.id, ids), isNotNull(t.hostedSessions.archivedAt)))
    .all();
  return new Set(rows.map((row) => row.id));
}
