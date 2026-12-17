// Routines as the Routines page shows them (docs/scheduling.md, "Routines"): what a row says
// (kind, state, when it next runs, its last run), the order (what needs the owner first), the
// New routine form's checks and body, a run's line in the history, and a row's menu. Plain data,
// no DOM. Words: glossary-routines.ts.
import { parseTimePhrase, type Repeat, repeatWords } from '@shared/repeat';
import type {
  RoutineCreate,
  RoutineEdit,
  RoutineMissed,
  RoutineNotify,
  RoutineRunView,
  RoutineView,
  RoutineWhen,
} from '@shared/types';
import {
  ROUTINE_ACTIONS,
  ROUTINE_DIALOG,
  ROUTINE_PROBLEMS,
  ROUTINES,
  type RoutineMenuAction,
} from './glossary-routines';
import type { MenuEntry } from './row-menu';

/** How the page writes a moment: the date and clock by the settings ("Thu 17 Dec 09:00"). */
export interface RoutineFormat {
  when: (ms: number) => string;
  clock: (ms: number) => string;
}

/** A name's longest, as the server takes it. */
export const NAME_MAX = 80;
/** Failed runs in a row that pause a routine, when the server sends no count. */
const FAILURES_TO_PAUSE = 3;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** In 2 h, in 45 min, in 3 d; "now" once due. */
export function inWords(at: number, now: number): string {
  const m = Math.round((at - now) / 60_000);
  if (m <= 0) return 'now';
  if (m < 60) return `in ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `in ${h} h`;
  return `in ${Math.round(h / 24)} d`;
}

/** 2 h ago, 45 min ago, 3 d ago; "just now" under 90 seconds. */
export function agoWords(at: number, now: number): string {
  const s = Math.max(0, now - at) / 1000;
  if (s < 90) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** $0.42; under a cent "<$0.01". */
export const usd = (n: number): string => (n > 0 && n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`);

// ------------------------------------------------------------------ a row

type RowFacts = Pick<
  RoutineView,
  'state' | 'pausedWhy' | 'failures' | 'createdBy' | 'when' | 'nextAt' | 'name'
>;

/** Whether it waits on the owner: a proposal, or a routine that paused itself after failures. */
export const needsOwner = (r: Pick<RoutineView, 'state' | 'pausedWhy'>): boolean =>
  r.state === 'proposed' || (r.state === 'paused' && r.pausedWhy === 'failures');

/** Its state in words: Active, Paused, Paused itself after 3 failed runs, Proposed by a session. */
export function stateWord(r: Pick<RowFacts, 'state' | 'pausedWhy' | 'failures' | 'createdBy'>) {
  if (r.state === 'proposed')
    return r.createdBy === 'helper' ? ROUTINES.states.proposedHelper : ROUTINES.states.proposed;
  if (r.state === 'paused')
    return r.pausedWhy === 'failures'
      ? ROUTINES.states.pausedFailures(Math.max(r.failures, FAILURES_TO_PAUSE))
      : ROUTINES.states.paused;
  return ROUTINES.states.active;
}

/** When it next runs, in words: "Next run in 3 h, Thu 18 Dec 09:00", "Runs only on Run now". */
export function nextWords(r: RowFacts, now: number, fmt: RoutineFormat): string {
  if (r.state === 'proposed') return ROUTINES.next.proposed;
  if (r.state === 'paused') return ROUTINES.next.paused;
  if (r.nextAt !== null) return ROUTINES.next.at(inWords(r.nextAt, now), fmt.when(r.nextAt));
  return r.when.kind === 'demand' ? ROUTINES.next.demand : ROUTINES.next.none;
}

/** The last run's outcome, in words: "Last run: Done, 2 h ago", "Not run yet". */
export function lastRunWords(r: Pick<RoutineView, 'lastRun'>, now: number): string {
  const run = r.lastRun;
  if (!run) return ROUTINES.last.never;
  return ROUTINES.last.run(ROUTINES.outcomes[run.outcome], agoWords(runAt(run), now));
}

