// One label per concept, for every page outside the board. A screen that names one of these
// takes the word from here, so the same thing is never called two names.
import type { HumanActionCategory } from '@shared/types';
import type { SummarySource } from './overview';
import type { BoardGroup, BoardLayout } from './search';

/** The page of every session's card, and the root of the breadcrumbs. */
export const BOARD = 'Board';
export const PROJECTS = 'Projects';

/** The board's layouts: its sections top to bottom, a column per status, a table. */
export const LAYOUT_LABEL: Record<BoardLayout, string> = {
  board: BOARD,
  columns: 'Columns',
  list: 'List',
};
/** Whether a card is a ticket (every session of it) or one session. */
export const GROUP_BY = 'Group by';
export const GROUP_LABEL: Record<BoardGroup, string> = {
  tickets: 'Tickets',
  sessions: 'Sessions',
};

/** What a session showed: screenshots, videos, diagrams, files, links and notes. */
export const EVIDENCE = 'Evidence';
/** The evidence a session put in no section. */
export const UNSECTIONED = 'Other evidence';
/** An item's own words: its title and its caption (never "placard"). */
export const CAPTION = 'Title and caption';
export const EDIT_CAPTION = 'Edit the title and caption';

/** The one summary on top of a session's page, and where it came from when the session wrote none. */
export const SUMMARY = 'Summary';
export const SUMMARY_FROM: Record<SummarySource, string | null> = {
  session: null,
  recap: 'from Claude Code’s recap',
  report: 'from the latest report',
  prompt: 'from the first prompt',
};

/**
 * What waits on the owner: a waiting session (the board's section, its status, the sidebar)
 * and, on a session's page, its request and its open questions.
 */
export const NEEDS_YOU = 'Needs you';
export const QUESTIONS = 'Questions for you';
/** What the owner decided in Claude Code and what the session recorded they did. */
export const YOUR_DECISIONS = 'Your decisions';
/** The decisions the session itself recorded making. */
export const SESSION_DECISIONS = 'Session decisions';
export const FIRST_PROMPT = 'First prompt';
export const LATEST_REPORT = 'Latest report';
export const ACTIVITY = 'Activity';
export const TICKETS = GROUP_LABEL.tickets;
export const PULL_REQUESTS = 'Pull requests';

/** Something the owner did, as the session recorded it. */
export const HUMAN_ACTION: Record<HumanActionCategory, string> = {
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  checked: 'Checked it yourself',
  manual: 'Did it by hand',
  supplied: 'Supplied it',
  instructed: 'Changed the plan',
  other: 'Did',
};
/** Whether the session asked for it. */
export const ASKED = 'asked by the session';
export const UNASKED = 'on your own';

/** A session that only names a ticket in its transcript. */
export const MENTIONS = 'Also mentioned in';

/**
 * The Claude Code sessions Vitrine runs in its own terminals (hosted sessions): their page, its
 * list, a terminal's states and actions, and the dialogs that start or import one.
 */
