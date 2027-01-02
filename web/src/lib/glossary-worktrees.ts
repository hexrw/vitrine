// The words of a project's git worktrees (docs/worktrees.md): the Worktrees group on the project's
// page and on Storage, the dialog that removes one, and the setup command. The four verdicts and the
// losses are shared with `vitrine worktrees` (src/shared/worktree-words.ts).
import { LOSS_WORD, WORKTREE_WORD } from '@shared/worktree-words';

const n = (value: number, one: string, many = `${one}s`) =>
  `${value.toLocaleString('en-US')} ${value === 1 ? one : many}`;

export const WORKTREES = {
  heading: 'Worktrees',
  /** The palette's name for it: Storage lists those of every project. */
  palette: 'Git worktrees',
  about: 'Copies of a repository’s files that sessions work in, each on a branch of its own.',
  reading: 'Reading the worktrees',
  none: 'No worktree beside the project’s own checkout.',
  noneAnywhere: 'No project has a worktree beside its own checkout.',
  failed: 'The worktrees could not be read',
  verdict: WORKTREE_WORD,
  more: (count: number) => `${n(count, 'more worktree')} not listed.`,
  freeable: (count: number, size: string | null) =>
    size ? `${n(count, 'can go', 'can go')}: ${size}` : n(count, 'can go', 'can go'),
  counting: 'Counting…',
  notCounted: 'Not counted in time',
  usedNever: 'No session known',

  // The dialog.
  branch: 'Branch',
  noBranch: 'None: it is on a commit',
  folder: 'Folder',
  against: (base: string) => `Against ${base}`,
  commits: (ahead: number | null, behind: number | null) =>
    [
      ahead === null ? null : `${n(ahead, 'commit')} of its own`,
      behind === null ? null : `${behind.toLocaleString('en-US')} behind`,
    ]
      .filter(Boolean)
      .join(', ') || 'Not known',
  pull: (number: number) => `Merged with pull request #${number}`,
  sessions: 'Sessions',
  sessionsMore: (count: number) => `and ${count.toLocaleString('en-US')} more`,
  sessionState: { running: 'runs', resting: 'asleep', ended: 'ended', archived: 'archived' },
  stashes: (count: number) =>
    `${n(count, 'stash', 'stashes')} made on its branch: the repository keeps ${count === 1 ? 'it' : 'them'}.`,
  size: 'Size',
  built: (size: string, names: readonly string[]) => `${size} of it in ${names.join(', ')}`,

  giveUp: 'Tick what you give up',
  loss: LOSS_WORD,
  /** What becomes of each when the worktree goes. */
  lossNote: {
    commits: (branch: string | null) =>
      branch
        ? `They stay on the branch ${branch}, which is kept.`
        : 'They are on no branch: git forgets them after some weeks.',
    files: () => 'Deleted with the worktree. Nothing brings them back.',
    ignored: () => 'Deleted with the worktree. Nothing brings them back.',
  },
  andMore: (count: number) => `and ${count.toLocaleString('en-US')} more`,
  deleteBranch: 'Delete the branch too',
  deleteBranchNote: 'It is merged. Without its branch the removal cannot be undone.',
  branchKept: 'Its branch is kept, and Undo makes it again for an hour.',
  remove: 'Remove worktree',
  removing: 'Removing…',
  close: 'Close',
  cancel: 'Cancel',
  removed: (name: string, size: string | null) =>
    size ? `${name} is removed: ${size} freed` : `${name} is removed`,
  removeFailed: 'The worktree was not removed',
  undo: 'Undo',
  undone: (name: string) => `${name} is there again`,
  undoneNote: 'As of its last commit. Packages and ignored files do not come back.',
  undoFailed: 'The worktree was not made again',
  removedLately: (ago: string) => `Removed ${ago}`,

  // The setup command.
  setup: 'Setup command',
  setupAbout:
    'What a new worktree of this project needs first, such as installing packages. New session shows it for you to copy; Vitrine does not run it.',
  setupPlaceholder: 'npm ci',
  setupSave: 'Save',
  setupSaved: 'The setup command is saved',
  setupCleared: 'The setup command is cleared',
  setupFailed: 'The setup command was not saved',
  /** In New session, under a new worktree. */
  setupHint: 'Once it is made, run this in it:',
  setupCopy: 'Copy the setup command',

  // Who else is changing the same files.
  overlaps: 'Also being changed in another session',
  overlapFiles: (files: readonly string[], count: number) =>
    count > files.length
      ? `${files.join(', ')} and ${(count - files.length).toLocaleString('en-US')} more`
      : files.join(', '),
} as const;
