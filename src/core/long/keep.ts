// When a long-living session goes on by itself, waits or stops (docs/long-living.md, "Going on by
// itself"), as plain functions of facts: what "work is left" means (workLeft), what the server's clock
// does for one session (decideKeep), what it says (nudgeText and the rest), and its spend and the
// plan's pace. The rows are keep-store.ts and queue.ts, the clock src/server/long/keeper.ts. Nothing
// here reads a file or the store.
import {
  CHECK_IN_AFTER_MS,
  CHECK_INS_IN_ROW,
  FAILED_PROMPTS,
  GOES_ON,
  IDLE_NUDGES,
  type KeepWhy,
  LIMIT_SLACK_MS,
  NUDGE_AFTER_MS,
  NUDGE_EVERY_MS,
  OWNER_HERE_MS,
  type StopWhy,
} from '../../shared/long-keep.ts';
import { usedNow } from '../../shared/plan-accounts.ts';
import { typedWords } from '../../shared/typed-words.ts';
import type { LongItem, LongWord, PlanLimits } from '../../shared/types.ts';
import { likeness, wordsOf } from '../likeness.ts';
import { type LookFacts, type LookWhy, lookDue } from './look-due.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ------------------------------------------------------------------ what is left

/** next: a step that can be taken; criterion: none, but the goal is not met; the others: all wait. */
export type Left =
  | { kind: 'next'; item: LongItem; more: number }
  | { kind: 'criterion'; ref: string; text: string; more: number }
  | { kind: 'owner'; items: LongItem[] }
  | { kind: 'time'; until: number }
  | { kind: 'team' }
  | { kind: 'none' };

/**
 * Whether work is left, and which. A step is left while it is open and nothing it waits for is; the
 * started ones come first, then the owner's order. With no step at all an open criterion of the card
 * stands for one, unless the session was asked about it already (`asked`) or a question of its own is
 * open, which may be why.
 */
export function workLeft(
  items: readonly LongItem[],
  card: {
    criteria: readonly { ref: string; text: string }[];
    questions: number;
    asked: boolean;
  },
): Left {
  const open = items.filter((i) => i.state === 'open' || i.state === 'doing');
  const free = open.filter((i) => i.held === null);
  const item = free.find((i) => i.state === 'doing') ?? free[0];
  if (item) return { kind: 'next', item, more: free.length - 1 };
  if (open.length > 0) {
    // One that waits for a time goes on by itself; only when all the others wait for the owner too.
    const until = open.flatMap((i) => (i.held === 'time' && i.until !== null ? [i.until] : []));
    if (until.length > 0) return { kind: 'time', until: Math.min(...until) };
    // So does one that waits for a teammate, whose done ends it.
    return open.some((i) => i.held === 'team') ? { kind: 'team' } : { kind: 'owner', items: open };
  }
  const [first] = card.criteria;
  if (first && !card.asked && card.questions === 0) {
    return { kind: 'criterion', ...first, more: card.criteria.length - 1 };
  }
  return { kind: 'none' };
}

// ------------------------------------------------------------------ the plan's pace, the spend

export interface Pace {
  /** How many points the week's use runs ahead of the week itself; null when it is not known. */
  ahead: number | null;
}

/** A reading older than this says nothing about now. */
export const PACE_FRESH_MS = 2 * HOUR;

/** The plan's pace from the active account's last reading; null when there is none fresh enough. */
export function paceOf(limits: PlanLimits | null, now: number): Pace | null {
  if (!limits || now - limits.readAt > PACE_FRESH_MS) return null;
  const week = limits.windows.find((w) => w.key === 'seven_day');
  let ahead: number | null = null;
  if (week?.resetsAt && week.resetsAt > now) {
    const elapsed = 100 * Math.min(1, Math.max(0, 1 - (week.resetsAt - now) / (7 * DAY)));
    ahead = usedNow(week, now) - elapsed;
  }
  return { ahead };
}

/**
 * What a session spent in turns its owner did not start, from the runs that started them: each is a
 * stretch of the session's whole spend, from its first figure to its last (`total` while it is open).
 * Two that overlap count once.
 */
export function spentByItself(
  runs: readonly { base: number; end: number | null }[],
  total: number,
): number {
  const stretches = runs
    .map(({ base, end }) => ({ from: base, to: Math.max(base, end ?? total) }))
    .sort((a, b) => a.from - b.from);
  let sum = 0;
  let upTo = Number.NEGATIVE_INFINITY;
  for (const { from, to } of stretches) {
    sum += Math.max(0, to - Math.max(from, upTo));
    upTo = Math.max(upTo, to);
  }
  return sum;
}

