// The words of a long-living session's memory on its page (docs/long-living.md), loaded with it. What
// the menus, New session and the card's mark say is LONG in glossary-terminal.ts.
import type { LongCharterPart } from '@shared/types';

export { LONG_WORDS, longLine, MAY_WORDS } from '@shared/long-words';

export const LONG_MEMORY = {
  title: 'Memory',
  about:
    'What this long-living session keeps beside its conversation. It comes back after every compaction.',
  off: 'A normal session now: all of this is kept, and none of it comes back to the session.',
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
  },
  by: { owner: 'by you', session: 'by the session' },

  noState: 'No handoff yet. It writes one when it compacts.',
  written: (when: string) => `Written ${when}`,
  earlier: 'Earlier handoffs',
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
  showClosed: (count: number) => `Show the last ${count} closed`,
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
