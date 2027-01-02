// Routines as the Routines page shows them (docs/scheduling.md, "Routines"): what a line says (its
// last run, when it next runs, what waits), the groups and their order (what needs the owner
// first), the filter, the New routine form's checks and body, a run's line, and a routine's menu.
// Plain data, no DOM. Words: glossary-routines.ts.
import { localZone, nextOccurrence, type Repeat, repeatWords } from '@shared/repeat';
import { CHECK_SECONDS, checkFieldProblem, pausedItself } from '@shared/routine-check';
import { readTypedWhen, readUntil } from '@shared/routine-when';
import { SESSION_MODELS } from '@shared/sdk-control';
import { CLAUDE_DEFAULT, EFFORT_OPTION, PERMISSION_OPTION } from '@shared/start-options';
import type {
  ActivityFacts,
  AppSettings,
  PlanHeld,
  RoutineCheck,
  RoutineCheckTried,
  RoutineCreate,
  RoutineEdit,
  RoutineMissed,
  RoutineNotify,
  RoutinePermissionMode,
  RoutineRunView,
  RoutineView,
  RoutineWhen,
  Session,
  StartEffort,
  StartPermissionMode,
} from '@shared/types';
import {
  ROUTINE_ACTIONS,
  ROUTINE_DETAIL,
  ROUTINE_DIALOG,
  ROUTINE_HISTORY,
  ROUTINE_PROBLEMS,
  ROUTINES,
  type RoutineMenuAction,
} from './glossary-routines';
import type { RoutineStarter } from './routine-starters';
import type { MenuEntry } from './row-menu';
import type { Shape } from './state-shape';
import { readFor, type WhenRead } from './when-reader';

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
/** A cap as one says it: $25, $2.50. */
export const usdCap = (n: number): string => (Number.isInteger(n) ? `$${n}` : usd(n));

// ------------------------------------------------------------------ a row

type RowFacts = Pick<
  RoutineView,
  | 'state'
  | 'pausedWhy'
  | 'failures'
  | 'createdBy'
  | 'when'
  | 'nextAt'
  | 'name'
  | 'skippedAt'
  | 'held'
  | 'finishedAt'
>;

/** Whether it waits on the owner: a proposal, or a routine that paused itself. */
export const needsOwner = (r: Pick<RoutineView, 'state' | 'pausedWhy'>): boolean =>
  r.state === 'proposed' || (r.state === 'paused' && pausedItself(r.pausedWhy));

/** Its state in words: Active, Paused, Paused itself after 3 failed runs, Proposed by a session. */
export function stateWord(r: Pick<RowFacts, 'state' | 'pausedWhy' | 'failures' | 'createdBy'>) {
  if (r.state === 'proposed')
    return r.createdBy === 'helper' ? ROUTINES.states.proposedHelper : ROUTINES.states.proposed;
  if (r.state === 'finished') return ROUTINES.states.finished;
  if (r.state === 'paused' && r.pausedWhy === 'blocked') return ROUTINES.states.pausedBlocked;
  if (r.state === 'paused')
    return r.pausedWhy === 'failures'
      ? ROUTINES.states.pausedFailures(Math.max(r.failures, FAILURES_TO_PAUSE))
      : ROUTINES.states.paused;
  return ROUTINES.states.active;
}

/**
 * When it next runs, in words: "Next run in 3 h, Thu 18 Dec 09:00", "Runs only on Run now"; with
 * the time the owner skipped, while that is ahead.
 */
export function nextWords(r: RowFacts, now: number, fmt: RoutineFormat): string {
  if (r.state === 'proposed') return ROUTINES.next.proposed;
  if (r.state === 'paused') return ROUTINES.next.paused;
  if (r.held) {
    const until = r.held.until === null ? null : fmt.when(r.held.until);
    return ROUTINES.next.held(until, heldReason(r.held));
  }
  if (r.state === 'finished')
    return r.finishedAt ? ROUTINES.next.finished(fmt.when(r.finishedAt)) : ROUTINES.next.none;
  const next =
    r.nextAt !== null
      ? ROUTINES.next.at(inWords(r.nextAt, now), fmt.when(r.nextAt))
      : r.when.kind === 'demand'
        ? ROUTINES.next.demand
        : ROUTINES.next.none;
  return r.skippedAt ? ROUTINES.next.skipped(next, fmt.when(r.skippedAt)) : next;
}

/** Why its next run cannot be skipped, in words; null when it can. */
export function skipProblem(r: Pick<RoutineView, 'state' | 'when' | 'nextAt'>): string | null {
  if (r.state === 'finished') return ROUTINES.noSkip.finished;
  if (r.state !== 'active') return ROUTINES.noSkip.paused;
  if (r.when.kind === 'demand') return ROUTINES.noSkip.demand;
  return r.nextAt === null ? ROUTINES.noSkip.none : null;
}

/** The first times a schedule gives after `now`, at most `n`, soonest first. */
export function comingTimes(when: RoutineWhen, now: number, n = 3): number[] {
  if (when.kind === 'demand') return [];
  if (when.kind === 'once') return when.at > now ? [when.at] : [];
  const out: number[] = [];
  let after = now;
  while (out.length < n) {
    const at = nextOccurrence(when.repeat as Repeat, when.first, after, when.tz ?? localZone());
    if (at === null) break;
    out.push(at);
    after = at;
  }
  return out;
}

/** The last line with words of an output. */
const lastLine = (text: string | null | undefined): string | null =>
  text
    ?.split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1) ?? null;

/**
 * What a run found, in one line: its session's result, or, where nothing was to do and none started,
 * the last its check said; null while the server knows none (an older one never does).
 */