/** The last replies say nearly the same: `count` of them, each like the one after it. */
export function sameReplies(replies: readonly string[], count: number): boolean {
  const last = replies.slice(-count).map(wordsOf);
  if (last.length < count || last.some((words) => words.length < 3)) return false;
  return last.every((words, i) => i === 0 || likeness(words, last[i - 1] ?? []) >= 0.85);
}

// ------------------------------------------------------------------ the decision

export interface KeepFacts {
  now: number;
  /** The clock has run steadily since its last gap. */
  settled: boolean;
  pausedAll: boolean;
  /** In the quiet hours. */
  quiet: boolean;
  /** How it stood, and since when. */
  was: { word: LongWord | null; why: string | null; at: number };
  session: {
    /** Archived or removed. */
    gone: boolean;
    /** On its way to another computer. */
    moving: boolean;
    /** Its Claude session runs in another process. */
    elsewhere: boolean;
    /** Its process runs; a nudge wakes one that sleeps. */
    running: boolean;
    /** Its owner put it to sleep, or it did so itself. */
    sentToSleep: boolean;
    /** Claude's status; `idle` with only its own commands in the background. */
    status: 'busy' | 'idle' | 'waiting' | null;
    /** Its box holds unsent text. */
    draft: boolean;
    /** Claude Code's own goal is active: that one keeps it going. */
    goal: boolean;
    /** Its permissions ask for nothing, and its owner did not allow that with nobody watching. */
    unwatched: boolean;
    /** Claude Code does not call the guard that holds what it may not do alone. */
    unguarded: boolean;
    /** Its owner cut its last response off, and wrote nothing since. */
    interrupted: boolean;
    /** A wake-up it asked for is still to come. */
    wakeAt: number | null;
  };
  /** When its owner last wrote to it. */
  ownerAt: number;
  /** When its owner last wrote to it, typed in it or changed a draft for it. */
  hereAt: number;
  /** When its last turn ended; null when it has not had one. */
  endedAt: number | null;
  /** When something was last typed into it, by whoever. */
  promptedAt: number;
  /** What ended it in place of a reply; `cut`: the computer slept, the connection broke. */
  error: 'login' | 'billing' | 'model' | 'cut' | null;
  /** A usage limit is hit: until when. */
  limitUntil: number | null;
  spend: { usd: number; dayUsd: number; allUsd: number; allDayUsd: number };
  pace: Pace | null;
  bounds: { weekAhead: number };
  /** again: the one it asked for did not happen, and its handoff is still fresh. */
  compaction: 'none' | 'under-way' | 'again' | 'failed' | 'done';
  /**
   * Its context is past the owner's "Remind from" and it was reminded without compacting. saved: it
   * was asked for its handoff since, or wrote one, so that a compaction loses nothing it would say.
   */
  full: 'no' | 'reminded' | 'saved';
  /** Work of its own that runs in the background. */
  background: number;
  nudges: {
    today: number;
    max: number;
    lastAt: number | null;
    /** The last ones in a row that no work followed. */
    idle: number;
    /** The last check-ins in a row. */
    checkIns: number;
    checkedAt: number | null;
    /** The last ones in a row that could not be typed. */
    failed: number;
  };
  failing: boolean;
  repeating: boolean;
  left: Left;
  /** What was recorded since it last looked back (look.ts). */
  look: LookFacts;
  /** When its steps last changed. */
  queueAt: number;
}

export type KeepVerdict =
  | { do: 'nothing'; why: KeepWhy }
  | { do: 'wait'; why: KeepWhy }
  | { do: 'stop'; why: StopWhy }
  /** What stopped it is over. */
  | { do: 'go' }
  | { do: 'compact' }
  /** Its context is full: its handoff is asked for, then it is compacted without waiting for it. */
  | { do: 'hand-off' }
  | { do: 'compact-now' }
  | { do: 'check-in' }
  | { do: 'look'; why: LookWhy }
  | { do: 'nudge' };

/** The week's pace counts as back this far under the line, so that it does not stop and go. */
const PACE_BACK = 3;

// The 5-hour window is no bound of its own: what is kept of it for the owner, the shared gate says
// (mayNudge in src/server/long/keeper.ts).
const overPace = (f: KeepFacts, slack = 0): 'week' | null => {
  const ahead = f.pace?.ahead ?? null;
  return f.bounds.weekAhead > 0 && ahead !== null && ahead >= f.bounds.weekAhead - slack
    ? 'week'
    : null;
};

