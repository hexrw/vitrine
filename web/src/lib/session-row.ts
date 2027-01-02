// A card of the Sessions list: its title, one warning when there is one (rowWarning), its state as a
// mark and its age. It takes a second line only when it has something to say
// (secondLine): what it asks, what it does now, why it stopped, where else it runs, a wake-up that
// is due, and at rest that it may have stopped too early or what it said last. Everything else known
// about it is in the row's details (rowDetails: its tooltip, its description for a screen reader) and
// on the session's own bar. No state rests on colour alone: the marks differ in shape
// (components/state-shape.tsx), and each has its word. Plain data in, plain data out.
import { refusedToday } from '@shared/blocked-words';
import type {
  HostedSession,
  SessionInboxMark,
  SessionsNowResponse,
  TodoDialog,
} from '@shared/types';
import { overlapRow, overlapSentence } from '@shared/worktree-words';
import { cacheState, cacheWords } from './cache';
import { contextFigure, contextMeaning } from './context';
import { stamp } from './format';
import { inboxMarkLabel, USING_BROWSER } from './glossary';
import { ASKS, AUTO, DOES, FRESH, SLOT, STOPPED_EARLY, TERMINAL } from './glossary-terminal';
import { ANSWER } from './glossary-todo';
import { heavyLabel } from './heavy-mark';
import { endedLabel, hostedLook } from './hosted';
import {
  DEFAULT_LIMITS,
  isArchived,
  keepAwakeMark,
  type LifecycleLimits,
  restartWords,
  wakeWords,
} from './lifecycle';
import { nowWords } from './now';
import { routineMark } from './routine-mark';
import { selfControlMark } from './self-control';
import { sessionCan } from './session-can';
import { kindMark } from './session-kind';
import type { SlotRole } from './slot';
import { sessionStartBadge } from './start-options';
import { blockedWords, teamFacts } from './team';
import {
  activeAtOf,
  projectLabel,
  type RowDetail,
  rowDetail,
  rowPlace,
  type StateKey,
  sleepFacts,
  sleepWords,
  stateOf,
} from './terminal-list';
import { dueWakeUp, waitsLine, wakeUpMark } from './wake-ups';
import { elsewhereNote } from './where-running';

/** How long a session that stopped with an error says so on its row, as on the home pane. */
const STOPPED_FOR = 24 * 3_600_000;

/** It stopped with an error, not long ago. */
export const rowFailed = (s: HostedSession, now: number): boolean =>
  s.state === 'exited' && s.exitReason === 'crashed' && now - (s.exitedAt ?? 0) < STOPPED_FOR;

/** A path by its last name; a command without the change into its folder before it. */
function named(tool: string, target: string): string {
  if (tool === 'Bash') return target.replace(/^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*&&\s*/, '');
  return FILE_TOOLS.has(tool) ? (target.split('/').filter(Boolean).pop() ?? target) : target;
}
const FILE_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Read', 'LS']);

/** A tool's verb of a table, if it has one. */
const verbOf = (table: Record<string, string>, tool: string): string | undefined =>
  Object.hasOwn(table, tool) ? table[tool] : undefined;

/**
 * What a session does now, as the chat says a call: "Runs bun test", "Edits cart.ts"; in a word
 * ("Using a browser") where the call names nothing. Null between calls.
 */
export function doesNow(
  data: SessionsNowResponse | undefined,
  id: string | null | undefined,
): string | null {
  const now = id ? data?.sessions[id] : undefined;
  if (!data || !now) return null;
  const words = nowWords(now, data.now);
  const call = now.call;
  if (!words || !call || call.browser || !call.target) return words;
  const verb = verbOf(DOES, call.name);
  return verb ? `${verb} ${named(call.name, call.target)}` : words;
}

/**
 * What a waiting session asks, from Claude Code's own dialog (To do's): the question, or the
 * permission as a question, "Run docker compose up?". Null when the dialog says neither.
 */
export function asksNow(dialog: TodoDialog | null | undefined): string | null {
  if (!dialog) return null;
  if (dialog.kind === 'question') return dialog.asking?.questions[0]?.question ?? null;
  if (dialog.kind !== 'permission' || !dialog.tool || !dialog.action) return null;
  const verb = verbOf(ASKS, dialog.tool) ?? TERMINAL.asksTool(dialog.tool);
  return `${verb} ${named(dialog.tool, dialog.action)}?`;
}

