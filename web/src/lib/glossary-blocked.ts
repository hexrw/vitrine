// The words of what blocks a session and what was refused (docs/blocked.md): the band on a session's
// page, its section there, the page across sessions. Who refused is said in @shared/blocked-words,
// as the command says it. Loaded with those pages; the rows take their words from there too.
import { BLOCKED, REFUSED_LIST } from '@shared/blocked-words';
import type { BlockerNeeds } from '@shared/types';

export const BLOCKED_PAGE = BLOCKED;

export const BLOCKER = {
  /** The card's heading: "Blocked: merging pull request 99". */
  title: (what: string) => `${BLOCKED}: ${what}`,
  why: 'Why',
  step: 'What lifts it',
  since: (ago: string) => `since ${ago}`,
  often: (n: number) => (n === 1 ? null : `refused ${n} times`),
  byVitrine: 'Vitrine saw it',
  bySession: 'The session says so',
  needs: {
    owner: 'You lift it',
    setting: 'A setting lifts it',
    login: 'A login lifts it',
    other: 'Waits for something else',
  } satisfies Record<BlockerNeeds, string>,
  answerLabel: 'Say what the session should do',
  placeholder: 'Say what the session should do',
  send: 'Send',
  /** The refused call under the title, which may be the session's own words. */
  refused: 'Refused',
  part: 'This is not all it would do, so nothing is ready to send: answer in your own words.',
  /** Send the words that stand above them as they are (blocker-words.ts says which). */
  ready: {
    allow: 'Allow it',
    again: 'Try again',
    login: 'I signed in',
    done: 'I did it myself',
  },
  sends: (label: string) => `“${label}” sends`,
  sent: 'Told the session',
  failed: 'The session was not told',
  copy: 'Copy the command',
  command: 'the command',
  setting: 'Open the setting',
  dismiss: 'Not a blocker',
  dismissed: 'Taken away',
  notDismissed: 'It stays',
  more: (n: number) => (n === 1 ? '1 more blocker' : `${n} more blockers`),
  list: 'All that was refused',
} as const;

export const REFUSED = {
  /** The section of a session's page. */
  section: BLOCKED,
  none: 'Nothing was refused.',
  noneOf: 'Nothing like this was refused.',
  about:
    'What sessions tried and were refused: by Claude Code’s safety check, a permission rule, you, or Vitrine.',
  times: (n: number) => `${n} times`,
  through: 'Went through',
  stands: 'Still refused',
  all: 'All',
  by: 'Who refused',
  session: 'Session',
  everySession: 'Every session',
  across: 'Across sessions',
  older: 'Older',
  failed: 'What was refused could not be read',
  details: 'Each time',
  /** Of the count on the page's entry in More. */
  now: 'Blocked now',
  palette: REFUSED_LIST,
  paletteWords:
    'blocker blockers refused denied permission safety check classifier auto mode never run why stuck',
} as const;
