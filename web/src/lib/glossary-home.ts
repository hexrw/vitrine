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
  /** The wall's heading, its count and the way to everything else. */
  newSince: 'New since you last looked',
  wallCount: (n: number, sessions: number) =>
    `${n} from ${sessions} ${sessions === 1 ? 'session' : 'sessions'}`,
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
  openFailed: 'Could not open it',
} as const;