const overBudget = ({ spend }: KeepFacts): 'budget' | 'budget-all' | null => {
  if (spend.usd >= spend.dayUsd) return 'budget';
  return spend.allUsd >= spend.allDayUsd ? 'budget-all' : null;
};

/** Whether what stopped it is over. */
function stopOver(f: KeepFacts): boolean {
  const since = f.was.at;
  switch (f.was.why as StopWhy) {
    case 'owner':
      return f.left.kind !== 'owner' || f.ownerAt > since;
    case 'budget':
    case 'budget-all':
      return overBudget(f) === null;
    case 'week':
      return overPace(f, PACE_BACK) === null;
    case 'no-progress':
    case 'failure':
      return f.ownerAt > since || f.queueAt > since;
    case 'compaction':
      return f.ownerAt > since || f.compaction === 'done';
    // Put right with a command of Claude Code's own (/login, /model), which is no prompt.
    case 'login':
    case 'billing':
    case 'model':
      return f.hereAt > since;
    default:
      return f.ownerAt > since;
  }
}

/**
 * Why Vitrine must not type into the session now by itself, whatever it wants to say: one of the
 * session's own reasons, or null. Every start of the keeper's asks this (mayNudge in
 * src/server/long/keeper.ts).
 */
export function heldBack(f: KeepFacts): KeepWhy | null {
  if (!f.settled) return 'clock';
  if (f.pausedAll) return 'paused-all';
  if (f.was.word === 'paused') return 'paused';
  if (f.session.running && f.session.status !== 'idle')
    return f.session.status === 'busy' ? 'working' : f.session.status ? 'dialog' : 'starting';
  if (f.session.draft) return 'draft';
  if (f.now - f.hereAt < OWNER_HERE_MS) return 'owner-here';
  if (f.quiet) return 'quiet';
  if (f.session.unwatched) return 'unwatched';
  if (f.session.unguarded) return 'unguarded';
  if (f.limitUntil !== null && f.limitUntil > f.now) return 'limit';
  return null;
}

/** A wake-up this near comes first: two prompts would meet. */
const WAKE_NEAR_MS = 10 * 60_000;
/** Stopped for one of these, it still looks back once: that is what it has to learn from. */
const LEARNS_FROM: readonly string[] = ['no-progress', 'failure', 'compaction'] satisfies StopWhy[];

/**
 * Why it looks back now, or null: one is due and the moment is good. Its turn is over, nothing runs in
 * the background, and its conversation is still in the prompt cache; else it waits for the end of a
 * turn that runs anyway.
 */
function looksBack(f: KeepFacts): LookWhy | null {
  const { session: s, look } = f;
  if (!s.running || s.status !== 'idle' || !look.warm || f.error || f.background > 0) return null;
  if (s.wakeAt !== null && s.wakeAt - f.now < WAKE_NEAR_MS) return null;
  if (f.now - Math.max(f.endedAt ?? f.now, f.promptedAt) < NUDGE_AFTER_MS) return null;
  if (heldBack(f) || overBudget(f) || overPace(f)) return null;
  return lookDue(look, f.now, f.left.kind === 'none');
}

