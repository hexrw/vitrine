// The words of routines (docs/scheduling.md, "Routines"): the Routines page, its lines, details and
// menus, the New routine dialog and a routine's runs. One word per thing: a routine is the saved task,
// a run one start of it. Loaded with the Routines page and the palette; the words the first load
// needs are in glossary-routine-mark.ts.
import type { RoutineAction, RoutineMissed, RoutineNotify } from '@shared/types';
import { ROUTINE_OUTCOMES, ROUTINES_PAGE } from './glossary-routine-mark';

export { ROUTINES_PAGE } from './glossary-routine-mark';

export const NEW_ROUTINE = 'New routine';

/** What the palette finds them by. */
export const ROUTINE_PALETTE_WORDS = {
  page: 'routines scheduled recurring repeat cron automation script tasks runs',
  newRoutine:
    'routine new schedule recurring repeat cron script automate every day weekday check condition only if until end',
} as const;

/** What a row's menu, its buttons and the palette call each action. */
export type RoutineMenuAction =
  | 'run'
  | 'skip'
  | 'unskip'
  | 'pause'
  | 'resume'
  | 'accept'
  | 'decline'
  | 'history'
  | 'edit'
  | 'duplicate'
  | 'delete';

export const ROUTINE_ACTIONS: Record<RoutineMenuAction, string> = {
  run: 'Run now',
  skip: 'Skip the next one',
  unskip: 'Put it back',
  pause: 'Pause',
  resume: 'Resume',
  accept: 'Accept',
  decline: 'Decline',
  history: 'History',
  edit: 'Edit…',
  duplicate: 'Duplicate…',
  delete: 'Delete',
};