export const TERMINALS = 'Terminals';
export const TERMINAL = {
  page: TERMINALS,
  one: 'Terminal',
  newSession: 'New session',
  importHerdr: 'Import from herdr',
  list: 'Sessions in terminals',
  count: (n: number) => (n === 1 ? '1 session' : `${n} sessions`),
  noneTitle: 'No session runs in Vitrine yet',
  noneBody:
    'Start Claude Code in a folder, resume one of the board’s sessions, or bring the sessions over from herdr.',
  pickOne: 'Choose a session on the left, or start a new one.',
  // states
  working: 'Working',
  idle: 'Idle',
  starting: 'Starting',
  sleeping: 'Sleeping',
  exited: 'Exited',
  stopped: 'Stopped',
  crashed: (code: number | null) => (code === null ? 'Ended by a signal' : `Crashed, code ${code}`),
  viewers: (n: number) => (n === 1 ? '1 viewer' : `${n} viewers`),
  // actions
  wake: 'Wake',
  resume: 'Resume',
  stop: 'Stop',
  rename: 'Rename',
  remove: 'Remove',
  retry: 'Try again',
  fullWindow: 'Full window',
  leaveFullWindow: 'Leave full window',
  openSessionPage: 'Open the session page',
  openInTerminals: 'Open in Terminals',
  showHere: 'Show the terminal here',
  hideHere: 'Hide the terminal',
  back: 'Sessions',
  reorder: 'Drag to reorder',
  // what a state means
  connecting: 'Connecting to the terminal',
  reconnecting: 'Reconnecting',
  sleepingNote: 'Sleeping: this is its last screen. Waking resumes the Claude session.',
  exitedNote: (how: string) =>
    `${how}: this is its last screen. Resuming starts Claude again here.`,
  removedTitle: 'This session was removed',
  removedBody: 'Its terminal and record are gone; Claude’s own transcript stays.',
  daemonTitle: 'The session daemon is not running',
  daemonBody:
    'Nothing runs and records cannot change until it is back. It runs as a service once ./install.sh has run; start it by hand with',
  daemonCommand: 'vitrine session daemon',
  daemonAfter: 'This page connects by itself once it answers.',
  failedTitle: 'The terminal could not be opened',
  offTitle: 'Terminals are off on this server',
  leaveKey: 'leaves the terminal',
  shownAt: (cols: number, rows: number) => `Shown at ${cols}×${rows}`,
  fitHere: 'Fit to this window',
  // remove
  removeTitle: (name: string) => `Remove “${name}”?`,
  removeBody:
    'Ends it when it runs and forgets its record and screen. Claude’s own transcript stays, so claude --resume still finds it.',
  removeRunning: 'It is running now: removing it ends Claude in it.',
  cancel: 'Cancel',
  // the new session dialog
  newDescription:
    'Starts Claude Code in a terminal Vitrine keeps running, here and in the browser.',
  folder: 'Folder',
  folderPlaceholder: '~/Work/shop',
  folderHint: 'An absolute path, or one under ~.',
  folderSuggestions: 'Known folders',
  resumeLabel: 'Resume a session',
  resumePlaceholder: 'A Claude session id, or choose one below',
  resumeSuggestions: 'Ended sessions',
  title: 'Title',
  titlePlaceholder: 'The folder’s name',
  firstPrompt: 'First prompt',
  firstPromptPlaceholder: 'What Claude starts on (optional)',
  trust: 'Trust this folder',
  trustHint:
    'Answers Claude Code’s “Do you trust the files in this folder?” with Yes if it asks, and nothing else.',
  start: 'Start session',
  starting2: 'Starting',
  // herdr
  herdrDescription:
    'Each Claude pane in herdr becomes a sleeping session here. herdr itself is only read, never changed.',
  herdrLoading: 'Asking herdr for its panes',
  herdrNone: 'herdr has no Claude pane to bring over.',
  herdrUnavailable: 'herdr could not be asked',
  herdrLive: 'Still running in herdr: close the pane there before waking it here.',
  herdrImport: (n: number) => (n === 1 ? 'Import 1 session' : `Import ${n} sessions`),
  herdrImported: (n: number) =>
    n === 1 ? 'Imported 1 sleeping session' : `Imported ${n} sleeping sessions`,
  herdrReason: {
    'hosted already': 'In Vitrine already',
    'no Claude session': 'No Claude session in this pane',
    'no folder': 'Its folder is not known',
  },
  // the session page
  hostedHere: 'Runs in a Vitrine terminal',
  resumeInVitrine: 'Resume in Vitrine',
  resumeInVitrineNote:
    'This session has ended. Resuming it starts claude --resume in its folder, in a terminal Vitrine keeps.',
  liveElsewhere:
    'This session runs somewhere else (herdr or another terminal). Close it there to open it in Vitrine; two processes on one session would corrupt it.',
  otherHost: (host: string) =>
    `This session ran on ${host}; Vitrine can resume only this machine’s.`,
  // notifications
  notifications: 'Notifications',
  browserNotifications: 'Browser notifications',
  browserNotificationsHint:
    'In this browser only: when a session in Vitrine’s terminals needs you, or finishes a turn, while this page is in the background.',
  browserBlocked:
    'The browser blocks notifications for this page: allow them in its site settings.',
  browserUnsupported: 'This browser cannot show notifications.',
  systemNotifications: 'System notifications',
  systemNotificationsHint:
    'From the session daemon, on the machine Vitrine runs on: the same moments, whether a page is open or not.',
  needsYouNotice: (title: string) => `${title} needs you`,
  finishedNotice: (title: string) => `${title} finished its turn`,
} as const;