const foundIn = (run: Pick<RoutineRunView, 'result' | 'outcome' | 'hostedId' | 'check'>) =>
  run.outcome === 'nothing' && run.hostedId === null
    ? lastLine(run.check?.output)
    : run.result?.trim() || null;

/** The last run's outcome, in words: "Last run: Done, 2 h ago: 3 pull requests wait for review". */
export function lastRunWords(r: Pick<RoutineView, 'lastRun'>, now: number): string {
  const run = r.lastRun;
  if (!run) return ROUTINES.last.never;
  const words = ROUTINES.last.run(ROUTINES.outcomes[run.outcome], agoWords(runAt(run), now));
  const found = foundIn(run);
  return found ? ROUTINES.found(words, found) : words;
}

type RunOutcome = RoutineRunView['outcome'];

/** The shape a run's outcome is drawn with. */
export function runShape(outcome: RunOutcome): Shape {
  if (outcome === 'done') return 'done';
  if (outcome === 'running') return 'working';
  if (outcome === 'waiting') return 'waiting';
  if (outcome === 'nothing') return 'idle';
  return outcome === 'skipped' ? 'asleep' : 'failed';
}

/** A line's mark: a diamond while the routine waits on the owner, else how its last run ended. */
function lineMark(r: RoutineView): { shape: Shape; label: string } {
  if (needsOwner(r)) return { shape: 'waiting', label: stateWord(r) };
  if (r.lastRun)
    return { shape: runShape(r.lastRun.outcome), label: ROUTINES.outcomes[r.lastRun.outcome] };
  const over = r.state === 'paused' || r.state === 'finished';
  return { shape: over ? 'asleep' : 'idle', label: ROUTINES.last.never };
}

/**
 * What its last run did and said, for its line: "Done, 2 h ago: 3 pull requests wait for review",
 * "Running, started 4 min ago".
 */
export function saidWords(r: Pick<RoutineView, 'lastRun'>, now: number): string {
  const run = r.lastRun;
  if (!run) return ROUTINES.last.never;
  const ago = agoWords(runAt(run), now);
  if (run.outcome === 'running') return ROUTINES.last.working(ago);
  const words = ROUTINES.last.line(ROUTINES.outcomes[run.outcome], ago);
  const found = foundIn(run);
  return found ? ROUTINES.found(words, found) : words;
}

/** A line's second one, only for what waits on the owner and for a run they skipped. */
function secondWords(r: RoutineView, fmt: RoutineFormat): RoutineRow['second'] {
  if (needsOwner(r)) return { text: stateWord(r), tone: 'waiting' };
  if (r.lastRun?.outcome === 'waiting') return { text: ROUTINES.last.waits, tone: 'waiting' };
  if (r.state === 'active' && r.skippedAt)
    return { text: ROUTINES.skippedLine(fmt.when(r.skippedAt)), tone: 'plain' };
  return null;
}

/** The modes in which a run edits or runs commands without asking. */
const ALONE: ReadonlySet<string> = new Set(['acceptEdits', 'auto', 'dontAsk']);

/** Why the plan's limits hold its run back. */
function heldReason(h: PlanHeld): string {
  if (h.about === 'week-spent') return ROUTINES.heldWhy.weekSpent;
  if (h.about === 'week-ahead') return ROUTINES.heldWhy.weekAhead(Math.round(h.ahead ?? 0));
  return h.left < 1 ? ROUTINES.heldWhy.spent : ROUTINES.heldWhy.left(Math.round(h.left));
}

/** Its own mode's name where that acts without asking: said on its line, as nobody watches it. */
function aloneMode(r: Pick<RoutineView, 'action' | 'permissionMode'>): string | null {
  if (r.action !== 'start' || !r.permissionMode || !ALONE.has(r.permissionMode)) return null;
  return modeWord(r.permissionMode);
}

/** When it next runs, for the line's right edge: "in 9 h", "on demand"; null when it will not. */
function nextShort(r: RowFacts, now: number): string | null {
  if (r.state !== 'active') return null;
  if (r.held) return ROUTINES.nextShort.held;
  if (r.nextAt !== null) return inWords(r.nextAt, now);
  return r.when.kind === 'demand' ? ROUTINES.nextShort.demand : null;
}

/** What a line shows, and the head of its detail. */
export interface RoutineRow {
  id: string;
  name: string;
  rule: string;
  next: string;
  state: string;
  last: string;
  /** Its mark, in the gutter, and the mark's word. */
  mark: { shape: Shape; label: string };
  /** What its last run did, beside its name. */
  said: string;
  second: { text: string; tone: 'waiting' | 'plain' } | null;
  nextShort: string | null;
  /** The mode it runs in, where that acts without asking. */
  mode: string | null;
  needsOwner: boolean;
}

export function routineRow(r: RoutineView, now: number, fmt: RoutineFormat): RoutineRow {
  return {
    id: r.id,
    name: r.name,
    rule: r.whenText,
    next: nextWords(r, now, fmt),
    state: stateWord(r),
    last: lastRunWords(r, now),
    mark: lineMark(r),
    said: saidWords(r, now),
    second: secondWords(r, fmt),
    nextShort: nextShort(r, now),
    mode: aloneMode(r),
    needsOwner: needsOwner(r),
  };
}

/** A button of the detail; `main` is the one filled, only where the routine waits on the owner. */
export interface DetailButton {
  action: RoutineMenuAction;
  main?: true;
}

/**
 * The detail's buttons; the rest is in its menu. A proposal's Edit comes before its Accept: what it
 * would run with can be changed first.
 */