export const ROUTINES = {
  page: ROUTINES_PAGE,
  pageWords: ROUTINE_PALETTE_WORDS.page,
  newRoutine: NEW_ROUTINE,
  newRoutineWords: ROUTINE_PALETTE_WORDS.newRoutine,
  description:
    'Saved tasks Vitrine runs at their times or on Run now: a Claude Code session started with a prompt, or a command.',
  empty: 'No routines yet. Start from one of these, or make your own.',
  starters: 'Routines to start from',
  /** In the bar, beside the page's name: "1 of 30 today", then "$2.10 of $25". */
  todayRuns: (runs: number, runsMax: number) => `${runs} of ${runsMax} today`,
  todaySpend: (spend: string, spendMax: string) => `${spend} of ${spendMax}`,
  todayAbout: 'Runs and spend of today, against the most Settings, Scheduling allows',
  groups: {
    proposed: 'Proposed',
    failures: 'Paused by failures',
    on: 'On',
    paused: 'Paused',
    finished: 'Finished',
  },
  filter: 'Filter',
  filterField: 'Filter the routines',
  filterPlaceholder: 'Name, prompt or folder',
  noMatch: 'No routine matches.',
  clearFilter: 'Clear the filter',
  /** The detail, for a screen reader. */
  detail: (name: string) => `Routine ${name}`,
  /** Shown when the scheduler's switch is off; the switch's own name comes from the settings. */
  off: (switchName: string) =>
    `Routines do not run at their times now: “${switchName}” is off in Settings, Scheduling. Run now still works.`,
  openSettings: 'Open Settings',
  kinds: {
    start: 'Starts a session',
    run: 'Runs a command',
  } satisfies Record<RoutineAction, string>,
  states: {
    proposed: 'Proposed by a session',
    proposedHelper: 'Proposed by the helper',
    active: 'Active',
    paused: 'Paused',
    pausedFailures: (failures: number) => `Paused itself after ${failures} failed runs`,
    /** What was the matter is on its last run. */
    pausedBlocked: 'Paused itself: it cannot run',
    finished: 'Finished',
  },
  next: {
    at: (inWords: string, when: string) => `Next run ${inWords}, ${when}`,
    demand: 'Runs only on Run now',
    proposed: 'Runs once you accept it',
    paused: 'No runs while paused',
    finished: (when: string) => `No more runs since ${when}`,
    none: 'No more runs',
    /** Its time has come; the plan's share is kept for the person. */
    held: (until: string | null, why: string) =>
      `Held ${until ? `until ${until}` : 'until the plan has room'}: ${why}`,
    /** After the next run's words, while a skipped time is ahead. */
    skipped: (next: string, when: string) => `${next}. ${when} skipped`,
  },
  /** Why the plan's limits hold a run back. */
  heldWhy: {
    left: (percent: number) => `${percent}% of the 5-hour window is left, kept for you`,
    spent: 'the 5-hour window is used up',
    weekSpent: 'the weekly limit is used up',
    weekAhead: (points: number) => `the week is ${points} points ahead of an even pace`,
  },
  /** On its line, while a skipped time is ahead. */
  skippedLine: (when: string) => `Skipped ${when}`,
  /** Why there is nothing to skip. */
  noSkip: {
    paused: 'It is paused: no run comes.',
    finished: 'It is finished: no run comes.',
    demand: 'It runs only on Run now.',
    none: 'It has no next run.',
  },
  undo: 'Undo',
  /** The time of its next run on its line, where there is none by a rule. */
  nextShort: { demand: 'on demand', held: 'held for your plan' },
  last: {
    never: 'Not run yet',
    run: (outcome: string, ago: string) => `Last run: ${outcome}, ${ago}`,
    /** On its line, where the mark shows how it ended. */
    line: (outcome: string, ago: string) => `${outcome}, ${ago}`,
    working: (ago: string) => `Running, started ${ago}`,
    waits: 'Its run waits for you',
  },
  /** An outcome or a time, then what the run found. */
  found: (before: string, result: string) => `${before}: ${result}`,
  outcomes: ROUTINE_OUTCOMES,
  triggers: { schedule: 'At its time', now: 'Run now', retry: 'Retry' },
  late: 'late',
  toast: {
    made: (name: string) => `${name} made`,
    saved: (name: string) => `${name} saved`,
    started: (name: string) => `${name} started`,
    paused: (name: string) => `${name} paused`,
    resumed: (name: string) => `${name} resumed`,
    accepted: (name: string) => `${name} accepted`,
    declined: (name: string) => `${name} declined`,
    deleted: (name: string) => `${name} deleted`,
    restored: (name: string) => `${name} is back`,
    skipped: (name: string) => `${name}: the next run is skipped`,
    unskipped: (name: string) => `${name}: the skipped run is back`,
    /** Accept pressed where its check is not in view: the detail opens instead. */
    readCheck: (name: string) => `${name} runs a check first. Read it, then accept.`,
  },
  failed: {
    save: 'Could not save the routine',
    action: (action: string) => `${action} did not work`,
    load: 'Could not load the routines',
  },
  list: 'Routines, the ones that need you first',
  loading: 'Loading the routines…',
} as const;