/** Whether a long-living session is about to go on by itself, as its keeper last said (LongMark). */
export const goesOnItself = (s: Pick<HostedSession, 'long'>): boolean => s.long?.state === 'going';

/** That it may have stopped too early, and for a long-living one that it goes on by itself. */
const stoppedRow = (s: HostedSession): string | null =>
  s.stoppedEarly
    ? [STOPPED_EARLY.row, goesOnItself(s) ? STOPPED_EARLY.rowLong : null].filter(Boolean).join(', ')
    : null;

/** The session started fresh from its handoff, until something is typed into this one again. */
const wentOn = (s: HostedSession): string | null =>
  s.continuedIn && (s.promptedAt ?? 0) <= s.continuedIn.at ? FRESH.row(s.continuedIn.title) : null;

/**
 * The row's second line, or null for a session with nothing to say: archived, or at rest, waiting for
 * nothing to happen (docs/scheduling.md) and with nothing it said last known (or the setting
 * `sessionLastWords` off). A working one always has it, so its row keeps its height between two
 * things it does. In the waiting ink where it waits on the owner, else muted: the mark says what
 * failed. A member of a team that says it is blocked says so, with its words, whatever else it does,
 * in the full ink: somebody has to see it. `line`: rowLine's words; `asks`: what it asks, when its
 * dialog is known (asksNow).
 */
export function secondLine(
  s: HostedSession,
  line: RowDetail,
  now: number,
  asks: string | null = null,
): { text: string; tone: 'plain' | 'waiting' | 'blocked' } | null {
  const state = stateOf(s);
  // What blocks it is said even of one that stopped with an error.
  if (state !== 'needs' && rowFailed(s, now)) return { text: endedLabel(s), tone: 'plain' };
  if (state === 'needs') return { text: asks ?? line.text, tone: 'waiting' };
  const blocked = isArchived(s) ? null : blockedWords(s);
  if (blocked) return { text: blocked, tone: 'blocked' };
  const shared = overlapRow(s.overlaps);
  if (state === 'working' || state === 'elsewhere' || wakeWords(s)) {
    return { text: [line.text, shared].filter(Boolean).join(' · '), tone: 'plain' };
  }
  // Its state is the mark's to say, so neither of these names it.
  const due = isArchived(s) ? null : dueWakeUp(s, now);
  if (due) return { text: due, tone: 'plain' };
  const restart = restartWords(s);
  if (restart?.interrupted) return { text: restart.words, tone: 'plain' };
  if (isArchived(s)) return null;
  // What it waits for to go on by itself or when it wakes, resting or asleep, that it may have stopped too early, the
  // session it was continued in and the files another one changes too. With none, what it said last.
  const quiet =
    [waitsLine(s, now), stoppedRow(s), wentOn(s), shared].filter(Boolean).join(' · ') ||
    s.lastWords;
  return quiet ? { text: quiet, tone: 'plain' } : null;
}

/**
 * What a row with nothing to say shows where every row has a second line (List density,
 * Comfortable): why it sleeps and since when, else where it is. Never its state in a word: the mark
 * says it, and a screen reader is told apart.
 */
export function quietLine(
  s: HostedSession,
  byProject: boolean,
  now = Date.now(),
  limits: LifecycleLimits = DEFAULT_LIMITS,
): string {
  const place = rowPlace(s, byProject) ?? projectLabel(s);
  return [sleepWords(s, now, limits), place].filter(Boolean).join(' · ');
}

/**
 * How a row's numbers (context, cache, heavy use) are inked. `warns`: in the warning colours past
 * their limits, where the session runs or a wake of it is asked, so the number is a cost now.
 * `quiet`: muted, whatever the number, where nothing runs: what it means is in the tooltip, and
 * what a prompt would cost is said when one is about to be sent (src/shared/cold-send.ts).
 */
export type FactTone = 'warns' | 'quiet';