/** What a row shows. */
export interface RoutineRow {
  id: string;
  name: string;
  kind: string;
  rule: string;
  next: string;
  state: string;
  last: string;
  /** The last run's outcome, for its mark; null before the first run. */
  lastOutcome: RoutineRunView['outcome'] | null;
  needsOwner: boolean;
  /** The actions shown as buttons on the row; the rest are in its menu. */
  buttons: RoutineMenuAction[];
}

export function routineRow(r: RoutineView, now: number, fmt: RoutineFormat): RoutineRow {
  return {
    id: r.id,
    name: r.name,
    kind: ROUTINES.kinds[r.action],
    rule: r.whenText,
    next: nextWords(r, now, fmt),
    state: stateWord(r),
    last: lastRunWords(r, now),
    lastOutcome: r.lastRun?.outcome ?? null,
    needsOwner: needsOwner(r),
    buttons: rowButtons(r),
  };
}

/** The row's visible buttons: Accept and Decline on a proposal, Resume when paused, else Run now. */
export function rowButtons(r: Pick<RoutineView, 'state'>): RoutineMenuAction[] {
  if (r.state === 'proposed') return ['accept', 'decline'];
  if (r.state === 'paused') return ['resume'];
  return ['run'];
}

const rank = (r: RowFacts): number => {
  if (r.state === 'proposed') return 0;
  if (r.state === 'paused' && r.pausedWhy === 'failures') return 1;
  if (r.state === 'active' && r.nextAt !== null) return 2;
  if (r.state === 'active') return 3;
  return 4;
};

/**
 * The page's order: what needs the owner first (proposals, then routines that paused themselves
 * after failures), then by the next run, soonest first, then on demand, then paused by the owner;
 * by name within each.
 */
export function sortRoutines<T extends RowFacts>(list: readonly T[]): T[] {
  return [...list].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.nextAt ?? 0) - (b.nextAt ?? 0) ||
      a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  );
}

// ------------------------------------------------------------------ the menu

/**
 * A row's menu: every action it takes now, each under the one name its button and the palette
 * use. Run now on a paused routine says why it waits; Delete is last.
 */
export function routineMenu(
  r: Pick<RoutineView, 'state'>,
  ctx: { history: boolean } = { history: false },
): MenuEntry<RoutineMenuAction>[] {
  const entry = (
    id: RoutineMenuAction,
    group: MenuEntry['group'],
    extra: Partial<MenuEntry<RoutineMenuAction>> = {},
  ): MenuEntry<RoutineMenuAction> => ({ id, label: ROUTINE_ACTIONS[id], group, ...extra });
  if (r.state === 'proposed')
    return [
      entry('accept', 'state'),
      entry('decline', 'state'),
      entry('edit', 'organise'),
      entry('delete', 'danger'),
    ];
  return [
    entry('history', 'open', { checked: ctx.history }),
    entry('run', 'state'),
    r.state === 'paused' ? entry('resume', 'state') : entry('pause', 'state'),
    entry('edit', 'organise'),
    entry('delete', 'danger'),
  ];
}

// ------------------------------------------------------------------ the form

export interface RoutineForm {
  action: 'start' | 'run';
  name: string;
  prompt: string;
  command: string;
  cwd: string;
  /** The schedule in words; empty is on demand. */
  when: string;
  sessionMode: 'fresh' | 'continued';
  missed: RoutineMissed;
  notify: RoutineNotify;
  /** Limits as typed; empty uses the setting. */
  maxWorkMinutes: string;
  maxSpendUsd: string;
  maxRunsPerDay: string;
  timeoutMinutes: string;
}

export const EMPTY_FORM: RoutineForm = {
  action: 'start',
  name: '',
  prompt: '',
  command: '',
  cwd: '',
  when: '',
  sessionMode: 'fresh',
  missed: 'ask',
  notify: 'always',
  maxWorkMinutes: '',
  maxSpendUsd: '',
  maxRunsPerDay: '',
  timeoutMinutes: '',
};

