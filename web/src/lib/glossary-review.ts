// The words of the owner's comments on a session's changes (docs/reviews.md). Loads with the
// Changes of a session's page alone.
import type { ReviewComment, ReviewSince } from '@shared/types';

const comments = (n: number): string => (n === 1 ? '1 comment' : `${n} comments`);

const LINES_SINCE: Record<ReviewSince, string> = {
  changed: 'These lines changed since',
  beside: 'Something next to these lines changed since',
  same: 'Not changed since',
  gone: 'The file is gone',
  unknown: 'Git cannot say whether these lines changed',
};

const REMOVED_SINCE: Record<ReviewSince, string> = {
  changed: 'These lines are back',
  beside: 'Something next to where they were changed since',
  same: 'Not put back',
  gone: 'The file is gone',
  unknown: 'Git cannot say whether these lines are back',
};

const FILE_SINCE: Record<ReviewSince, string> = {
  changed: 'The file changed since',
  beside: 'The file changed since',
  same: 'The file did not change since',
  gone: 'The file is gone',
  unknown: 'Git cannot say whether the file changed',
};

export const REVIEW = {
  /** The button over an opened file's diff. */
  comment: 'Comment',
  commentOn: (path: string) => `Comment on ${path}`,
  /** The composer, for a screen reader. */
  composer: 'Your comment',
  words: 'What should change here?',
  lines: 'Lines',
  wholeFile: 'The whole file',
  /** Beside the field: the numbers are those of the version before the change. */
  oldSide: 'before the change',
  moreLines: (n: number) => (n === 1 ? '1 more line' : `${n} more lines`),
  linesBad: 'Write one line as 12 or several as 12-18, or nothing for the whole file.',
  dragHint: 'Drag over the numbers, or Shift and a click, for several lines.',
  tapHint: 'Tap another line to take in all between.',
  add: 'Add comment',
  save: 'Save',
  cancel: 'Cancel',
  edit: 'Edit',
  remove: 'Delete',
  removed: 'Comment deleted',
  notSaved: 'The comment was not saved',
  notRemoved: 'The comment was not deleted',
  /** Of a file, of the draft, of the last review. */
  count: comments,
  /** The row's line, and the index's. */
  notSent: (n: number) => `${comments(n)} not sent`,
  show: (n: number) => `Show ${comments(n)}`,
  hide: (n: number) => `Hide ${comments(n)}`,
  send: 'Send to the session',
  sending: 'Sending…',
  sent: (n: number) => `${comments(n)} sent`,
  sendFailed: 'The comments were not sent',
  /** Before the reason of the last try. */
  lastTry: 'The last try failed:',
  openChat: 'Open the chat',
  bar: 'Comments not sent yet',
  last: 'Your last review',
  lastSent: (when: string) => `sent ${when}`,
  earlier: (n: number) => (n === 1 ? '1 earlier one' : `${n} earlier ones`),
  view: 'Which changes',
  all: 'All changes',
  since: 'Since your last review',
  nothingSince: 'Nothing changed since your last review.',
  leftOut: (n: number) =>
    n === 1
      ? 'One large new file is left out of this comparison.'
      : `${n} large new files are left out of this comparison.`,
  goTo: 'Show in the changes',
} as const;

/** "Line 12", "Lines 12 to 18", "Old lines 12 to 18" (before the change), "The whole file". */
export function whereWords({
  from,
  to,
  side,
}: Pick<ReviewComment, 'from' | 'to' | 'side'>): string {
  if (from === null || to === null) return REVIEW.wholeFile;
  const one = from === to;
  const range = one ? String(from) : `${from} to ${to}`;
  const noun = one ? 'line' : 'lines';
  return side === 'old' ? `Old ${noun} ${range}` : `${one ? 'Line' : 'Lines'} ${range}`;
}

/** What became of a comment's lines. */
export const sinceWords = ({ since, side, from }: ReviewComment): string =>
  (from === null ? FILE_SINCE : side === 'old' ? REMOVED_SINCE : LINES_SINCE)[since];

/** The same of a review's comments together: "2 changed, 1 not". */
export function togetherWords(all: readonly ReviewComment[]): string {
  const n = all.length;
  const changed = all.filter((c) => c.since === 'changed' || c.since === 'gone').length;
  if (n === 0) return '';
  if (changed === n) return n === 1 ? 'its lines changed since' : 'all their lines changed since';
  if (changed === 0) return 'no lines they were on changed since';
  return `${changed} of ${n} on lines that changed since`;
}