export const factTone = (s: HostedSession): FactTone =>
  stateOf(s) === 'sleeping' && !wakeWords(s) ? 'quiet' : 'warns';

/** What a running session does now (api/now.ts), as far as line 2 needs it. */
export interface RowDoing {
  words: string | null;
  browser: boolean;
}

/**
 * Line 2's words: its state, short. Asking now says what it asks; working says what it does now
 * (else Working); idle says Idle, what does not run says Sleeping or Archived, or that it runs
 * elsewhere. On a phone, where no tooltip or button beside the row says it, what does not run says
 * what can be done with it instead (session-can.ts). Why it sleeps and since when, and its folder,
 * are in the row's details; without the projects' headings over the rows the project is named here
 * (`placed`). A turn a restart cut off is said here too: it waits for the owner to go on.
 */
export function rowLine(
  s: HostedSession,
  doing: RowDoing | null,
  byProject: boolean,
  now = Date.now(),
  limits: LifecycleLimits = DEFAULT_LIMITS,
  phone = false,
): RowDetail {
  const state = stateOf(s);
  // A wake waiting its turn says so instead.
  const can = phone && !wakeWords(s) ? sessionCan({ hosted: s }).short : null;
  if (!can && (state === 'needs' || state === 'elsewhere' || wakeWords(s))) {
    return rowDetail(s, byProject, now, limits);
  }
  const look = hostedLook(s);
  // Starting reads as itself; working says what it does, when known.
  const words = can ?? (state === 'working' ? doing?.words || look.label : look.label);
  const restart = restartWords(s);
  const cut = restart?.interrupted ? restart.words : null;
  const place = placed(s, byProject) ? rowPlace(s, false) : null;
  return {
    text: [words, cut, place].filter(Boolean).join(' · '),
    tone: cut ? 'needs' : state === 'elsewhere' ? 'elsewhere' : 'plain',
  };
}

/** Whether line 2 names the project: no heading over the row does, and nothing pressing is said. */
function placed(s: HostedSession, byProject: boolean): boolean {
  const state = stateOf(s);
  return !byProject && state !== 'needs' && state !== 'elsewhere' && !wakeWords(s);
}

/** What is known of a session beside its state and its age: in its row's details, each in words. */
export type RowFact =
  | 'cache'
  | 'context'
  | 'heavy'
  | 'slot'
  | 'answers'
  | 'start'
  | 'auto'
  | 'wake'
  | 'marks'
  | 'self'
  | 'routine'
  | 'awake'
  | 'inbox'
  | 'kind';

/** Those a row shows beside its age, as a number: the warnings, one at a time. */
export type RowWarning = Extract<RowFact, 'cache' | 'context' | 'heavy'>;

/**
 * The order a row's details list them in, by state, and so which warning a row shows of two. Asking:
 * what makes an answer urgent. Working: what it costs and holds up. Not working: what waits in it
 * for the next prompt. The rest follow in one order.
 */
const REST: readonly RowFact[] = [
  'start',
  'auto',
  'marks',
  'self',
  'routine',
  'awake',
  'inbox',
  'kind',
];
const RESTING: readonly RowFact[] = [
  'cache',
  'answers',
  'wake',
  'context',
  'heavy',
  'slot',
  ...REST,
];
export const FACT_ORDER: Record<StateKey, readonly RowFact[]> = {
  needs: ['cache', 'heavy', 'context', 'answers', 'slot', 'wake', ...REST],
  working: ['slot', 'heavy', 'context', 'cache', 'answers', 'wake', ...REST],
  idle: RESTING,
  elsewhere: RESTING,
  sleeping: RESTING,
};

/** What a row's facts are read from, besides the session. */
export interface RowWorld {
  now: number;
  limits?: LifecycleLimits;
  /** The compaction reminders' threshold (the setting compactRemindAt). */
  remindAt?: number;
  slot: SlotRole;
  /** The state marks' words (session-state.ts rowMarks). */
  marks: readonly string[];
  inbox: SessionInboxMark | null | undefined;
}

export type FactWords = Partial<Record<RowFact, string>>;

