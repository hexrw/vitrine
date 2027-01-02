// The words of a long-living session's memory on its page (docs/long-living.md), loaded with it. What
// the menus, New session and the card's mark say is LONG in glossary-terminal.ts.
import { DIRECTION_WORDS } from '@shared/long-score';
import type { LongCharterPart } from '@shared/types';

export { LONG_WORDS, longLine, MAY_WORDS } from '@shared/long-words';

export const LONG_MEMORY = {
  title: 'Memory',
  about:
    'What this long-living session keeps beside its conversation. It comes back after every compaction.',
  off: 'Short-living now: all of this is kept, and none of it comes back to the session.',
  tabs: { charter: 'Charter', playbook: 'Playbook', state: 'State' },
  export: 'Export as Markdown',
  failed: 'Could not change its memory',
  notRead: 'Its memory could not be read',
  reading: 'Reading its memory',
  save: 'Save',
  cancel: 'Cancel',
  edit: 'Edit',

  parts: {
    purpose: 'What it is for',
    words: 'Your words, exact',
    bounds: 'Its bounds',
    idle: 'When nothing is left',
  } satisfies Record<LongCharterPart, string>,
  placeholders: {
    purpose: 'The job it keeps doing, in a sentence or two',
    words: 'A sentence it has to hold to, exactly as you mean it',
    bounds: 'What it stays within, and what it never does by itself',
    idle: 'What to do when its work is done',
  } satisfies Record<LongCharterPart, string>,
  empty: 'Not written yet',
  addWords: 'Add your words',
  takeOut: 'Take out',
  charterNote: 'Only you change this. The session may propose, and you keep or drop.',
  proposed: 'It proposes',
  keep: 'Keep',
  drop: 'Drop',
  said: (when: string) => `You said it ${when}`,
  room: (chars: number, max: number) =>
    `${chars.toLocaleString('en-GB')} of ${max.toLocaleString('en-GB')} characters`,

  playbookNote:
    'Notes the session wrote about its own work. They allow it nothing: your words and the project’s rules win.',
  noLessons: 'No lessons yet',
  looked: (when: string) => `It last looked back on its work ${when}.`,
  addLesson: 'Add a lesson',
  rule: 'The rule',
  happened: 'What happened',
  when: 'When it applies',
  always: 'Always',
  seen: (count: number) => `Seen ${count} ${count === 1 ? 'time' : 'times'}`,
  lastSeen: (when: string) => `last seen ${when}`,
  hard: 'hard rule',
  pinned: 'pinned',
  faded: 'faded: its moment stopped coming',
  noRoom: 'not loaded: no room',
  waits: 'waits for your Keep',
  yours: 'yours',
  suggested: 'suggested for every session',
  shared: 'shared with the project',
  droppedWhy: (why: string | null) => (why ? `dropped: ${why}` : 'dropped'),
  mergedInto: (ref: string | null) => `merged into ${ref ?? 'another'}`,
  showDropped: (count: number) => `Show ${count} dropped`,
  hideDropped: 'Hide the dropped',
  menu: {
    edit: 'Edit',
    pin: 'Pin',
    unpin: 'Unpin',
    keep: 'Keep',
    drop: 'Drop',
    suggest: 'Suggest for every session',
    share: 'Share with the project',
    unshare: 'Stop sharing',
    notNow: 'Do not share',
    versions: 'Versions',
  },
  versionsOf: (ref: string) => `Versions of ${ref}`,
  changes: {
    added: 'Added',
    edited: 'Edited',
    again: 'Seen again',
    pinned: 'Pinned',
    unpinned: 'Unpinned',
    dropped: 'Dropped',
    kept: 'Kept',
    merged: 'Merged',
    suggested: 'Suggested for every session',
    'share-proposed': 'Proposed for the project',
    'share-declined': 'Not shared',
    shared: 'Shared with the project',
    unshared: 'No longer shared',
    confirmed: 'Confirmed elsewhere',
    contradicted: 'Does not hold elsewhere',
    undone: 'Taken back',
  },
  by: { owner: 'by you', session: 'by the session', vitrine: 'by Vitrine' },

  noState: 'No handoff yet. It writes one when it compacts.',
  written: (when: string) => `Written ${when}`,
  earlier: 'Earlier handoffs',
} as const;

/** Lessons shared within a project: a lesson's own line, and those of the project's other sessions. */
export const LONG_SHARED = {
  proposed: 'Share with the project’s other long-living sessions?',
  share: 'Share',
  notNow: 'Do not share',
  title: 'From the project’s other sessions',
  about:
    'Lessons you shared from another long-living session. They come with this one’s start, as notes: it counts one that shows itself here too, or says that it does not hold.',
  removed: 'a removed session',
  from: (title: string) => `from “${title}”`,
  shownBy: (proof: string) => `shown by ${proof}`,
  confirmed: (title: string) => `Showed itself in “${title}” too`,
  contradicted: (title: string, why: string) => `Does not hold in “${title}”: ${why}`,
  confirmedTimes: (n: number) => `confirmed ${n} ${n === 1 ? 'time' : 'times'}`,
  contradictedTimes: (n: number) => `did not hold ${n} ${n === 1 ? 'time' : 'times'}`,
  openSession: 'Open the session',
  openRoutine: 'Open the routine',
  notHere: 'does not hold here, so it no longer comes',
  notTold: 'not told: it knows this itself, or there was no room',
} as const;

