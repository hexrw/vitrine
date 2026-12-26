// A row of the Sessions list, two lines: the title alone on the first; on the second its state in
// words, at most two more facts, picked by what matters in that state (shownFacts), and its age.
// Everything else known about it is in the row's details (rowDetails: its tooltip, its description
// for a screen reader) and on the session's own bar. The running state is the row's shade
// (rowShade), said in words on line 2 as well, so no state rests on colour alone. Plain data in,
// plain data out.
import type { HostedSession, SessionInboxMark } from '@shared/types';
import { cacheState, cacheWords } from './cache';
import { contextFigure, contextMeaning } from './context';
import { stamp } from './format';
import { inboxMarkLabel } from './glossary';
import { AUTO, SLOT, TERMINAL } from './glossary-terminal';
import { ANSWER } from './glossary-todo';
import { heavyLabel } from './heavy-mark';
import { hostedLook } from './hosted';
import {
  DEFAULT_LIMITS,
  keepAwakeMark,
  type LifecycleLimits,
  restartWords,
  wakeWords,
} from './lifecycle';
import { routineMark } from './routine-mark';
import { selfControlMark } from './self-control';
import { sessionCan } from './session-can';
import { kindMark } from './session-kind';
import type { SlotRole } from './slot';
import { sessionStartBadge } from './start-options';
import {
  activeAtOf,
  type RowDetail,
  rowDetail,
  rowPlace,
  type StateKey,
  sleepFacts,
  stateOf,
} from './terminal-list';
import { wakeUpMark } from './wake-ups';
import { elsewhereNote } from './where-running';

/**
 * The row's shade: needs you (the waiting wash), works, or idles while it runs here; none for
 * what does not run here (asleep, ended, archived, elsewhere), which reads quiet instead.
 */
export type RowShade = 'needs' | 'working' | 'idle' | null;

export function rowShade(s: HostedSession): RowShade {
  const state = stateOf(s);
  if (state === 'needs') return 'needs';
  if (state === 'working') return 'working';
  if (state === 'idle') return 'idle';
  return null;
}

/**
 * A row's look, as class names (session-list.tsx draws them; session-row.test.ts reads them for
 * its contrast and its tell-apart tables). The fill says the state and nothing changes it: a
 * hover draws a thin ring, so a hovered row never reads as another state (a hovered idle row
 * looked like a working one when the hover deepened the shade). The open row has a stronger ring,
 * on its shade or on the plain fill; chosen ones the accent's wash and ring, a deeper ring hovered.
 */
export const ROW_LOOK = {
  needs: 'bg-waiting-wash',
  working: 'bg-busy-wash',
  idle: 'bg-idle-wash',
  hover: 'hover:ring-1 hover:ring-foreground/15 hover:ring-inset',
  open: 'ring-[1.5px] ring-foreground/25 ring-inset',
  openPlain: 'bg-fill',
  chosen: 'bg-primary/10 ring-1 ring-primary/40 ring-inset hover:ring-primary/70',
} as const;

/** The classes of a row's look; the chosen look takes the place of the others. */
export function rowLook(shade: RowShade, open: boolean, chosen: boolean): string[] {
  if (chosen) return [ROW_LOOK.chosen];
  const fill: string | null = shade ? ROW_LOOK[shade] : open ? ROW_LOOK.openPlain : null;
  return [fill, open ? ROW_LOOK.open : ROW_LOOK.hover].filter((c): c is string => c !== null);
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

/** A fact a row can show beside its state and its age. */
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

/** How many of them a row shows at most. */
export const ROW_FACTS = 2;

/**
 * Which facts matter first in each state. Asking: what makes an answer urgent. Working: what it
 * costs and holds up. Not working: what waits in it for the next prompt. The rest follow in one
 * order.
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

/**
 * The facts a row shows, at most ROW_FACTS, the project named on line 2 counted as one. The cache
 * shows only once it runs out and the context only from the first compaction reminder; ordered by
 * cache (`byCache`) every row shows its cache first, since that is what the order is about. What
 * the session scheduled for itself has a line of its own under the row, with its Cancel.
 */
export function shownFacts(
  s: HostedSession,
  known: FactWords,
  w: Pick<RowWorld, 'now' | 'remindAt'>,
  view: { byProject: boolean; byCache: boolean },
): RowFact[] {
  const cache = cacheState(s.cache, w.now);
  const step = contextFigure(s.context, w.remindAt)?.step;
  const pressing = (fact: RowFact) =>
    fact === 'cache'
      ? view.byCache || cache === 'ending' || cache === 'urgent'
      : fact === 'context'
        ? step === 'warn' || step === 'full'
        : fact !== 'self';
  const order = FACT_ORDER[stateOf(s)];
  const first: readonly RowFact[] = view.byCache
    ? ['cache', ...order.filter((f) => f !== 'cache')]
    : order;
  const room = ROW_FACTS - (placed(s, view.byProject) ? 1 : 0);
  return first.filter((f) => known[f] && pressing(f)).slice(0, room);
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
    restart && !restart.interrupted ? restart.words : null,
    rowPlace(s, byProject),
    ...FACT_ORDER[stateOf(s)].map((fact) => known[fact]),
    TERMINAL.activeAgo(stamp(activeAtOf(s), now)),
  ].filter((words): words is string => !!words);
}
