// The Sessions page's home pane, shown while no session is open (features/terminal/home-pane.tsx):
// its sentence, what needs the owner and the pictures and videos made since the owner last looked.
import { NEEDS_YOU, SESSIONS_PAGE } from './glossary';

/** "9 new pictures", "1 new video", "9 new pictures and videos". */
function media(images: number, videos: number): string {
  const n = images + videos;
  if (videos === 0) return `${n} new ${n === 1 ? 'picture' : 'pictures'}`;
  if (images === 0) return `${n} new ${n === 1 ? 'video' : 'videos'}`;
  return `${n} new pictures and videos`;
}

export const HOME = {
  title: SESSIONS_PAGE,
  needsYou: NEEDS_YOU,
  /** What each line waits for, before its own words (the question, the command, the note). */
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
  /** The action, named for a screen reader: "Answer: Keep the old endpoint?". */
  actionOn: (action: string, what: string) => `${action}: ${what}`,
  nothingWaits: 'Nothing waits on you.',
  /** A list's sessions past the first few. */
  showAll: (n: number) => `Show all (${n})`,
  showFewer: 'Show fewer',
  /** Beside it: what works now, and what stopped or came due without asking anything. */
  workingNow: 'Working now',
  stoppedOrDue: 'Stopped or due',
  /** The sentence's parts, each left out when its count is zero. */
  needs: (n: number) => `${n} ${n === 1 ? 'needs' : 'need'} you.`,
  working: (n: number) => `${n} working.`,
  /** `at`: when the owner last looked; null when this browser never marked it (the last day). */
  fresh: (images: number, videos: number, at: string | null) =>
    at
      ? `${media(images, videos)} since you last looked, at ${at}.`
      : `${media(images, videos)} in the last day.`,
  /** Every count zero. */
  quiet: 'Nothing needs you, nothing is working and nothing is new since you last looked.',
  openTodo: 'Open To do',
  /** How many and from how many sessions, beside a heading. */
  countFrom: (n: number, sessions: number) =>
    sessions === 0 ? `${n}` : `${n} from ${sessions} ${sessions === 1 ? 'session' : 'sessions'}`,
  /** The wall's heading, its one line when empty and the way to everything else. */
  newSince: 'New since you last looked',
  wallEmpty: 'Nothing new since you last looked.',
  everything: 'Everything they produced',
  /** Moves the since-mark to now: the wall empties. */
  markAllSeen: 'Mark all seen',
  markedSeen: 'Marked all seen',
  showMore: (n: number) => `Show ${n} more`,
  /** Claude Code's own dialog: what happens while nobody answers it. */
  dialogWaits: 'If nobody answers: the session keeps waiting.',
  /** An open question's default, under its answer box. */
  defaultAction: (what: string) => `If nobody answers: ${what}`,
  /** A tile, named for a screen reader: what it shows and whose it is. */
  tile: (title: string, session: string) => `${title}, from ${session}`,
  untitled: { image: 'Screenshot', video: 'Video' },
  loading: 'Loading what needs you and what is new',
} as const;
