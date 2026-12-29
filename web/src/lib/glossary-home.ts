// The Sessions page's home pane, shown while no session is open (features/terminal/home-pane.tsx):
// what needs the owner, what works, and the pictures and videos made since the owner last looked.
import { NEEDS_YOU, SESSIONS_PAGE } from './glossary';

export const HOME = {
  title: SESSIONS_PAGE,
  needsYou: NEEDS_YOU,
  /** What a line waits for, before its own words where those do not say it. */
  waits: {
    permission: 'Permission',
    question: 'Question',
    other: 'Waits for you',
    stopped: 'Stopped with an error',
    wakeUp: 'Wake-up',
  },
  /** How a session stopped with an error, after those words. */
  exit: (code: number | null) => (code === null ? 'by a signal' : `code ${code}`),
  /**
   * A line's one action. What unfolds under the line says what for (its answer box, an action
   * item's text and buttons) and Hide folds it; Open always goes to the session.
   */
  answer: 'Answer',
  details: 'Details',
  hide: 'Hide',
  open: 'Open',
  /** To work that waits for a check: its checks, on its session's page. */
  checks: 'Checks',
  /** The action, named for a screen reader: "Answer: Keep the old endpoint?". */
  actionOn: (action: string, what: string) => `${action}: ${what}`,
  nothingWaits: 'Nothing waits on you.',
  /** A list's lines, or the tiles, past the first few. */
  showAll: (n: number) => `Show all ${n}`,
  showFewer: 'Show fewer',
  /** Under it: what works now, and what stopped or came due without asking anything. */
  workingNow: 'Working now',
  stoppedOrDue: 'Stopped or due',
  openTodo: 'Open To do',
  /** The wall's heading, its one line when empty and the way to everything else. */
  newSince: 'New since you last looked',
  /** The same before the owner ever looked: the last day's. */
  newDay: 'New in the last day',
  /** When the owner last looked, beside it. */
  since: (at: string) => `since ${at}`,
  wallEmpty: 'Nothing new since you last looked.',
  everything: 'Everything they produced',
  /** Moves the since-mark to now: the wall empties. */
  markAllSeen: 'Mark all seen',
  markedSeen: 'Marked all seen',
  /** Claude Code's own dialog: what happens while nobody answers it. */
  dialogWaits: 'If nobody answers: the session keeps waiting.',
  /** An open question's default, under its answer box. */
  defaultAction: (what: string) => `If nobody answers: ${what}`,
  /** A tile, named for a screen reader: what it shows and whose it is. */
  tile: (title: string, session: string) => `${title}, from ${session}`,
  untitled: { image: 'Screenshot', video: 'Video' },
  loading: 'Loading what needs you and what is new',
} as const;