/** Every fact known about a session, each in the words its mark says; none for what is not. */
export function factWords(s: HostedSession, w: RowWorld): FactWords {
  const start = sessionStartBadge(s);
  const context = contextFigure(s.context, w.remindAt);
  const all: Record<RowFact, string | null | undefined> = {
    cache: cacheWords(s.cache, w.now),
    context: context && [context.long, contextMeaning(context.step)].filter(Boolean).join('. '),
    heavy: s.heavy && s.heavy.step >= 1 ? heavyLabel(s.heavy) : null,
    slot: !w.slot
      ? null
      : w.slot.role === 'holds'
        ? SLOT.rowHoldsLong
        : SLOT.rowWaitsLong(w.slot.place),
    answers: s.answersWaiting ? ANSWER.waiting(s.answersWaiting) : null,
    start: start && `${start}: ${TERMINAL.startBadgeAbout}`,
    auto: s.autoAccept?.on ? AUTO.mark(s.autoAccept.count) : null,
    wake: wakeUpMark(s, w.now)?.label,
    marks: w.marks.join('\n'),
    self: selfControlMark(s)?.label,
    routine: routineMark(s)?.label,
    awake: keepAwakeMark(s, w.limits),
    inbox: w.inbox && w.inbox.unread > 0 ? inboxMarkLabel(w.inbox.unread, w.inbox.warning) : null,
    kind: kindMark(s),
  };
  const known: FactWords = {};
  for (const fact of FACT_ORDER.idle) {
    const words = all[fact];
    if (words) known[fact] = words;
  }
  return known;
}

const isWarning = (fact: RowFact): fact is RowWarning =>
  fact === 'cache' || fact === 'context' || fact === 'heavy';

/**
 * The one warning a row shows before its age, or null: the cache in its last ten minutes, the
 * context from the first compaction reminder on, heavy use. A healthy number is not shown. Ordered
 * by cache (`byCache`) every row shows its cache, since that is what the order is about.
 */
export function rowWarning(
  s: HostedSession,
  known: FactWords,
  w: Pick<RowWorld, 'now' | 'remindAt'>,
  byCache: boolean,
): RowWarning | null {
  if (byCache) return known.cache ? 'cache' : null;
  const cache = cacheState(s.cache, w.now);
  const step = contextFigure(s.context, w.remindAt)?.step;
  const pressing: Record<RowWarning, boolean> = {
    cache: cache === 'ending' || cache === 'urgent',
    context: step === 'warn' || step === 'full',
    heavy: true,
  };
  return (
    FACT_ORDER[stateOf(s)].filter(isWarning).find((fact) => known[fact] && pressing[fact]) ?? null
  );
}

/**
 * All a row knows, one line each: its state in full (what it asks, why it sleeps and since when,
 * where it runs), its folder or project, every fact, and when it was last active. The row's
 * tooltip and its description for a screen reader.
 */
export function rowDetails(
  s: HostedSession,
  known: FactWords,
  doing: RowDoing | null,
  byProject: boolean,
  now = Date.now(),
  limits: LifecycleLimits = DEFAULT_LIMITS,
): string[] {
  const line = rowLine(s, doing, true, now, limits);
  const asleep = sleepFacts(s, now, limits);
  const state =
    stateOf(s) === 'elsewhere'
      ? elsewhereNote(s, s.liveWhere, now)
      : asleep && !wakeWords(s)
        ? [asleep.words, asleep.when].filter(Boolean).join(', ')
        : line.text;
  const restart = restartWords(s);
  return [
    state,
    doing?.browser && line.text !== USING_BROWSER ? USING_BROWSER : null,
    restart && !restart.interrupted ? restart.words : null,
    s.stoppedEarly ? `${stoppedRow(s)}. ${STOPPED_EARLY.why}` : null,
    s.continuedIn ? FRESH.row(s.continuedIn.title) : null,
    s.lastWords ? TERMINAL.saidLast(s.lastWords) : null,
    s.blockedToday ? refusedToday(s.blockedToday) : null,
    ...teamFacts(s),
    overlapSentence(s.overlaps),
    rowPlace(s, byProject),
    ...FACT_ORDER[stateOf(s)].map((fact) => known[fact]),
    TERMINAL.activeAgo(stamp(activeAtOf(s), now)),
  ].filter((words): words is string => !!words);
}