/** The New routine and Edit dialog. */
export const ROUTINE_DIALOG = {
  newTitle: NEW_ROUTINE,
  editTitle: (name: string) => `Edit ${name}`,
  description: 'It runs by itself at its times, within the limits below and those in Settings.',
  /** New routine's first field: a starter fills the rest. */
  starter: 'Start from',
  starterPlaceholder: 'An empty form',
  /** The name a duplicate is offered under. */
  copyOf: (name: string) => `${name} copy`,
  /** While New routine is filled in from a session. */
  readingSession: 'Reading the session…',
  noSession: 'The session could not be read, so nothing is filled in.',
  kind: 'What it does',
  name: 'Name',
  namePlaceholder: 'Daily review',
  prompt: 'Prompt',
  promptPlaceholder: 'Review yesterday’s merged pull requests and list what needs a follow-up.',
  command: 'Command',
  commandPlaceholder: './scripts/backup.sh',
  folder: 'Folder',
  folderPlaceholder: '/Users/me/Work/shop',
  project: 'Project',
  projectPlaceholder: 'Pick a project’s folder',
  /** The Project field's words while the projects load. */
  projectsLoading: 'Loading the projects…',
  when: 'When',
  whenPlaceholder: 'every weekday 9:00, tomorrow 14:00, or empty for on demand',
  understood: 'Understood:',
  /** The When box's words on their way to the small model, and what came back. */
  reading: 'Reading…',
  readAs: (phrase: string) => `(read as “${phrase}”)`,
  notUnderstood: 'Not understood. Try for example “every weekday 9:00” or “tomorrow 14:00”.',
  demand: 'On demand',
  once: (when: string) => `Once, ${when}`,
  repeat: (rule: string, clock: string, first: string) => `${rule} at ${clock}, first ${first}`,
  /** Before the first times of a repeat. */
  nextTimes: 'Next times:',
  /** A command that decides whether the session starts at all. */
  check: 'Start only if this command says so',
  checkPlaceholder: 'gh pr list --search "review:required" | grep .',
  checkAbout:
    'Empty: the session starts each time. The command runs first, in the folder, with your rights and nobody there, and costs nothing.',
  /** Once there is one: what its exit means. */
  checkExits: (nothing: string) =>
    `Exit 0 starts the session, which is given what the command printed. ${nothing} means nothing to do. Anything else, or no end in time, is a failed run.`,
  checkNothingAll: 'Exit 1 to 99',
  checkNothingOne: (exit: string) => `Exit ${exit}`,
  checkSeconds: 'Time limit, seconds',
  checkNothing: 'Exit for nothing to do',
  checkNothingPlaceholder: '1 to 99',
  tryCheck: 'Try it now',
  trying: 'Running…',
  tryAbout: 'Runs the command only: no session starts.',
  /** What came of trying it: "Exit 1 after 1.2 s: nothing to do, so no session would start." */
  tried: {
    exit: (exit: number | null, time: string) =>
      exit === null ? `No exit after ${time}` : `Exit ${exit} after ${time}`,
    start: 'the session would start',
    nothing: 'nothing to do, so no session would start',
    failed: (why: string) => why,
    failedBare: 'the run would fail',
  },
  triedOutput: 'What it printed',
  noOutput: 'It printed nothing.',
  copiesTried: 'what the check printed',
  tryFailed: 'The check could not be tried',
  until: 'Last day',
  untilPlaceholder: '15 jan, or empty',
  untilRead: (when: string) => `Ends ${when}`,
  maxRuns: 'At most, runs',
  maxRunsPlaceholder: 'no end',
  endAbout: 'After its last day or its last run it is finished, and you are told once.',
  sessionMode: 'Session',
  sessionModes: { fresh: 'A fresh session each run', continued: 'One continued session' },
  memory: 'Keep a memory between runs',
  memoryAbout:
    'Each run starts with what the earlier ones learned and where the last one left off, and adds to it as it ends. You see it on the routine’s page and can undo the last change.',
  keepRuns: 'Keep the last runs’ sessions',
  keepAbout:
    'Older ones are archived, never removed. One you took over, pinned or left a question in stays.',
  missed: 'When a time is missed',
  missedChoices: {
    'late-once': 'Run late once',
    skip: 'Skip',
    ask: 'Ask me',
  } satisfies Record<RoutineMissed, string>,
  notify: 'Notify me',
  notifyChoices: {
    always: 'Always',
    news: 'When there is something to say',
    failure: 'Only on failure',
    never: 'Never',
  } satisfies Record<RoutineNotify, string>,
  /** Under the choice, for `news`: how a run says it, by its kind. */
  newsAbout: {
    start: 'Its last message says whether there is something. A failure or a limit is always told.',
    run: 'When it printed something. A failure or a limit is always told.',
  } satisfies Record<RoutineAction, string>,
  permissions: 'Permissions',
  model: 'Model',
  /** The choice that sets nothing of its own, with what new sessions start with now. */
  asSessions: (now: string) => `As new sessions (${now})`,
  /** Under a mode that asks before it acts. */
  asks: 'A run that asks waits for you on To do.',
  /** For one continued session: the mode is the session's from its start. */
  modeOnce: 'It applies when the session is first started.',
  limits: 'Limits',
  limitsNote: (cap: string) => `Empty uses the setting; never above it (${cap}).`,
  maxWorkMinutes: 'Longest run, minutes',
  maxSpendUsd: 'Spend per run, $',
  maxRunsPerDay: 'Runs a day',
  timeoutMinutes: 'Time limit, minutes',
  save: 'Save',
  create: 'Make routine',
  cancel: 'Cancel',
} as const;

