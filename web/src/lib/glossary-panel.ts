// The glossary's part for the needs-you panel (features/panel/): one waiting session at a time, and
// the ways to it. The cards' own words are in glossary-chat.ts. One label per concept, taken from
// here.

export const PANEL = {
  /** The page, in the palette and the window's title. */
  title: 'Needs you panel',
  /** The way to it from To do. */
  from: 'Answer one by one',
  /** The header: how many sessions wait, and which of them is shown. */
  waiting: ({ at, of }: { at: number; of: number }) =>
    of === 0 ? 'Nothing waits' : of === 1 ? '1 waiting' : `${at} of ${of} waiting`,
  /** The same in the panel's bar, beside the session it shows: "2 of 5", the rest for a reader. */
  turn: ({ at, of }: { at: number; of: number }) => `${at} of ${of}`,
  turnWaits: 'waiting',
  openVitrine: 'Open Vitrine',
  back: 'Back',
  /** How long the one shown has waited, when something says since when. */
  since: (words: string | null) => (words ? `waiting ${words}` : 'waiting'),
  /** Puts the one shown at the end of the queue; nothing is sent. */
  skip: 'Skip',
  skipOnly: 'Nothing else waits',
  /** Goes to the session's chat. */
  open: 'Open',
  /** Under what a session asks before Claude has started, such as whether to trust its folder. */
  inTerminal: 'Open the session and answer in its terminal.',
  empty: 'Nothing waits on you.',
  working: (n: number) =>
    n === 0 ? 'No session is working.' : `${n} ${n === 1 ? 'session is' : 'sessions are'} working.`,
  reading: 'Reading what waits on you',
  failed: 'Could not read what waits on you',
  retry: 'Try again',
  /** What became of the one shown before: said for a few seconds in the foot. */
  said: {
    line: (how: string, what: string) => (what ? `${how}: ${what}` : how),
    here: 'Answered',
    elsewhere: 'Answered elsewhere',
    auto: 'Accepted by itself',
    late: 'Its time to answer here ran out, open the session',
  },
} as const;
