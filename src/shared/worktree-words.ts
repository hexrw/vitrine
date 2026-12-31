// The words for a project's worktrees (docs/worktrees.md), one place for the page and the command.
import type { WorktreeLoss, WorktreeOverlap, WorktreeVerdict } from './types.ts';

export const WORKTREE_WORD: Record<WorktreeVerdict, string> = {
  safe: 'Safe to remove',
  work: 'Has work',
  'in-use': 'In use',
  unknown: 'Unknown',
};

/** What each loss is called where it is ticked. */
export const LOSS_WORD: Record<WorktreeLoss, string> = {
  commits: 'Commits not merged',
  files: 'Changed files',
  ignored: 'Ignored files that are only here',
};

const named = (session: WorktreeOverlap['session']) =>
  session.title?.replace(/\s+/g, ' ').trim() || session.id.slice(0, 8);

/** "also being changed in the session “Fix the cart”: src/a.ts and 2 more", for one of them. */
export const overlapWords = ({ session, files, count }: WorktreeOverlap): string =>
  `also being changed in the session “${named(session)}”: ${files[0] ?? ''}${
    count > 1 ? ` and ${count - 1} more` : ''
  }`;

/** The one line on a card or a row: the session that shares the most files, and how many others. */
export function overlapsLine(
  overlaps: readonly WorktreeOverlap[] | null | undefined,
): string | null {
  const [first, ...rest] = overlaps ?? [];
  if (!first) return null;
  const others = rest.length > 0 ? `; and in ${rest.length} more` : '';
  return `${overlapWords(first)}${others}`;
}

/** On a session's row, which has room for one short line: which session, no file. */
export function overlapRow(overlaps: readonly WorktreeOverlap[] | null | undefined): string | null {
  const [first, ...rest] = overlaps ?? [];
  if (!first) return null;
  return `Same files as “${named(first.session)}”${rest.length > 0 ? ` and ${rest.length} more` : ''}`;
}

/** The same as a sentence of its own. */
export function overlapSentence(
  overlaps: readonly WorktreeOverlap[] | null | undefined,
): string | null {
  const line = overlapsLine(overlaps);
  return line && line.charAt(0).toUpperCase() + line.slice(1);
}