/** What the form's checks say before anything is sent. */
export const ROUTINE_PROBLEMS = {
  name: 'Give the routine a name.',
  nameLong: (max: number) => `A name has at most ${max} characters.`,
  prompt: 'A routine that starts a session needs its prompt.',
  command: 'A routine that runs a command needs its command line.',
  folder: 'Type the folder it runs in: an absolute path, or one starting with ~/.',
  passed: 'That time has passed.',
  reading: 'Wait until the schedule is read back, then save.',
  notUnderstood: ROUTINE_DIALOG.notUnderstood,
  limit: 'Limits are positive numbers.',
  keepRuns: 'Give a whole number, 1 or more.',
  maxRuns: 'Give a whole number of runs, 1 or more, or nothing for no end.',
  until: (why: string) => `Last day: ${why}.`,
} as const;

/** A routine's detail: what it runs, by which rules, its times and its runs. */
export const ROUTINE_DETAIL = {
  prompt: 'Prompt',
  copiesPrompt: 'the prompt',
  command: 'Command',
  copiesCommand: 'the command',
  /** Over the command that decides whether the session starts. */
  check: 'Its check: runs first, with your rights',
  copiesCheck: 'the check',
  /** Under a proposal's check. */
  checkFiles:
    'A file this check names can still change after you accept: each run takes it as it is then.',
  times: 'Next times',
  timesOnce: {
    paused: 'once resumed',
    proposed: 'once accepted',
  },
  skipped: 'skipped',
  facts: 'How it runs',
  when: 'When',
  folder: 'Folder',
  session: 'Session',
  /** How many of its runs' sessions stay out of the archive. */
  keeps: 'Keeps',
  keepsLast: (n: number) => (n === 1 ? 'The last run’s session' : `The last ${n} runs’ sessions`),
  model: 'Model',
  /** Nothing of its own set: as Settings, Sessions starts them. */
  asSessions: 'As new sessions',
  missed: 'A missed time',
  notify: 'Notify me',
  limits: 'Limits',
  memory: 'Memory',
  memoryOn: 'Kept between its runs',
  /** "60 min, $5, 24 runs a day". */
  startLimits: (minutes: number, spend: string, runs: number) =>
    `${minutes} min, ${spend}, ${runs} runs a day`,
  runLimits: (minutes: number) => `${minutes} min`,
  checkFact: 'Check',
  /** "At most 30 s; exit 1 to 99 is nothing to do". */
  checkRules: (seconds: number, nothing: string) =>
    `At most ${seconds} s; ${nothing} is nothing to do`,
  ends: 'Ends',
  endsAfter: (when: string) => `after ${when}`,
  endsRuns: (ran: number, most: number) =>
    `after ${most} ${most === 1 ? 'run' : 'runs'} (${ran} so far)`,
} as const;

/** A routine's history: its runs, in its detail. */
export const ROUTINE_HISTORY = {
  heading: 'Runs',
  /** Read before the heading, so it names whose runs they are. */
  of: (name: string) => `${name}: `,
  /** "Last 30 days: 22 runs, 2 failed, $9.40". */
  month: 'Last 30 days',
  lastRuns: (n: number) => `Last ${n} runs`,
  runs: (n: number) => `${n} ${n === 1 ? 'run' : 'runs'}`,
  failed: (n: number) => `${n} failed`,
  empty: 'No runs yet. Run now starts one.',
  session: 'Open the session',
  archived: 'archived',
  bringBack: 'Bring back',
  broughtBack: 'The session is back in the list',
  exitCode: (code: number) => `exit code ${code}`,
  output: 'Output, last lines',
  /** Over a session run's last reply. */
  said: 'What it said',
  copiesSaid: 'what it said',
  copiesOutput: 'the output',
  /** Folded, over what the check printed: "Check: exit 0, 1.2 s". */
  check: (exit: number | null, time: string) =>
    exit === null ? `Check: no exit, ${time}` : `Check: exit ${exit}, ${time}`,
  copiesCheck: 'what the check printed',
  checkQuiet: 'It printed nothing.',
  loading: 'Loading the runs…',
} as const;