/** The newest change a session made by itself, taken back. */
export const LONG_UNDO = {
  last: 'Last change',
  undo: 'Undo',
  about: 'Taken back, a lesson is not written again and the handoff before it counts',
  state: 'It saved where the work stands',
  what: (change: string) =>
    change === 'again' ? 'seen again' : change === 'dropped' ? 'dropped' : 'learned',
} as const;

/** What the runs of a routine share, on the routine's page. */
export const ROUTINE_MEMORY = {
  title: 'Memory',
  about: 'What its runs learned and where the last one left off. The next run starts with it.',
  none: 'Nothing yet: the first run writes it as it ends.',
  playbookNote:
    'Notes its runs wrote about how the work went. They allow nothing: its prompt and the project’s rules win.',
  noState: 'No run has saved where it stands yet.',
} as const;

/** Whether it gets better: its score under its memory (lib/long-score.ts). */
export const LONG_SCORE = {
  title: 'Getting better?',
  about:
    'Counted by Vitrine from what it recorded of the work, never graded by the session. Fewer is better in all of them.',
  number: 'Number',
  days: (count: number) => (count === 1 ? 'Today' : `Last ${count} days`),
  week: 'This week',
  before: 'Before',
  /** Under a number's name, in a narrow column. */
  directions: { ...DIRECTION_WORDS, same: 'the same' },
  more: (count: number) => `${count} more numbers`,
  fewer: 'Fewer numbers',
  per10h: 'The two weeks are per 10 hours of work, the days as they were counted.',
  thisWeek: 'This week:',
  worked: (h: string) => `${h} h worked`,
  checks: (n: number) => `${n} ${n === 1 ? 'check' : 'checks'}`,
  nudges: (n: number) => `went on by itself ${n} ${n === 1 ? 'time' : 'times'}`,
  wakes: (n: number) => `${n} ${n === 1 ? 'wake-up' : 'wake-ups'}`,
  compactions: (n: number) => `${n} ${n === 1 ? 'compaction' : 'compactions'}`,
  dayOf: (day: string, value: string, h: string) => `${day}: ${value}, in ${h} h of work`,
  /** The days under an opened name; a day with nothing to count has a dash. */
  byDay: 'Day by day',
  noWork: (day: string) => `${day}: nothing to count`,
  helped: (yes: boolean, before: number, since: number) =>
    `${yes ? 'helped' : 'has not helped yet'}: ${before} before, ${since} since`,
  notRead: 'Its score could not be read',
  reading: 'Reading its score',
} as const;

/** The daily digest in the Inbox: what can be done about the lessons it names. */
export const LONG_DIGEST = {
  lessons: 'Its lessons',
  undo: 'Undo',
  undoAbout: 'The lesson is taken back, and the session cannot write it again',
  keep: 'Keep it after all',
  suggest: 'Suggest for every session',
  suggestAbout: 'Goes to Improvements, where you accept or reject it',
  suggested: 'Suggested',
  failed: 'Could not change the lesson',
} as const;

/** What is left to do, and how the session goes on by itself: over its memory. */
export const LONG_NEXT = {
  title: 'Next',
  about:
    'The steps this session has left. While one waits for nothing, Vitrine has the session go on with it once its turn has ended and you are not there.',
  pause: 'Pause',
  goOn: 'Go on',
  pausedAll: 'All long-living sessions are paused.',
  today: (nudges: number, max: number) => `went on by itself ${nudges} of ${max} times today`,
  spent: (usd: string, of: string) => `${usd} of ${of} today`,
  empty: 'No steps yet. The session keeps this list itself, and you may add to it.',
  add: 'Add a step',
  step: 'The step',
  adding: 'Add',
  waitsFor: (ref: string) => `waits for ${ref}`,
  waitsForTeammate: 'waits for a teammate’s task',
  notBefore: (when: string) => `not before ${when}`,
  started: 'started',
  yours: 'yours',
  done: 'done',
  dropped: 'dropped',
  showClosed: (count: number) =>
    count === 1 ? 'Show the last one closed' : `Show the last ${count} closed`,
  hideClosed: 'Hide the closed',
  menu: { first: 'Do this first', later: 'Move down', edit: 'Edit', done: 'Done', drop: 'Drop' },
  stepsOf: 'Steps left',

  alone: 'What it may do alone',
  aloneAbout:
    'With nobody there. While you write to it, and for 30 minutes after, none of this is held back. Vitrine knows these by their usual commands: a script can hide one.',
  budget: 'Budget a day, USD',
  budgetAbout: (setting: string) =>
    `Counts only turns you did not start. Empty: the setting, ${setting}.`,
  deploy: 'Commands that deploy here',
  deployAbout: 'One a line, as they begin, such as make ship. Vitrine knows the usual ones.',
  unwatched: 'Go on with nobody watching',
  unwatchedAbout:
    'Its permission mode asks for nothing, so nothing stops a wrong command. It does not go on by itself until you allow that.',
  atComputer: 'Changed at the computer that runs the session.',
  unguarded:
    'Claude Code does not ask Vitrine before a command yet, so it does not go on by itself.',
  install: 'vitrine hooks install',
} as const;