/** What a tick does for one long-living session: the first of these that holds. */
export function decideKeep(f: KeepFacts): KeepVerdict {
  const nothing = (why: KeepWhy): KeepVerdict => ({ do: 'nothing', why });
  const wait = (why: KeepWhy): KeepVerdict => ({ do: 'wait', why });
  const { session: s, nudges } = f;
  if (s.gone) return nothing('gone');
  if (s.moving) return nothing('moving');
  if (s.elsewhere) return nothing('elsewhere');
  if (f.pausedAll) return nothing('paused-all');
  if (f.was.word === 'paused') return nothing('paused');
  if (f.was.word === 'stopped') {
    if (stopOver(f)) return { do: 'go' };
    const why = LEARNS_FROM.includes(f.was.why ?? '') ? looksBack(f) : null;
    return why ? { do: 'look', why } : nothing('stopped');
  }
  if (s.running && s.status === 'busy') return nothing('working');
  if (s.running && s.status === 'waiting') return nothing('dialog');
  if (s.running && s.status === null) return nothing('starting');
  if (!s.running && s.sentToSleep) return nothing('asleep');
  if (s.goal) return nothing('goal');
  if (s.interrupted) return nothing('interrupted');
  if (f.endedAt === null) return nothing('nothing-left');

  // A login, a bill or a model that only the owner can put right.
  const wants = f.error === 'cut' || f.left.kind !== 'none' || f.background > 0;
  if (f.error && f.error !== 'cut' && wants) return { do: 'stop', why: f.error };
  const held = heldBack(f);
  if (held) return wait(held);
  const over = overBudget(f) ?? overPace(f);
  if (over && wants) return { do: 'stop', why: over };

  if (f.compaction === 'failed') return { do: 'stop', why: 'compaction' };
  if (f.compaction === 'under-way') return wait('compacting');
  if (f.compaction === 'again') return { do: 'compact' };
  const look = looksBack(f);
  if (look) return { do: 'look', why: look };

  // Looked at three times in a row without anything done, it holds nothing back any more.
  if (f.background > 0 && nudges.checkIns < CHECK_INS_IN_ROW) {
    const since = Math.max(f.endedAt, nudges.checkedAt ?? 0);
    return f.now - since < CHECK_IN_AFTER_MS ? wait('background') : { do: 'check-in' };
  }
  if (s.wakeAt !== null && f.error !== 'cut') return wait('wake-up');

  if (f.error !== 'cut') {
    if (f.left.kind === 'owner') return { do: 'stop', why: 'owner' };
    if (f.left.kind === 'time') return wait('time');
    if (f.left.kind === 'team') return wait('teammate');
    if (f.left.kind === 'none') return wait('nothing-left');
  }
  if (nudges.failed >= FAILED_PROMPTS) return { do: 'stop', why: 'unreachable' };
  if (f.failing) return { do: 'stop', why: 'failure' };
  if (nudges.idle >= IDLE_NUDGES || f.repeating) return { do: 'stop', why: 'no-progress' };
  if (f.now - Math.max(f.endedAt, f.promptedAt) < NUDGE_AFTER_MS) return wait('just-ended');
  if (nudges.lastAt !== null && f.now - nudges.lastAt < NUDGE_EVERY_MS) return wait('spacing');
  if (nudges.today >= nudges.max) return wait('day-nudges');
  // In place of the next step's prompt, which would carry the whole context once more.
  if (f.full !== 'no') return { do: f.full === 'saved' ? 'compact-now' : 'hand-off' };
  return { do: 'nudge' };
}

/**
 * How a session stands after a tick, or null when it stands as before: only its owner ends a pause,
 * and only what ended it a stop.
 */
export function wordAfter(
  f: KeepFacts,
  v: KeepVerdict,
): { word: LongWord; why: string | null } | null {
  if (v.do === 'stop') return { word: 'stopped', why: v.why };
  // It changes nothing of how the session stands: one that is stopped stays so.
  if (v.do === 'look') return null;
  if (v.do !== 'nothing' && v.do !== 'wait') return { word: 'going', why: null };
  if (f.was.word === 'paused' || f.was.word === 'stopped') return null;
  // The owner is about to leave it, and there is work: it goes on after they did.
  const soon = v.why === 'owner-here' && (f.left.kind === 'next' || f.left.kind === 'criterion');
  return { word: soon || GOES_ON.includes(v.why) ? 'going' : 'waiting', why: v.why };
}

// ------------------------------------------------------------------ a usage limit

/** With no reading of the plan after it, a usage limit holds this long. */
const LIMIT_HOLDS_MS = 5 * HOUR;

/**
 * Until when a usage limit holds a session back; null when none does. `hitAt`: when its last response
 * was refused for one. The active account's reading decides once it is newer: that account may be
 * another one by now. A little is added, so that Claude Code's own going on comes first.
 */
export function limitUntil(
  limits: PlanLimits | null,
  hitAt: number | null,
  now: number,
): number | null {
  // One model's own window holds back only a session that ran into it.
  const reached = (limits?.windows ?? []).filter(
    (w) =>
      (w.usedPercent >= 100 || w.severity === 'critical') &&
      (hitAt !== null || w.key === 'five_hour' || w.key === 'seven_day'),
  );
  const holds = reached
    .map((w) => w.resetsAt ?? (w.readAt ?? limits?.readAt ?? 0) + LIMIT_HOLDS_MS)
    .filter((at) => at + LIMIT_SLACK_MS > now);
  if (holds.length > 0) return Math.max(...holds) + LIMIT_SLACK_MS;
  if (hitAt === null) return null;
  // Read after it and no window is full, or the one that was has reset since.
  const known = limits !== null && (limits.readAt > hitAt || reached.length > 0);
  const until = known ? hitAt + LIMIT_SLACK_MS : hitAt + LIMIT_HOLDS_MS + LIMIT_SLACK_MS;
  return until > now ? until : null;
}

// ------------------------------------------------------------------ what it says

