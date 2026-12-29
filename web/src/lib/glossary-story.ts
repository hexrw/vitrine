// The words of a session's Overview (docs/web.md, "A session's three views"): the answer block at
// its top, the story of what the session did in time order, and the index beside it. Loaded with
// the session's page only.

/** The answer block: the summary, one line with the verdict, the pull request and the cost. */
export const ANSWER = {
  /** Over the summary: what the session is for, its newest goal. */
  goal: 'Goal',
  /** The cost at list price and the working time: "$6.84, 1 h 12 min". */
  cost: (price: string | null, time: string) => (price ? `${price}, ${time}` : time),
  costTitle: 'Cost at list price and working time',
  /** A criterion's state, as its mark's word. */
  criterion: { met: 'Met', failed: 'Not met', open: 'Open' },
  /** Under the first criteria: how many more there are. */
  moreCriteria: (n: number) => (n === 1 ? 'One more criterion' : `${n} more criteria`),
  /** Beside Evidence, when the tiles do not show it all. */
  showAll: (n: number) => `Show all ${n}`,
  /** The files its branch or commits changed, the most changed first. */
  files: 'Files changed',
  moreFiles: (n: number) => (n === 1 ? 'One more file' : `${n} more files`),
  changes: 'Open the changes',
  /** What waits on the owner, each list answered or acted on in place (To do's rows). */
  openQuestions: 'Open questions',
  openActions: 'Open action items',
};

/** The story: what the session did in time order, each step in one line that starts with these. */
export const STORY = {
  title: 'Story',
  empty:
    'Nothing to tell yet: the story fills as the session is asked, records, checks and publishes.',
  asked: 'You asked',
  goal: 'Set the goal',
  criteria: (n: number) => (n === 1 ? 'Added a criterion' : `Added ${n} criteria`),
  decisions: (n: number) => (n === 1 ? 'Decided' : `Made ${n} decisions`),
  /** A decision recorded with --finding: a fact checked, not a choice. */
  findings: (n: number) => (n === 1 ? 'Found' : `Recorded ${n} findings`),
  /** One recorded with --out-of-scope: seen on the way and not done. */
  leftOut: (n: number) => (n === 1 ? 'Left out' : `Left ${n} things out`),
  /** A step holding more than one of the three: each counted by its own name. */
  mixed: {
    decisions: (n: number) => (n === 1 ? '1 decision' : `${n} decisions`),
    findings: (n: number) => (n === 1 ? '1 finding' : `${n} findings`),
    leftOut: (n: number) => (n === 1 ? '1 thing left out' : `${n} things left out`),
  },
  /** What the owner did or decided, as the session recorded it, by its category. */
  owner: {
    approved: 'You approved',
    rejected: 'You turned down',
    cancelled: 'You cancelled',
    checked: 'You checked',
    /** A check of theirs that only the session's record tells of. */
    recorded: 'Recorded that you checked',
    manual: 'You did',
    supplied: 'You supplied',
    instructed: 'You decided',
    other: 'You',
  },
  /** One check, by its result. */
  check: {
    passed: 'Checked',
    failed: 'A check did not pass',
    partial: 'Checked in part',
    blocked: 'Could not check',
  },
  checks: (n: number, failed: number) =>
    failed > 0 ? `Ran ${n} checks, ${failed} did not pass` : `Ran ${n} checks`,
  question: { open: 'Asks you', closed: 'Asked you' },
  answered: 'You answered',
  /** On an open question's step: moves focus to its answer box in the answer block. */
  answerAbove: 'Answer above',
  action: { open: 'Asks you to do', closed: 'Asked you to do' },
  untracked: (n: number) =>
    n === 1 ? 'Changed outside version control' : `Made ${n} changes outside version control`,
  /** What it published: a video, a screenshot, anything else. */
  items: (n: number, kind: 'video' | 'image' | null) =>
    kind === 'video'
      ? n === 1
        ? 'Recorded a video'
        : `Recorded ${n} videos`
      : kind === 'image'
        ? n === 1
          ? 'Took a screenshot'
          : `Took ${n} screenshots`
        : n === 1
          ? 'Published'
          : `Published ${n} items`,
  commits: (n: number) => (n === 1 ? 'Committed' : `Made ${n} commits`),
  pr: 'Opened the pull request',
  section: 'Filled the section',
  /** Under a step of several, beyond the lines shown. */
  more: (n: number) => `and ${n} more`,
};

/** The index beside the story: every other block of the page, picked to show in its place. */
export const INDEX = {
  label: 'On this page',
  steps: (n: number) => (n === 1 ? '1 step' : `${n} steps`),
  /** The rest of the work rows: the first prompt, the report, the plan, the records by kind. */
  work: 'Work',
};

/** A video whose format this browser does not play (components/cannot-play.tsx). */
export const CANNOT_PLAY = {
  words: 'This video cannot be played here.',
  download: 'Download the video',
};