export function detailButtons(r: Pick<RoutineView, 'state' | 'pausedWhy'>): DetailButton[] {
  if (r.state === 'proposed')
    return [{ action: 'accept', main: true }, { action: 'decline' }, { action: 'edit' }];
  if (r.state === 'paused')
    return [
      needsOwner(r) ? { action: 'resume', main: true } : { action: 'resume' },
      { action: 'run' },
      { action: 'edit' },
    ];
  // A later end, in Edit, is what takes a finished one up again.
  if (r.state === 'finished') return [{ action: 'edit' }, { action: 'run' }];
  return [{ action: 'run' }, { action: 'edit' }, { action: 'pause' }];
}

const rank = (r: RowFacts): number => {
  if (r.state === 'proposed') return 0;
  if (needsOwner(r)) return 1;
  if (r.state === 'active' && r.nextAt !== null) return 2;
  if (r.state === 'active') return 3;
  return r.state === 'finished' ? 5 : 4;
};

/**
 * The page's order: what needs the owner first (proposals, then routines that paused themselves
 * after failures), then by the next run, soonest first, then on demand, then paused by the owner,
 * then the finished; by name within each.
 */
export function sortRoutines<T extends RowFacts>(list: readonly T[]): T[] {
  return [...list].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.nextAt ?? 0) - (b.nextAt ?? 0) ||
      a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  );
}

export type RoutineGroupKey = 'proposed' | 'failures' | 'on' | 'paused' | 'finished';

export interface RoutineGroup<T> {
  key: RoutineGroupKey;
  label: string;
  routines: T[];
}

function groupOf(r: Pick<RoutineView, 'state' | 'pausedWhy'>): RoutineGroupKey {
  if (r.state === 'proposed') return 'proposed';
  if (needsOwner(r)) return 'failures';
  if (r.state === 'finished') return 'finished';
  return r.state === 'paused' ? 'paused' : 'on';
}

/** The routines, sorted (sortRoutines), under their headings; a group with none is left out. */
export function routineGroups<T extends RowFacts>(sorted: readonly T[]): RoutineGroup<T>[] {
  return (['proposed', 'failures', 'on', 'paused', 'finished'] as const).flatMap((key) => {
    const routines = sorted.filter((r) => groupOf(r) === key);
    return routines.length > 0 ? [{ key, label: ROUTINES.groups[key], routines }] : [];
  });
}

/** Those whose name, prompt or command, folder or rule holds every word typed. */
export function filterRoutines<
  T extends Pick<RoutineView, 'name' | 'prompt' | 'command' | 'cwd' | 'whenText' | 'check'>,
