// Routines to start from, on the empty Routines page and in New routine (docs/scheduling.md,
// "Routines"): plain data that fills the form. Nothing is saved or run until Make routine is
// pressed, and the folder is left to pick. None changes anything by its prompt: each lists, and
// proposes at most.

export interface RoutineStarter {
  id: string;
  name: string;
  /** What it brings, in one line. */
  brings: string;
  prompt: string;
  /** In the When box's own words. */
  when: string;
  /** Its first time is the 1st of a month, which the words cannot say. */
  onTheFirst?: true;
}

export const ROUTINE_STARTERS: readonly RoutineStarter[] = [
  {
    id: 'morning-brief',
    name: 'Morning brief',
    brings: 'What merged since the last one, what waits for review, which checks fail',
    prompt: [
      'Write a short brief on this repository for the start of the day. The last run: {last_run}.',
      '1. What was merged since then, one line each.',
      '2. Which pull requests wait for review, and for how long.',
      '3. Which checks fail on the main branch and on open pull requests, with the likely cause.',
      'Change nothing.',
    ].join('\n'),
    when: 'every weekday 8:30',
  },
  {
    id: 'open-pull-requests',
    name: 'Open pull requests',
    brings: 'Which wait on you and which went stale, one line each',
    prompt: [
      'Go through the open pull requests of this repository.',
      'List those that wait on me (a review asked of me, changes asked of mine, ready to merge) and those with no activity for a week, one line each with the link and what it needs next.',
      'Change nothing and comment nowhere.',
    ].join('\n'),
    when: 'every weekday 16:00',
  },
  {
    id: 'dependency-check',
    name: 'Dependency check',
    brings: 'Outdated and vulnerable packages, with what each upgrade would take',
    prompt: [
      'Check the dependencies of this repository.',
      'List the ones with a known vulnerability first, then those behind by a major version, each with the version now, the newest one and what the upgrade would take.',
      'Propose the order to do them in. Change nothing.',
    ].join('\n'),
    when: 'every mon 9:00',
  },
  {
    id: 'merged-branches',
    name: 'Merged branches',
    brings: 'Worktrees and branches already merged, with the commands to remove them',
    prompt: [
      'Find the git worktrees and local branches of this repository whose work is already merged into the main branch, squash merges included.',
      'List each with when it was last touched and the exact command that removes it. Name those with uncommitted changes apart.',
      'Remove nothing.',
    ].join('\n'),
    when: 'every fri 15:00',
  },
  {
    id: 'docs-against-the-code',
    name: 'Docs against the code',
    brings: 'Where the documentation no longer says what the code does',
    prompt: [
      'Compare the documentation of this repository (the README, the docs folder, the comments at the head of files) with what the code does now.',
      'List each statement that is no longer true, with the file and line, what the code does instead and the words you would put there.',
      'Change nothing.',
    ].join('\n'),
    when: 'every month 9:00',
    onTheFirst: true,
  },
];
