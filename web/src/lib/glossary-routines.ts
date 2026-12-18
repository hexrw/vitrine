// The words of routines (docs/scheduling.md, "Routines"): the Routines page, its rows and menus,
// the New routine dialog and a routine's history. One word per thing: a routine is the saved task,
// a run one start of it. Loaded with the Routines page and the palette; the words the first load
// needs are in glossary-routine-mark.ts.
import type { RoutineAction, RoutineMissed, RoutineNotify } from '@shared/types';
import { ROUTINE_OUTCOMES, ROUTINES_PAGE } from './glossary-routine-mark';

export { ROUTINES_PAGE } from './glossary-routine-mark';

export const NEW_ROUTINE = 'New routine';

/** What the palette finds them by. */
export const ROUTINE_PALETTE_WORDS = {
  page: 'routines scheduled recurring repeat cron automation script tasks runs',
  newRoutine: 'routine new schedule recurring repeat cron script automate every day weekday',
} as const;

/** What a row's menu, its buttons and the palette call each action. */
export type RoutineMenuAction =
  | 'run'
  | 'pause'
  | 'resume'
  | 'accept'
  | 'decline'
  | 'history'
  | 'edit'
  | 'delete';

export const ROUTINE_ACTIONS: Record<RoutineMenuAction, string> = {
  run: 'Run now',
  pause: 'Pause',
  resume: 'Resume',
  accept: 'Accept',
  decline: 'Decline',
  history: 'History',
  edit: 'Edit…',
  delete: 'Delete…',
};

export const ROUTINES = {
  page: ROUTINES_PAGE,
  pageWords: ROUTINE_PALETTE_WORDS.page,
  newRoutine: NEW_ROUTINE,
  newRoutineWords: ROUTINE_PALETTE_WORDS.newRoutine,
  description:
    'Saved tasks Vitrine runs at their times or on Run now: a Claude Code session started with a prompt, or a command.',
  empty: {
    title: 'No routines yet',
    body:
      'A routine is a saved task that runs on a schedule: a session started with a prompt, or a script. ' +
      'Make one here with New routine, or from your own terminal:',
    /** The two examples of `vitrine routine --help`. */
    examples: [
      'vitrine routine add "Daily review" --at "every weekday 9" --cwd ~/Work/shop --prompt-file review.md',
      'vitrine routine add "Nightly backup" --at "every day 2:00" --cwd ~/Work/shop --command "./scripts/backup.sh"',
    ],
  },
  today: (runs: number, runsMax: number, spend: string, spendMax: string) =>
    `Today: ${runs} of ${runsMax} runs, ${spend} of ${spendMax} spent`,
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
  },
  next: {
    at: (inWords: string, when: string) => `Next run ${inWords}, ${when}`,
    demand: 'Runs only on Run now',
    proposed: 'Runs once you accept it',
    paused: 'No runs while paused',
    none: 'No more runs',
  },
  last: {
    never: 'Not run yet',
    run: (outcome: string, ago: string) => `Last run: ${outcome}, ${ago}`,
  },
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
  },
  failed: {
    save: 'Could not save the routine',
    action: (action: string) => `${action} did not work`,
    load: 'Could not load the routines',
  },
  list: 'Routines, the ones that need you first',
} as const;

/** The New routine and Edit dialog. */
export const ROUTINE_DIALOG = {
  newTitle: NEW_ROUTINE,
  editTitle: (name: string) => `Edit ${name}`,
  description: 'It runs by itself at its times, within the limits below and those in Settings.',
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
  sessionMode: 'Session',
  sessionModes: { fresh: 'A fresh session each run', continued: 'One continued session' },
  missed: 'When a time is missed',
  missedChoices: {
    'late-once': 'Run late once',
    skip: 'Skip',
    ask: 'Ask me',
  } satisfies Record<RoutineMissed, string>,
  notify: 'Notify me',
  notifyChoices: {
    always: 'Always',
    failure: 'Only on failure',
    never: 'Never',
  } satisfies Record<RoutineNotify, string>,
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
} as const;

/** A routine's history: its runs. */
export const ROUTINE_HISTORY = {
  title: (name: string) => `${name}: runs`,
  description: 'Newest first: when each ran, how it ended and why, and what it cost.',
  empty: 'No runs yet. Run now starts one.',
  session: 'Open the session',
  exitCode: (code: number) => `exit code ${code}`,
  output: 'Output, last lines',
  spend: (usd: string) => `${usd} spent`,
  worked: (minutes: number) => `${minutes} min of work`,
  loading: 'Loading the runs…',
} as const;

/** Delete's confirmation. */
export const ROUTINE_DELETE = {
  title: (name: string) => `Delete ${name}?`,
  body: 'It stops running and leaves the list. Its past runs’ sessions stay where they are.',
  confirm: 'Delete',
  cancel: 'Cancel',
} as const;