>(list: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...list];
  return list.filter((r) => {
    const text = [r.name, r.prompt, r.command, r.check?.command, r.cwd, r.whenText]
      .join('\n')
      .toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The line `by` steps from `id` in the order shown, held at both ends; the first when none is. */
export function stepLine(ids: readonly string[], id: string | null, by: 1 | -1): string | null {
  const at = id === null ? -1 : ids.indexOf(id);
  if (at < 0) return ids[0] ?? null;
  return ids[Math.min(ids.length - 1, Math.max(0, at + by))] ?? null;
}

// ------------------------------------------------------------------ the detail

/** One fact of a routine: what it is called and what it is; `mono` for what a machine reads. */
export interface RoutineFact {
  key: string;
  label: string;
  value: string;
  mono?: true;
}

const modeWord = (mode: string): string =>
  PERMISSION_OPTION.choices.find((c) => c.value === mode)?.label ?? mode;

/** How its session starts: its own mode, model and effort, or as any new session. */
function startFacts(r: RoutineView): RoutineFact[] {
  if (r.action !== 'start') return [];
  const D = ROUTINE_DETAIL;
  const mode = r.permissionMode;
  const effort = r.effort;
  return [
    // An older server says neither the mode nor the effort: then nothing is claimed of them.
    mode === undefined
      ? []
      : [
          {
            key: 'permissions',
            label: ROUTINE_DIALOG.permissions,
            value: mode === CLAUDE_DEFAULT ? D.asSessions : modeWord(mode),
          },
        ],
    [{ key: 'model', label: D.model, value: modelWord(r.model) }],
    effort === undefined
      ? []
      : [
          {
            key: 'effort',
            label: EFFORT_OPTION.label,
            value:
              effort === null
                ? D.asSessions
                : (EFFORT_OPTION.choices.find((c) => c.value === effort)?.label ?? effort),
          },
        ],
  ].flat();
}

const modelWord = (model: string | null): string =>
  SESSION_MODELS.find((m) => m.value === (model ?? CLAUDE_DEFAULT))?.label ?? model ?? '';

/** Which exit of a check means nothing to do, in words. */
const nothingWords = (exit: string | number | null | undefined): string =>
  exit ? ROUTINE_DIALOG.checkNothingOne(String(exit)) : ROUTINE_DIALOG.checkNothingAll;

/** When it ends: "after 15 Jan 23:59, after 5 runs (2 so far)"; null for never. */
function endsWords(r: RoutineView, fmt: RoutineFormat): string | null {
  const parts = [
    r.until ? ROUTINE_DETAIL.endsAfter(fmt.when(r.until)) : null,
    r.maxRuns ? ROUTINE_DETAIL.endsRuns(r.ran ?? 0, r.maxRuns) : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? capital(parts.join(', ')) : null;
}

/** By which rules it runs, in the order its detail lists them. */
export function routineFacts(r: RoutineView, fmt: RoutineFormat): RoutineFact[] {
  const ends = endsWords(r, fmt);
  const facts: (RoutineFact | null)[] = [
    { key: 'when', label: ROUTINE_DETAIL.when, value: r.whenText },
    ends ? { key: 'ends', label: ROUTINE_DETAIL.ends, value: ends } : null,
    { key: 'folder', label: ROUTINE_DETAIL.folder, value: r.cwd, mono: true },
    r.check
      ? {
          key: 'check',
          label: ROUTINE_DETAIL.checkFact,
          value: ROUTINE_DETAIL.checkRules(
            r.check.seconds ?? CHECK_SECONDS,
            nothingWords(r.check.nothingExit).toLowerCase(),
          ),
        }
      : null,
    r.action === 'start'
      ? {
          key: 'session',
          label: ROUTINE_DETAIL.session,
          value: ROUTINE_DIALOG.sessionModes[r.sessionMode],
        }
      : null,
    keeps(r)
      ? { key: 'keeps', label: ROUTINE_DETAIL.keeps, value: ROUTINE_DETAIL.keepsLast(r.keepRuns) }
      : null,
    ...startFacts(r),
    r.when.kind === 'demand'
      ? null
      : {
          key: 'missed',
          label: ROUTINE_DETAIL.missed,
          value: ROUTINE_DIALOG.missedChoices[r.missed],
        },
    {
      key: 'notify',
      label: ROUTINE_DETAIL.notify,
      value: ROUTINE_DIALOG.notifyChoices[r.notify],
    },
    {
      key: 'limits',
      label: ROUTINE_DETAIL.limits,
      value:
        r.action === 'start'
          ? ROUTINE_DETAIL.startLimits(r.maxWorkMinutes, usdCap(r.maxSpendUsd), r.maxRunsPerDay)
          : ROUTINE_DETAIL.runLimits(r.timeoutMinutes),
    },
    // What is kept shows under it, on the routine's page alone: a proposal has nothing yet.
    r.long ? { key: 'memory', label: ROUTINE_DETAIL.memory, value: ROUTINE_DETAIL.memoryOn } : null,
  ];
  return facts.filter((f): f is RoutineFact => f !== null);
}

/** The session `o` opens: its last run's, else the Claude session that proposed or made it. */
export function sessionBehind(
  r: Pick<RoutineView, 'lastRun' | 'createdBy' | 'createdByRef'>,
): { hosted: string } | { claude: string } | null {
  if (r.lastRun?.hostedId) return { hosted: r.lastRun.hostedId };
  return r.createdBy === 'session' && r.createdByRef ? { claude: r.createdByRef } : null;
}

// ------------------------------------------------------------------ the menu

/**
 * A row's menu: every action it takes now, each under the one name its button and the palette
 * use. Run now on a paused routine says why it waits; Delete is last.
 */
export function routineMenu(
  r: Pick<RoutineView, 'state' | 'when' | 'nextAt'>,
): MenuEntry<RoutineMenuAction>[] {
  const entry = (
    id: RoutineMenuAction,
    group: MenuEntry['group'],
    extra: Partial<MenuEntry<RoutineMenuAction>> = {},
  ): MenuEntry<RoutineMenuAction> => ({ id, label: ROUTINE_ACTIONS[id], group, ...extra });
  if (r.state === 'proposed')
    return [
      entry('accept', 'state'),
      entry('decline', 'state', { shortcut: 'routines.dismiss' }),
      entry('edit', 'organise'),
      entry('delete', 'danger'),
    ];
  return [
    entry('history', 'open'),
    entry('run', 'state'),
    entry('skip', 'state', { disabled: skipProblem(r) }),
    ...(r.state === 'finished'
      ? []
      : [r.state === 'paused' ? entry('resume', 'state') : entry('pause', 'state')]),
    entry('edit', 'organise'),
    entry('duplicate', 'organise'),
    entry('delete', 'danger'),
  ];
}

// ------------------------------------------------------------------ the form

/** One choice of a field: its words, and one line on what it does. */
export interface FieldChoice<V extends string> {
  value: V;
  label: string;
  description: string;
  warn?: true;
}

/** What Settings starts new sessions with; undefined until the settings are read. */
type ModeSetting = StartPermissionMode | typeof CLAUDE_DEFAULT | undefined;

/**
 * The permission modes a routine may have, New session's in New session's words but Bypass, which
 * nobody would be there to stop. The first is none of its own: what Settings gives new sessions,
 * said with its warning where that is Bypass.
 */
export function modeChoices(setting: ModeSetting): FieldChoice<string>[] {
  const now = PERMISSION_OPTION.choices.find((c) => c.value === setting);
  return [
    {
      value: CLAUDE_DEFAULT,
      label: ROUTINE_DIALOG.asSessions(now?.label ?? PERMISSION_OPTION.defaultLabel),
      description: now?.description ?? PERMISSION_OPTION.defaultDescription,
      ...(now?.warn ? { warn: true as const } : {}),
    },
    ...PERMISSION_OPTION.choices.filter((c) => c.value !== 'bypassPermissions'),
  ];
}

/** The efforts, with none of its own first. */
export function effortChoices(
  setting: StartEffort | typeof CLAUDE_DEFAULT | undefined,
): FieldChoice<string>[] {
  const now = EFFORT_OPTION.choices.find((c) => c.value === setting);
  return [
    {
      value: CLAUDE_DEFAULT,
      label: ROUTINE_DIALOG.asSessions(now?.label ?? EFFORT_OPTION.defaultLabel),
      description: now?.description ?? EFFORT_OPTION.defaultDescription,
    },
    ...EFFORT_OPTION.choices,
  ];
}

/** New session's models, and the routine's own where it is none of them (typed in a terminal). */
export const modelChoices = (own: string): { value: string; label: string }[] =>
  SESSION_MODELS.some((m) => m.value === own)
    ? [...SESSION_MODELS]
    : [...SESSION_MODELS, { value: own, label: own }];

/** Whether a run in this mode stops to ask: then the form says where it waits. */
export const modeAsks = (mode: RoutinePermissionMode, setting: ModeSetting): boolean =>
  (mode === CLAUDE_DEFAULT ? setting : mode) === 'manual';

export interface RoutineForm {
  action: 'start' | 'run';
  name: string;
  prompt: string;
  command: string;
  cwd: string;
  /** The schedule in words; empty is on demand. */
  when: string;
  sessionMode: 'fresh' | 'continued';
  /** How many runs' sessions stay, as typed; the older ones are archived. */
  keepRuns: string;
  /** `default`: none of its own, so as any new session. */
  permissionMode: RoutinePermissionMode;
  /** `default`: Claude Code's own. */
  model: string;
  effort: StartEffort | typeof CLAUDE_DEFAULT;
  missed: RoutineMissed;
  notify: RoutineNotify;
  /** Limits as typed; empty uses the setting. */
  maxWorkMinutes: string;
  maxSpendUsd: string;
  maxRunsPerDay: string;
  timeoutMinutes: string;
  /** For a session: the command that decides whether it starts; empty for none. */
  check: string;
  /** How long that may take, and the one exit that means nothing to do; empty for the usual. */
  checkSeconds: string;
  checkNothing: string;
  /** Its last day in words, and its most runs; empty for no end. */
  until: string;
  maxRuns: string;
  /** Its runs share a memory. */
  long: boolean;
}

/** A folder the form offers under a project's name. */
export interface ProjectFolder {
  label: string;
  path: string;
}

/**
 * The folders the form's project choice offers: one per project, its main checkout (the first
 * folder that is no linked worktree, else its first folder). A project's worktrees are not
 * listed: each would show under the project's name again. Projects that share a name carry
 * their folder, so two choices never read the same.
 */
export function projectFolders(
  projects: readonly {
    name: string;
    roots: readonly { path: string; worktree: boolean }[];
  }[],
): ProjectFolder[] {
  const picked: ProjectFolder[] = [];
  const seen = new Set<string>();
  for (const project of projects) {
    const root = project.roots.find((r) => !r.worktree) ?? project.roots[0];
    if (!root || seen.has(root.path)) continue;
    seen.add(root.path);
    picked.push({ label: project.name, path: root.path });
  }
  const times = new Map<string, number>();
  for (const f of picked) times.set(f.label, (times.get(f.label) ?? 0) + 1);
  return picked.map((f) =>
    (times.get(f.label) ?? 0) > 1 ? { label: `${f.label} (${f.path})`, path: f.path } : f,
  );
}

export const EMPTY_FORM: RoutineForm = {
  action: 'start',
  name: '',
  prompt: '',
  command: '',
  cwd: '',
  when: '',
  sessionMode: 'fresh',
  keepRuns: '10',
  permissionMode: CLAUDE_DEFAULT,
  model: CLAUDE_DEFAULT,
  effort: CLAUDE_DEFAULT,
  // A laptop sleeps: a run missed then is made up for once, which suits most.
  missed: 'late-once',
  notify: 'always',
  maxWorkMinutes: '',
  maxSpendUsd: '',
  maxRunsPerDay: '',
  timeoutMinutes: '',
  check: '',
  checkSeconds: '',
  checkNothing: '',
  until: '',
  maxRuns: '',
  long: false,
};

/** A day as the Last day box takes it: 2027-01-15. */
function dayWords(at: number): string {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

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
    keepRuns: String(r.keepRuns),
    permissionMode: r.permissionMode ?? CLAUDE_DEFAULT,
    model: r.model ?? CLAUDE_DEFAULT,
    effort: r.effort ?? CLAUDE_DEFAULT,
    missed: r.missed,
    notify: r.notify,
    maxWorkMinutes: String(r.maxWorkMinutes),
    maxSpendUsd: String(r.maxSpendUsd),
    maxRunsPerDay: String(r.maxRunsPerDay),
    timeoutMinutes: String(r.timeoutMinutes),
    check: r.check?.command ?? '',
    checkSeconds: r.check?.seconds ? String(r.check.seconds) : '',
    checkNothing: r.check?.nothingExit ? String(r.check.nothingExit) : '',
    until: r.until ? dayWords(r.until) : '',
    maxRuns: r.maxRuns ? String(r.maxRuns) : '',
    long: r.long === true,
  };
}

/** Words in the When box that stand for a rule as it is, until they are changed. */
export interface KeptWhen {
  words: string;
  when: RoutineWhen;
}

/** New routine filled in: from a starter, a routine to copy, or a session. */
export interface RoutinePrefill {
  form: RoutineForm;
  kept: KeptWhen | null;
}

/** A starter's form; the folder stays what it was. Told only when there is something to say. */
export function starterForm(s: RoutineStarter, now: number, cwd = ''): RoutinePrefill {
  const form: RoutineForm = {
    ...EMPTY_FORM,
    name: s.name,
    prompt: s.prompt,
    cwd,
    when: s.when,
    notify: 'news',
  };
  const read = readWhen(s.when, now);
  if (!s.onTheFirst || !('when' in read) || read.when.kind !== 'repeat')
    return { form, kept: null };
  const day = new Date(read.when.first);
  const first = (month: number) =>
    new Date(day.getFullYear(), month, 1, day.getHours(), day.getMinutes()).getTime();
  const at = first(day.getMonth());
  const when = { ...read.when, first: at > now ? at : first(day.getMonth() + 1) };
  return { form, kept: { words: s.when, when } };
}

const cut = (name: string, max: number): string =>
  name.length <= max ? name : name.slice(0, max).trimEnd();

/** The settings a routine's limits follow, by the form's field. */
const LIMIT_SETTINGS = {
  maxWorkMinutes: 'routineMaxWorkMinutes',
  maxSpendUsd: 'routineSpendUsd',
  maxRunsPerDay: 'routineRunsPerDay',
  timeoutMinutes: 'routineScriptMinutes',
} as const satisfies Partial<Record<keyof RoutineForm, keyof AppSettings>>;

/**
 * A new routine's form filled from one there is: "… copy", its rule as it is, and its limits empty
 * where they equal the settings, so that they go on following those. One whose single time is gone
 * is on demand.
 */
export function duplicateForm(
  r: RoutineView,
  now: number,
  settings?: Partial<AppSettings>,
): RoutinePrefill {
  const form = formOf(r);
  const gone = r.when.kind === 'once' && r.when.at <= now;
  const room = NAME_MAX - ROUTINE_DIALOG.copyOf('').length;
  const limits = Object.fromEntries(
    Object.entries(LIMIT_SETTINGS).flatMap(([field, setting]) =>
      settings?.[setting] === r[field as keyof typeof LIMIT_SETTINGS] ? [[field, '']] : [],
    ),
  );
  return {
    form: {
      ...form,
      ...limits,
      name: ROUTINE_DIALOG.copyOf(cut(r.name, room)),
      when: gone ? '' : form.when,
      // An end gone by is the other routine's; a number of runs starts anew.
      until: r.until && r.until > now ? form.until : '',
    },
    kept: r.when.kind === 'demand' || gone ? null : { words: form.when, when: r.when },
  };
}

/**
 * A new routine's form filled from a session: its title, first prompt, folder and model; when it
 * runs is left to say. The first prompt and the model are in the transcript's facts alone: without
 * them (null: nothing of it was read) the prompt is left to write.
 */
export function sessionForm(
  s: Pick<Session, 'cwd'>,
  title: string,
  facts: Pick<ActivityFacts, 'firstPrompt' | 'cwd' | 'model'> | null,
): RoutinePrefill {
  const model = facts?.model ?? '';
  return {
    form: {
      ...EMPTY_FORM,
      name: cut(title.replace(/\s+/g, ' ').trim(), NAME_MAX),
      prompt: facts?.firstPrompt ?? '',
      cwd: s.cwd ?? facts?.cwd ?? '',
      // A transcript names replies no model wrote too ("<synthetic>").
      model: /^claude-[\w.[\]-]+$/.test(model) ? model : CLAUDE_DEFAULT,
    },
    kept: null,
  };
}

/** The schedule as typed, read: on demand, once at a time, or a repeat from its first time. */
export const readWhen = (
  text: string,
  now: number,
  tz?: string,
): { when: RoutineWhen } | { error: string } =>
  readTypedWhen(text, now, tz, ROUTINE_PROBLEMS.passed);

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

export type FormField =
  | 'name'
  | 'prompt'
  | 'command'
  | 'cwd'
  | 'when'
  | 'keepRuns'
  | 'limits'
  | 'check'
  | 'checkSeconds'
  | 'checkNothing'
  | 'until'
  | 'maxRuns';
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

/** The check as typed; null for none: a command needs none, and an empty box is none. */
export function formCheck(f: RoutineForm): RoutineCheck | null {
  if (f.action !== 'start' || !f.check.trim()) return null;
  const seconds = limitOf(f.checkSeconds);
  const nothingExit = limitOf(f.checkNothing);
  return {
    command: f.check.trim(),
    ...(seconds === undefined ? {} : { seconds }),
    ...(nothingExit === undefined ? {} : { nothingExit }),
  };
}

/** What a check's exits mean, under its box. */
export const checkExitWords = (f: Pick<RoutineForm, 'checkNothing'>): string =>
  ROUTINE_DIALOG.checkExits(nothingWords(f.checkNothing.trim()));

/** What is wrong with the check as typed, and in which of its fields. */
export function checkFormProblem(f: RoutineForm): FormProblem | null {
  const check = formCheck(f);
  const wrong = check && checkFieldProblem(check);
  if (!wrong) return null;
  const fields = {
    command: 'check',
    seconds: 'checkSeconds',
    nothingExit: 'checkNothing',
  } as const;
  return { field: fields[wrong.field], message: wrong.message };
}

/** A time as a check's is said: "1.2 s", "45 s". */
const secondsWords = (ms: number): string =>
  `${ms < 10_000 ? Math.round(ms / 100) / 10 : Math.round(ms / 1000)} s`;

/** What came of Try it now, in a sentence. */
export function triedWords(t: RoutineCheckTried): string {
  const W = ROUTINE_DIALOG.tried;
  const then =
    t.verdict === 'start'
      ? W.start
      : t.verdict === 'nothing'
        ? W.nothing
        : t.why
          ? W.failed(t.why)
          : W.failedBare;
  return `${W.exit(t.exit, secondsWords(t.ms))}: ${then}.`;
}

/** What its end is as typed: undefined where a box cannot be read. */
const endOfForm = (
  f: RoutineForm,
  now: number,
): { until: number | null; maxRuns: number | null } => {
  const read = f.until.trim() ? readUntil(f.until, now) : null;
  return {
    until: read && 'at' in read ? read.at : null,
    maxRuns: limitOf(f.maxRuns) ?? null,
  };
};

/** Its last day read back: "Ends Fri 15 Jan 23:59"; null while the box is empty or not a date. */
export function untilWords(f: RoutineForm, now: number, fmt: RoutineFormat): string | null {
  const { until } = endOfForm(f, now);
  return until === null ? null : ROUTINE_DIALOG.untilRead(fmt.when(until));
}

/** Whether its runs leave sessions behind to tidy: one continued session is never archived. */
export const keeps = (f: Pick<RoutineForm, 'action' | 'sessionMode'>): boolean =>
  f.action === 'start' && f.sessionMode === 'fresh';

/**
 * The form's checks before sending, the server's own in its words: a name, a prompt or a command
 * by its kind, a folder, a schedule it reads (or left as it was: `keptWhen`), limits that are
 * positive numbers. The first problem.
 */
export function formProblem(
  f: RoutineForm,
  now: number,
  opts: { tz?: string; keptWhen?: string; keptUntil?: string; read?: WhenRead | null } = {},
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
  const check = checkFormProblem(f);
  if (check) return check;
  // Words left as the routine had them keep its rule (Edit), whether or not they read back.
  const when = f.when === opts.keptWhen ? null : readWhen(f.when, now, opts.tz);
  if (when && 'error' in when) {
    const message = modelReadProblem(f.when, when.error, now, opts.tz, opts.read);
    if (message) return { field: 'when', message };
  }
  // A last day left as it was may have gone by: a finished routine can still be renamed.
  const until = f.until.trim() && f.until !== opts.keptUntil ? readUntil(f.until, now) : null;
  if (until && 'error' in until)
    return { field: 'until', message: ROUTINE_PROBLEMS.until(until.error) };
  const most = limitOf(f.maxRuns);
  if (most !== undefined && !Number.isInteger(most))
    return { field: 'maxRuns', message: ROUTINE_PROBLEMS.maxRuns };
  if (keeps(f)) {
    const kept = limitOf(f.keepRuns);
    if (kept !== undefined && !Number.isInteger(kept))
      return { field: 'keepRuns', message: ROUTINE_PROBLEMS.keepRuns };
  }
  const limits =
    f.action === 'start' ? [f.maxWorkMinutes, f.maxSpendUsd, f.maxRunsPerDay] : [f.timeoutMinutes];
  if (limits.some((l) => Number.isNaN(limitOf(l))))
    return { field: 'limits', message: ROUTINE_PROBLEMS.limit };
  return null;
}

/**
 * Words the form's reader refused, against the small model's read of them (when-reader.ts): fine
 * when it read them as a schedule the reader takes; still reading; not understood; or, with no read
 * (or none to be had), the reader's own refusal.
 */
function modelReadProblem(
  text: string,
  refusal: string,
  now: number,
  tz: string | undefined,
  read: WhenRead | null | undefined,
): string | null {
  const r = readFor(text, read);
  if (r?.state === 'waiting') return ROUTINE_PROBLEMS.reading;
  if (r?.state === 'notUnderstood') return ROUTINE_PROBLEMS.notUnderstood;
  if (r?.state === 'understood') {
    const again = readWhen(r.phrase, now, tz);
    return 'error' in again ? again.error : null;
  }
  return refusal;
}

/**
 * The form as it is sent: words the reader refused give way to the small model's phrase for them,
 * the one the box read back; the box itself keeps the words as typed. Otherwise the form as it is.
 */
export function withRead(
  f: RoutineForm,
  now: number,
  read: WhenRead | null | undefined,
  tz?: string,
): RoutineForm {
  const r = readFor(f.when, read);
  if (r?.state !== 'understood' || !('error' in readWhen(f.when, now, tz))) return f;
  return { ...f, when: r.phrase };
}

/** What New routine sends (check formProblem first); words left as filled in send their rule. */
export function routineCreate(
  f: RoutineForm,
  now: number,
  tz?: string,
  kept?: KeptWhen | null,
): RoutineCreate | null {
  const when = kept && f.when === kept.words ? { when: kept.when } : readWhen(f.when, now, tz);
  if ('error' in when) return null;
  const { until, maxRuns } = endOfForm(f, now);
  const check = formCheck(f);
  const common = {
    name: f.name.replace(/\s+/g, ' ').trim(),
    cwd: f.cwd.trim(),
    when: when.when,
    missed: f.missed,
    notify: f.notify,
    ...(until === null ? {} : { until }),
    ...(maxRuns === null ? {} : { maxRuns }),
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
    ...(keeps(f) && f.keepRuns.trim() ? { keepRuns: limitOf(f.keepRuns) } : {}),
    permissionMode: f.permissionMode,
    model: f.model === CLAUDE_DEFAULT ? null : f.model,
    effort: f.effort === CLAUDE_DEFAULT ? null : f.effort,
    maxWorkMinutes: limitOf(f.maxWorkMinutes) ?? null,
    maxSpendUsd: limitOf(f.maxSpendUsd) ?? null,
    maxRunsPerDay: limitOf(f.maxRunsPerDay) ?? null,
    ...(check ? { check } : {}),
    ...(f.long ? { long: true } : {}),
  };
}

const CHECK_KEYS = ['check', 'checkSeconds', 'checkNothing'] as const;

const KEPT_KEYS = [
  'maxWorkMinutes',
  'maxSpendUsd',
  'maxRunsPerDay',
  'timeoutMinutes',
  'keepRuns',
  'permissionMode',
  'model',
  'effort',
] as const;

/**
 * What Edit sends: what changed against the routine. The schedule, the limits, the permission
 * mode, the model and the effort go only when they changed, so a rule shown in the server's words
 * ("Every weekday at 09:00") and limits that follow the settings are kept as they were, and an edit
 * of the prompt never touches what a run may do.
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
  const kept = new Set<string>(KEPT_KEYS.filter((k) => f[k] === before[k]));
  if (whenSame) kept.add('when');
  // Its check and its end go only when they changed; emptied, as null, which takes them away.
  const same = (keys: readonly (keyof RoutineForm)[]) => keys.every((k) => f[k] === before[k]);
  const end = endOfForm(f, now);
  const changed: RoutineEdit = {
    ...(f.action === 'run' || same(CHECK_KEYS) ? {} : { check: formCheck(f) }),
    ...(same(['until']) ? {} : { until: end.until }),
    ...(same(['maxRuns']) ? {} : { maxRuns: end.maxRuns }),
    ...(f.action === 'run' || same(['long']) ? {} : { long: f.long }),
  };
  for (const key of ['check', 'until', 'maxRuns', 'long']) kept.add(key);
  const rest = Object.fromEntries(Object.entries(body).filter(([k]) => !kept.has(k)));
  return { ...rest, ...changed } as RoutineEdit;
}

// ------------------------------------------------------------------ the history

/** When a run started, or was due when it never started. */
export const runAt = (run: Pick<RoutineRunView, 'startedAt' | 'dueAt'>): number =>
  run.startedAt ?? run.dueAt;

/** How long a run took: "14 min", "40 s"; null while it runs and when it never started. */
function runLength(run: RoutineRunView): string | null {
  const ms =
    run.workMinutes > 0
      ? run.workMinutes * 60_000
      : run.hostedId === null && run.startedAt !== null && run.endedAt !== null
        ? run.endedAt - run.startedAt
        : 0;
  if (ms <= 0) return null;
  return ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`;
}

const MONTH = 30 * 86_400_000;
/** The most runs GET /api/routines/:id sends. */
const RUNS_SENT = 100;

/**
 * Its last 30 days in one line: "Last 30 days: 22 runs, 2 failed, $9.40". Where all the runs the
 * server sent are younger, older ones may be missing: then it speaks of those runs. Null with none.
 */
export function monthWords(runs: readonly RoutineRunView[], now: number): string | null {
  const recent = runs.filter((r) => r.startedAt !== null && now - r.startedAt <= MONTH);
  if (recent.length === 0) return null;
  const H = ROUTINE_HISTORY;
  const failed = recent.filter((r) => badOutcome(r.outcome)).length;
  const spend = recent.reduce((sum, r) => sum + (r.spendUsd ?? 0), 0);
  const capped = runs.length >= RUNS_SENT && runs.every((r) => now - runAt(r) <= MONTH);
  const parts = [
    capped ? null : H.runs(recent.length),
    failed > 0 ? H.failed(failed) : null,
    spend > 0 ? usd(spend) : null,
  ].filter(Boolean);
  const head = capped ? H.lastRuns(recent.length) : H.month;
  return parts.length > 0 ? `${head}: ${parts.join(', ')}` : head;
}

/** The run open on arrival: the newest whose time has come, not one skipped ahead. */
export const newestRunId = (runs: readonly RoutineRunView[], now: number): string | null =>
  (runs.find((r) => runAt(r) <= now) ?? runs[0])?.id ?? null;

/** A run's line in the history. */
export interface RunLine {
  id: string;
  when: string;
  outcome: string;
  outcomeId: RoutineRunView['outcome'];
  /** Why it ended this way, in words; null when it says nothing more. */
  why: string | null;
  /** On its line, after the outcome: why a run that went wrong did, else what it found. */
  gist: string | null;
  shape: Shape;
  /** Run now, Retry, or at its time (late). */
  trigger: string;
  /** "14 min": worked, not counting waiting on the owner; a command's, from start to end. */
  duration: string | null;
  /** "$0.42" */
  cost: string | null;
  /** "exit code 1" */
  exit: string | null;
  /** The session it started, to link to. */
  hostedId: string | null;
  /** That session was archived, by the routine's own tidying or by the owner. */
  archived: boolean;
  /** A session's last reply, as Markdown; a script's last lines of output. */
  output: string | null;
  /** Its check: "Check: exit 0, 1.2 s", and what that printed. */
  check: { label: string; output: string | null } | null;
}

export function runLine(run: RoutineRunView, fmt: RoutineFormat): RunLine {
  const trigger = ROUTINES.triggers[run.trigger];
  const why = run.why?.trim() || null;
  const found = foundIn(run);
  return {
    id: run.id,
    when: fmt.when(runAt(run)),
    outcome: ROUTINES.outcomes[run.outcome],
    outcomeId: run.outcome,
    shape: runShape(run.outcome),
    why,
    gist: badOutcome(run.outcome) ? (why ?? found) : (found ?? why),
    trigger: run.late ? `${trigger}, ${ROUTINES.late}` : trigger,
    duration: runLength(run),
    cost: run.spendUsd !== null && run.spendUsd > 0 ? usd(run.spendUsd) : null,
    exit: run.exitCode === null ? null : ROUTINE_HISTORY.exitCode(run.exitCode),
    hostedId: run.hostedId,
    archived: run.hostedId !== null && run.archived === true,
    output: run.output?.trim() || null,
    check: run.check
      ? {
          label: ROUTINE_HISTORY.check(run.check.exit, secondsWords(run.check.ms)),
          output: run.check.output,
        }
      : null,
  };
}

/** Whether an outcome went wrong, for its mark. */
export const badOutcome = (o: RoutineRunView['outcome']): boolean =>
  o === 'failed' || o === 'limit' || o === 'refused' || o === 'missed';