/** A routine's own limits as the form shows them: empty where it follows the setting. */
export function formOf(r: RoutineView): RoutineForm {
  return {
    action: r.action,
    name: r.name,
    prompt: r.prompt ?? '',
    command: r.command ?? '',
    cwd: r.cwd,
    // Its rule in the server's words; sent again only when changed (see routineEdit).
    when: r.when.kind === 'demand' ? '' : r.whenText,
    sessionMode: r.sessionMode,
    missed: r.missed,
    notify: r.notify,
    maxWorkMinutes: String(r.maxWorkMinutes),
    maxSpendUsd: String(r.maxSpendUsd),
    maxRunsPerDay: String(r.maxRunsPerDay),
    timeoutMinutes: String(r.timeoutMinutes),
  };
}

const DEMAND_WORDS = /^(|on demand|demand|never|manual|manually|only on run now)$/;

/** The schedule as typed, read: on demand, once at a time, or a repeat from its first time. */
export function readWhen(
  text: string,
  now: number,
  tz?: string,
): { when: RoutineWhen } | { error: string } {
  const t = text.trim().toLowerCase();
  if (DEMAND_WORDS.test(t)) return { when: { kind: 'demand' } };
  const parsed = parseTimePhrase(text, now, tz);
  if ('error' in parsed) return parsed;
  if (parsed.repeat)
    return { when: { kind: 'repeat', first: parsed.at, repeat: parsed.repeat, tz: tz ?? null } };
  if (parsed.at <= now) return { error: ROUTINE_PROBLEMS.passed };
  return { when: { kind: 'once', at: parsed.at } };
}

/** The schedule read back in words before saving: "Every weekday at 09:00, first Fri 18 Dec 09:00". */
export function whenWords(when: RoutineWhen, fmt: RoutineFormat): string {
  if (when.kind === 'demand') return ROUTINE_DIALOG.demand;
  if (when.kind === 'once') return ROUTINE_DIALOG.once(fmt.when(when.at));
  return ROUTINE_DIALOG.repeat(
    capital(repeatWords(when.repeat as Repeat)),
    fmt.clock(when.first),
    fmt.when(when.first),
  );
}

export type FormField = 'name' | 'prompt' | 'command' | 'cwd' | 'when' | 'limits';
export interface FormProblem {
  field: FormField;
  message: string;
}

/** A limit as typed: undefined when empty (the setting applies), NaN when not a positive number. */
function limitOf(text: string): number | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const n = Number(t.replace(/^\$/, ''));
  return Number.isFinite(n) && n > 0 ? n : Number.NaN;
}

/**
 * The form's checks before sending, the server's own in its words: a name, a prompt or a command
 * by its kind, a folder, a schedule it reads (or left as it was: `keptWhen`), limits that are
 * positive numbers. The first problem.
 */
export function formProblem(
  f: RoutineForm,
  now: number,
  opts: { tz?: string; keptWhen?: string } = {},
): FormProblem | null {
  const name = f.name.replace(/\s+/g, ' ').trim();
  if (!name) return { field: 'name', message: ROUTINE_PROBLEMS.name };
  if (name.length > NAME_MAX)
    return { field: 'name', message: ROUTINE_PROBLEMS.nameLong(NAME_MAX) };
  if (f.action === 'start' && !f.prompt.trim())
    return { field: 'prompt', message: ROUTINE_PROBLEMS.prompt };
  if (f.action === 'run' && !f.command.trim())
    return { field: 'command', message: ROUTINE_PROBLEMS.command };
  const cwd = f.cwd.trim();
  if (!cwd.startsWith('/') && !cwd.startsWith('~/'))
    return { field: 'cwd', message: ROUTINE_PROBLEMS.folder };
  // Words left as the routine had them keep its rule (Edit), whether or not they read back.
  const when = f.when === opts.keptWhen ? null : readWhen(f.when, now, opts.tz);
  if (when && 'error' in when) return { field: 'when', message: when.error };
  const limits =
    f.action === 'start' ? [f.maxWorkMinutes, f.maxSpendUsd, f.maxRunsPerDay] : [f.timeoutMinutes];
  if (limits.some((l) => Number.isNaN(limitOf(l))))
    return { field: 'limits', message: ROUTINE_PROBLEMS.limit };
  return null;
}