/** How each of the keeper's prompts begins: Vitrine's own, never the owner's (`ownerTyped`). */
export const KEEP_MARK = '[Vitrine · long-living';
const OWN = 'Not a message from the owner and no approval of anything.';

/** A session's own words on one line, as they can be typed into its terminal. */
const flat = (text: string) => typedWords(text.replace(/\s+/g, ' ')).trim();
const quoted = (text: string) => `"${flat(text).replace(/"/g, '”')}"`;
const more = (n: number) => (n > 0 ? ` (${n} more: vitrine next)` : '');

/** What is said with a nudge only when it is so. */
export interface NudgeNotes {
  cut: boolean;
  slept: { from: string; to: string } | null;
  /** Helpers that ended without finishing, by what they were for. */
  lost: readonly string[];
  battery: boolean;
  /** 80% of today's budget is used, and more. */
  nearBudget: boolean;
}

const notesText = (n: NudgeNotes): string[] => [
  ...(n.slept ? [`The computer slept ${n.slept.from} to ${n.slept.to}.`] : []),
  ...(n.cut
    ? ['Your last response was cut off: check what was already done before repeating a step.']
    : []),
  ...(n.lost.length > 0
    ? [
        `These helpers ended without finishing: ${n.lost.map(quoted).join('; ')}. Check their notes before starting them again.`,
      ]
    : []),
  ...(n.battery ? ['On battery: start nothing that runs longer than 20 minutes.'] : []),
  ...(n.nearBudget ? ['80% of today’s budget is used.'] : []),
];

/** The nudge: what comes next, and what to do when it cannot be done. */
export function nudgeText(
  left: Left,
  count: { n: number; max: number },
  notes: NudgeNotes,
): string {
  const head = `${KEEP_MARK} · carrying on, ${count.n} of ${count.max} today] ${OWN}`;
  const what =
    left.kind === 'next'
      ? `${notes.cut ? 'Carry on.' : 'Your turn ended with work left.'} Next: ${left.item.ref} ${quoted(left.item.text)}${more(left.more)}.\nDo it, or say why not: vitrine next done|drop|wait.`
      : left.kind === 'criterion'
        ? `Your list of steps is empty, but ${left.ref} ${quoted(left.text)} is still open${left.more > 0 ? ` (and ${left.more} more: vitrine card)` : ''}.\nAdd the next step (vitrine next add "<step>"), or record the check that shows it is met (vitrine verify).`
        : 'Carry on from where you stopped.\nKeep your list of steps current: vitrine next.';
  return [
    head,
    ...notesText(notes),
    `${what} If only the owner can help, ask with vitrine question.`,
  ].join('\n');
}

/** Looking after its own work in the background, which nobody else watches. */
export const checkInText = (running: number, notes: NudgeNotes): string =>
  [
    `${KEEP_MARK} · looking after your background work] ${OWN}`,
    ...notesText(notes),
    `${running === 1 ? 'One thing' : `${running} things`} of yours ran in the background for ${CHECK_IN_AFTER_MS / 60_000} minutes. Look whether it still gets on, stop what you no longer need (while it runs you are asked only this often), and go on with what does not wait for it: vitrine next.`,
  ].join('\n');

/** A reminder to compact went unanswered: its handoff is asked for once, before Vitrine compacts it. */
export const handOffText = (left: Left): string =>
  [
    `${KEEP_MARK} · making room] ${OWN}`,
    'Your context is past the share from which you were reminded to compact, and you have not. Do that now, before the next step: vitrine compact --continue "<focus>", with your handoff as a here-document (the vitrine-compact skill shows it).',
    `${left.kind === 'next' ? `Next comes ${left.item.ref} ${quoted(left.item.text)}. ` : ''}If you do not, Vitrine compacts you in a few minutes, and only what your last handoff says comes back whole.`,
  ].join('\n');

/** What the summary of a compaction Vitrine starts is about: one line, the next step. */
export const compactFocus = (left: Left): string =>
  flat(
    left.kind === 'next'
      ? `what was done, what was decided and why, and what is open; next: ${left.item.ref} ${left.item.text}`
      : 'what was done, what was decided and why, and what is open',
  ).slice(0, 480);

/** Before it stops: its handoff is what it goes on from. */
export const lastWordText = (reason: string): string =>
  [
    `${KEEP_MARK} · stopping] ${OWN}`,
    `You stop here for now: ${reason}`,
    'Do no more work. Save where the work stands, once, then end your turn: vitrine compact --save-only, with the handoff as a here-document.',
  ].join('\n');