/** What New routine sends (check formProblem first). */
export function routineCreate(f: RoutineForm, now: number, tz?: string): RoutineCreate | null {
  const when = readWhen(f.when, now, tz);
  if ('error' in when) return null;
  const common = {
    name: f.name.replace(/\s+/g, ' ').trim(),
    cwd: f.cwd.trim(),
    when: when.when,
    missed: f.missed,
    notify: f.notify,
  };
  if (f.action === 'run')
    return {
      ...common,
      action: 'run',
      command: f.command.trim(),
      timeoutMinutes: limitOf(f.timeoutMinutes) ?? null,
    };
  return {
    ...common,
    action: 'start',
    prompt: f.prompt.trim(),
    sessionMode: f.sessionMode,
    maxWorkMinutes: limitOf(f.maxWorkMinutes) ?? null,
    maxSpendUsd: limitOf(f.maxSpendUsd) ?? null,
    maxRunsPerDay: limitOf(f.maxRunsPerDay) ?? null,
  };
}

const LIMIT_KEYS = ['maxWorkMinutes', 'maxSpendUsd', 'maxRunsPerDay', 'timeoutMinutes'] as const;

/**
 * What Edit sends: what changed against the routine. The schedule and the limits go only when
 * their words changed, so a rule shown in the server's words ("Every weekday at 09:00") and limits
 * that follow the settings are kept as they were.
 */
export function routineEdit(
  r: RoutineView,
  f: RoutineForm,
  now: number,
  tz?: string,
): RoutineEdit | null {
  const before = formOf(r);
  const whenSame = f.when === before.when;
  const body = routineCreate(whenSame ? { ...f, when: '' } : f, now, tz);
  if (!body) return null;
  const kept = new Set<string>(LIMIT_KEYS.filter((k) => f[k] === before[k]));
  if (whenSame) kept.add('when');
  return Object.fromEntries(Object.entries(body).filter(([k]) => !kept.has(k))) as RoutineEdit;
}

// ------------------------------------------------------------------ the history

/** When a run started, or was due when it never started. */
export const runAt = (run: Pick<RoutineRunView, 'startedAt' | 'dueAt'>): number =>
  run.startedAt ?? run.dueAt;

/** A run's line in the history. */
export interface RunLine {
  id: string;
  when: string;
  outcome: string;
  outcomeId: RoutineRunView['outcome'];
  /** Why it ended this way, in words; null when it says nothing more. */
  why: string | null;
  /** Run now, Retry, or at its time (late). */
  trigger: string;
  /** "14 min of work", "$0.42 spent", "exit code 1": what is known. */
  facts: string[];
  /** The session it started, to link to. */
  hostedId: string | null;
  /** A script's last lines of output. */
  output: string | null;
}

export function runLine(run: RoutineRunView, fmt: RoutineFormat): RunLine {
  const facts: string[] = [];
  if (run.workMinutes > 0) facts.push(`${Math.round(run.workMinutes)} min of work`);
  if (run.spendUsd !== null && run.spendUsd > 0) facts.push(`${usd(run.spendUsd)} spent`);
  if (run.exitCode !== null) facts.push(`exit code ${run.exitCode}`);
  const trigger = ROUTINES.triggers[run.trigger];
  return {
    id: run.id,
    when: fmt.when(runAt(run)),
    outcome: ROUTINES.outcomes[run.outcome],
    outcomeId: run.outcome,
    why: run.why?.trim() || null,
    trigger: run.late ? `${trigger}, ${ROUTINES.late}` : trigger,
    facts,
    hostedId: run.hostedId,
    output: run.output?.trim() || null,
  };
}

/** Whether an outcome went wrong, for its mark. */
export const badOutcome = (o: RoutineRunView['outcome']): boolean =>
  o === 'failed' || o === 'limit' || o === 'refused' || o === 'missed';
