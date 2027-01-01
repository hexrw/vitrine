// The glossary's part for the Claude Code sessions Vitrine runs itself (hosted sessions): their
// page (Sessions), its list, a terminal's states and actions, and the dialogs that start or
// import one. "Terminal" names only the terminal view itself. Kept apart from glossary.ts because
// only pages loaded on demand show them (the Sessions page, the palette, a session's terminal,
// the settings), so the board's first load does not carry them. The same rule holds: one label
// per concept, taken from here.
import {
  CLAUDE_MISSING,
  CLAUDE_NOT_FOUND,
  COMMAND_NOT_FOUND,
  GET_CLAUDE,
} from '@shared/claude-missing';
import type { RewindBlock } from '@shared/rewind-now';
import type { HostedResumableHeld, HostedResumableSource, HostedState } from '@shared/types';
import {
  ARCHIVED,
  ASKING,
  askingWords,
  CACHE,
  COLUMN,
  NEW_SESSION,
  SESSIONS_ABOUT,
  SESSIONS_PAGE,
} from './glossary';
import type { NewAction } from './new-session';

/**
 * Not running here, while its Claude session runs in another process: a terminal window, tmux,
 * herdr, an editor's terminal. Followed by where, when its process shows it (where-running.ts).
 */
const ELSEWHERE = 'Running elsewhere';
/** Closing it there comes first: two processes on one session would corrupt it. */
const TWO_PROCESSES = 'two processes on one session would corrupt it.';
/** Held back as running elsewhere: where (whereFull), then what to do. */
const HELD_RUNNING = (where: string) =>
  `${where}. Close it there to resume it here: ${TWO_PROCESSES}`;

/** What Enter does in the New session dialog, said in its description. */
const ENTER_DOES: Record<NewAction | 'resume' | 'reopen' | 'clone', string> = {
  clone: 'Enter clones the repository; the session starts in it next.',
  start: 'Enter starts it.',
  'new-worktree': 'Enter makes the worktree and starts it there.',
  open: 'Enter opens the session already in this worktree.',
  another: 'Enter starts a second session in this worktree.',
  resume: 'Enter resumes the session chosen.',
  reopen: 'Enter opens the session chosen, which is open in Vitrine already.',
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Why a session found is not offered to resume, in a row of its own. */
const HELD_SHORT: Record<HostedResumableHeld, string> = {
  hosted: 'In Vitrine',
  running: ELSEWHERE,
  archived: 'Archived',
  temporary: 'Temporary folder',
  subagent: 'Subagent',
  'no-prompt': 'Nothing typed',
  print: 'claude -p',
  gone: 'Folder gone',
};

/** How many found are held back, for each reason. */
const HELD_COUNT: Record<HostedResumableHeld, (n: number) => string> = {
  hosted: (n) => `${n} open in Vitrine`,
  running: (n) => `${n} running elsewhere`,
  archived: (n) => `${n} archived`,
  temporary: (n) => plural(n, 'in a temporary folder', 'in temporary folders'),
  subagent: (n) => `${n} by subagents`,
  'no-prompt': (n) => `${n} nobody typed in`,
  print: (n) => `${n} made by claude -p or /loop`,
  gone: (n) => plural(n, 'whose folder is gone', 'whose folders are gone'),
};

/** Where a search found a session, said before the words found there. */
const FOUND_IN: Record<HostedResumableSource, string> = {
  id: 'Its id:',
  ticket: 'Its ticket:',
  title: 'One of its names:',
  place: 'Its folder or branch:',
  report: 'In its report:',
  summary: 'In its summary:',
  'pull-request': 'In a pull request:',
  prompt: 'In a prompt:',
};

const onBranch = (branch: string | null) => (branch ? `, on ${branch}` : '');

/** The session chosen is held back: why, and what to do instead. */
const HELD_WHY: Record<HostedResumableHeld, string> = {
  // Its state there not known yet; IN_VITRINE says each.
  hosted: 'It is open in Vitrine. Enter opens it.',
  running: HELD_RUNNING(ELSEWHERE),
  archived: 'Archived on the board.',
  temporary: 'It ran in a temporary folder, which Vitrine does not resume in.',
  subagent: 'A subagent ran it, in a worktree of its own.',
  'no-prompt': 'Nobody typed in it: there is nothing to resume.',
  print:
    'Made by claude -p, the Agent SDK or /loop, which Claude Code’s own list leaves out too. claude --resume with its id still resumes it.',
  gone: 'Its folder is gone, and no checkout of its repository is here to resume it in.',
};

/** The session chosen is open in Vitrine already, by its state there. */
const IN_VITRINE: Record<HostedState, string> = {
  running: 'It runs in Vitrine now. Enter opens it.',
  sleeping:
    'It is open in Vitrine and asleep: opening it shows its last screen, and waking it there resumes it. Enter opens it.',
  exited:
    'It is open in Vitrine and has ended: opening it shows its last screen, and resuming it there starts Claude again. Enter opens it.',
};

/**
 * What a session does now, by its call's tool: the chat's verbs (VERB in glossary-activity.ts) in
 * the present, before what the call names ("Runs bun test"). A tool not named here is said in a
 * word of DOING.
 */
export const DOES: Record<string, string> = {
  Bash: 'Runs',
  Edit: 'Edits',
  MultiEdit: 'Edits',
  NotebookEdit: 'Edits',
  Write: 'Writes',
  Read: 'Reads',
  LS: 'Lists',
  Grep: 'Searches for',
  Glob: 'Looks for files',
  WebSearch: 'Searches the web for',
  WebFetch: 'Fetches',
  Agent: 'Waits for a subagent:',
  Task: 'Waits for a subagent:',
  Skill: 'Uses the skill',
};

/** What a permission asks, as a question: the same tools' verbs, "Run bun test?". */
export const ASKS: Record<string, string> = {
  Bash: 'Run',
  Edit: 'Edit',
  MultiEdit: 'Edit',
  NotebookEdit: 'Edit',
  Write: 'Write',
  Read: 'Read',
  WebSearch: 'Search the web for',
  WebFetch: 'Fetch',
  Skill: 'Use the skill',
};

export const TERMINAL = {
  page: SESSIONS_PAGE,
  /** What the page holds, told apart from the board's sessions. */
  about: SESSIONS_ABOUT,
  one: 'Terminal',
  newSession: NEW_SESSION,
  importHerdr: 'Import from herdr',
  list: 'Sessions running in Vitrine',
  noneTitle: 'No session runs in Vitrine yet',
  /** herdr is named only where it is installed, as the button beside it shows only there. */
  noneBody: (herdr: boolean) =>
    `Start Claude Code in a folder of yours${herdr ? ', or bring your sessions over from herdr' : ''}. Each session keeps running here when you close the browser.`,
  /** Under it, while Vitrine knows no session at all: the command that brings older ones in. */
  older: 'Bring in your last 30 days of sessions, in a terminal on the Mac:',
  olderCommand: 'vitrine import-history',
  olderCopy: 'Copy the command',
  /** What the toast says was copied. */
  olderCopied: 'the command',
  /** Under it, a link to the guide's first page. */
  noneGuide: 'New to Vitrine? Read Start here in the guide',
  noneOpen: 'No session open',
  /** The list, empty. */
  noneList: 'No sessions yet',
  pickOne: 'Choose one on the left to work in it, or start a new one.',
  /** After either, where the page Everything shows (Advanced mode); its name follows, a link. */
  everySession: 'Every session’s work, here or not, is in',
  shown: (n: number, of: number) => `${n} of ${of}`,
  // the quick filter over the list
  quickLabel: 'Show',
  quick: { all: 'All', running: 'Running', needs: ASKING, archived: 'Archived' },
  /** The quick filter alone lets nothing through. */
  quickEmpty: {
    all: '',
    running: 'No session runs here now.',
    needs: `${askingWords(0)}.`,
    archived:
      'Nothing is archived. Done, in a session’s menu or with E, archives it: it leaves the list, the board and the counts, sleeps, and waits here until Bring back. Nothing is deleted.',
  },
  showAll: 'Show all',
  needCount: askingWords,
  /** On the heading of the sessions that ask now. */
  needsTip: 'The sessions that ask you something now, the longest wait first. W: the next one',
  /** The key W, as the palette names it. */
  nextNeeds: 'Next session that needs you',
  // the list's filters, groups and order
  filterPlaceholder: 'Filter sessions',
  filterLabel: 'Filter by title, folder, ticket or project',
  filters: 'Filters',
  filtersCount: (n: number) => (n === 0 ? 'Filters' : `Filters, ${n} on`),
  projects: 'Projects',
  states: 'States',
  cache: CACHE.word,
  cacheAlive: CACHE.aliveFilter,
  /** The filter for sessions through the Agent SDK, under "Runs in". */
  noTerminalFilter: 'Without a terminal',
  clearFilters: 'Clear filters',
  /** The filter field's own X. */
  clearFilter: 'Clear the filter',
  removeFilter: (label: string) => `Remove the filter ${label}`,
  noMatch: 'No session matches the filters.',
  hiddenOpen: 'The open session is hidden by the filters.',
  view: 'View',
  /** The list's one menu, with how many of its filters are on. */
  viewCount: (n: number) => (n === 0 ? 'View' : `View, ${n} on`),
  viewAbout: 'View: what the list shows, its groups and order',
  /** The setting `sessionsDensity`, in the same menu. */
  density: { label: 'List density', compact: 'Compact', comfortable: 'Comfortable' },
  /** Why a row under Needs you does not drag. */
  needsOrder: 'Under Needs you the longest wait comes first',
  viewOptions: 'Group and order',
  groupBy: 'Group by',
  group: { project: 'Project', state: 'State', ticket: 'Ticket', none: 'None' },
  /** A Ticket grouping's heading: a ticket's key and title (those without one: `noTicket`). */
  ticketGroup: (key: string, title: string) => `${key}: ${title}`,
  orderBy: 'Order',
  order: {
    attention: 'Asking first',
    active: 'Latest activity',
    cache: CACHE.order,
    name: 'Name',
    created: 'Created',
    manual: 'By hand',
  },
  state: {
    needs: ASKING,
    working: 'Working',
    idle: 'Idle',
    elsewhere: ELSEWHERE,
    sleeping: 'Sleeping',
  },
  dragHint: 'Rows drag to a new place in By hand order.',
  dragOff: (order: string) =>
    `Ordered by ${order.toLowerCase()}: choose By hand under View to drag`,
  collapseAll: 'Collapse every group',
  expandAll: 'Expand every group',
  groupCount: (n: number) => (n === 1 ? '1 session' : `${n} sessions`),
  unseen: 'New since you last looked',
  activeAgo: (when: string) => `Last active ${when}`,
  /** The first sentence of the last thing it said, in full, in its row's tooltip. */
  saidLast: (words: string) => `Said last: “${words}”`,
  /** A short time back (shortAgo's 3h, 2d) as words. */
  ago: (short: string) => `${short} ago`,
  justNow: 'just now',
  // states
  working: 'Working',
  /** The bar's, once it has worked for a minute: "Working, 2 min". */
  workingFor: (span: string) => `Working, ${span}`,
  idle: 'Idle',
  starting: 'Starting',
  sleeping: 'Sleeping',
  elsewhere: ELSEWHERE,
  /** A row's second line for that state: what to do about it. */
  elsewhereRow: 'Running elsewhere: close it there first',
  exited: 'Exited',
  crashed: (code: number | null) =>
    code === null
      ? 'Ended by a signal'
      : code === COMMAND_NOT_FOUND
        ? `Claude Code not found, code ${COMMAND_NOT_FOUND}`
        : `Crashed, code ${code}`,
  /** Under the bar of a session that did not start for it, as the command says it. */
  claudeMissing: CLAUDE_MISSING,
  /** Claude Code's folder trust dialog shows and waits on the owner. */
  asksTrust: 'Asks to trust this folder',
  /** A permission for a tool with no verb of its own (ASKS), before what it wants to do. */
  asksTool: (tool: string) => `Allow ${tool}:`,
  /** The login shell shows something that waits on the owner (a start-up file's question). */
  waitsInShell: 'Waiting in the shell before Claude starts',
  /** Claude Code ended at that dialog ("No, exit"). */
  untrusted: 'Folder not trusted',
  viewers: (n: number) => (n === 1 ? '1 viewer' : `${n} viewers`),
  // actions
  wake: 'Wake',
  resume: 'Resume',
  stop: 'Stop',
  rename: 'Rename',
  remove: 'Remove',
  retry: 'Try again',
  /** The open session's bar, a toolbar, to a screen reader. */
  bar: 'Session bar',
  fullWindow: 'Full window',
  leaveFullWindow: 'Leave full window',
  /** The list of sessions beside the pane, folded away for the pane's room and back. */
  listName: COLUMN.toggle,
  hideList: COLUMN.hide,
  showList: COLUMN.show,
  openSessionPage: 'Open the session page',
  openInSessions: `Open in ${SESSIONS_PAGE}`,
  showHere: 'Show the terminal here',
  hideHere: 'Hide the terminal',
  back: 'Sessions',
  reorder: 'Drag to reorder',
  // what a state means
  connecting: 'Connecting to the terminal',
  reconnecting: 'Reconnecting',
  /** A tab opened on it by a link or a command from outside: the page wakes nothing then. */
  leftAsleep: 'Opened from outside Vitrine, so it was left asleep.',
  sleepingNote: 'Sleeping: this is its last screen. Waking resumes the Claude session.',
  /** The last screen of a sleeping session, with why and since when it sleeps. */
  sleepingSince: (why: string, when: string | null) =>
    `${when ? `${why}, ${when}` : why}: this is its last screen. Waking resumes the Claude session.`,
  /** The last screen of an archived session: no Wake until it is brought back (Bring back beside). */
  archivedSince: (why: string, when: string | null) =>
    `${when ? `${why}, ${when}` : why}: this is its last screen. Bring it back to wake it here.`,
  /** The bar under it: where it runs (whereFull), then what to do. */
  elsewhereNote: (where: string) =>
    `${where}. Close it there before waking it here: ${TWO_PROCESSES}`,
  neverRanTitle: 'No screen yet',
  /** Running elsewhere and never run here: what to do comes first. */
  elsewhereTitle: 'Close it where it runs first',
  elsewhereNeverRan: (where: string) =>
    `${where}. It has not run in Vitrine yet: close it there, then wake it here; ${TWO_PROCESSES}`,
  /** Where a session that runs elsewhere runs, in pieces (web/src/lib/where-running.ts). */
  runsIn: {
    in: (name: string) => `in ${name}`,
    inside: (name: string) => `inside ${name}`,
    overSsh: 'over SSH',
    background: 'in the background, with no terminal',
    since: (time: string) => `since ${time}`,
    pid: (pid: number) => `pid ${pid}`,
  },
  /** A record brought over from herdr: said apart from where its session runs now. */
  importedFromHerdr: 'Imported from herdr',
  neverRan: (action: string) =>
    `It has not run in Vitrine yet, so there is no last screen to show. ${action} resumes its Claude conversation in this terminal.`,
  exitedNote: (how: string) =>
    `${how}: this is its last screen. Resuming starts Claude again here.`,
  removedTitle: 'This session was removed',
  removedBody: 'Its record here is gone; Claude’s own transcript stays.',
  notFoundTitle: 'Session not found',
  notFoundBody:
    'No session in Vitrine has this id: the link may be cut short or mistyped. The list shows every session.',
  daemonTitle: 'The session daemon is not running',
  daemonBody:
    'Nothing runs and records cannot change until it is back. It runs as a service once ./install.sh has run; start it by hand with',
  daemonCommand: 'vitrine session daemon',
  daemonAfter: 'This page connects by itself once it answers.',
  failedTitle: 'The terminal could not be opened',
  offTitle: 'Sessions are off on this server',
  leaveKey: 'leaves the terminal',
  /** Said over the terminal when Tab brings the focus into it, and to a screen reader on it. */
  keysHint: 'Ctrl+\\ leaves the terminal; every key here, Tab too, goes to Claude Code',
  /** Ctrl+Z pressed in the terminal: Claude Code would suspend itself for good there. */
  suspendHeld: 'Ctrl+Z not sent: no shell here could bring a suspended Claude back',
  /** A file dropped on it whose name holds a line's end or another control character. */
  dropRefused: 'Not typed: its name holds a character a terminal acts on',
  /** The first plain drag a program that takes the mouse got (Claude Code's fullscreen view). */
  dragTaken: (mac: boolean) =>
    `Claude Code takes the mouse here: hold ${mac ? '⌥ or Shift' : 'Shift'} while dragging to select`,
  shownAt: (cols: number, rows: number) => `Shown at ${cols}×${rows}`,
  fitHere: 'Fit to this window',
  // remove
  removeTitle: (name: string) => `Remove “${name}”?`,
  removeBody:
    'Ends it when it runs and deletes its terminal and its record here, for good. Claude’s own transcript stays, so claude --resume still finds it. To put a finished session away instead, use Done: it archives it.',
  /**
   * Remove in a session's menu: it takes the terminal, said in its name so it is never taken for
   * Done or for deleting the session's records (REMOVE_FOR_GOOD.entry, below it).
   */
  removeEntry: 'Remove terminal',
  /** Under it: what it destroys and what stays. */
  removeNote: 'Ends it and takes its terminal off the list; Claude’s transcript stays. No undo',
  removeRunning: 'It is running now: removing it ends Claude in it.',
  cancel: 'Cancel',
  // the new session dialog
  /** What Enter does, as the dialog stands (the New tab's action, or resuming). */
  newDescription: 'A Claude Code session that Vitrine keeps running.',
  /** What Enter does there, said after it at a desk: a phone starts it with the button. */
  newEnter: (does: NewAction | 'resume' | 'reopen' | 'clone') => ENTER_DOES[does],
  /** Said after it where the first prompt shows: how a line is added there. */
  newFromPrompt: (does: NewAction | 'resume' | 'reopen' | 'clone') =>
    does === 'start' || does === 'new-worktree' || does === 'another'
      ? 'Shift+Enter adds a line to the prompt.'
      : null,
  newTab: 'New',
  resumeTab: 'Resume',
  newIn: (project: string) => `${NEW_SESSION} in ${project}`,
  newHere: 'New session here',
  project: 'Project',
  chooseProject: 'Choose a project',
  findProject: 'Find a project',
  noProjectMatch: 'No project matches.',
  /** A path typed in the Project list's search, taken as the folder. */
  folderTyped: (path: string) => `Use the folder ${path}`,
  anotherFolder: 'Another folder…',
  anotherFolderLabel: 'Another folder',
  noFolderHere: (project: string) => `No folder of ${project} is on this machine.`,
  /** A project's folder that is no repository: a folder in it, which may be one, is typed instead. */
  folderInIt: 'A folder in it…',
  where: 'Where',
  whereKind: { folder: 'Folder', worktree: 'Worktree', new: 'New worktree' },
  noWorktrees: 'No worktree yet',
  notGit: 'Not a git repository',
  chooseFolder: 'Choose a folder',
  /** Beside the folder typed, in the desktop app only: opens the system's own dialog. */
  chooseInDialog: 'Choose…',
  chooseWorktree: 'Choose a worktree',
  findWorktree: 'Find a worktree',
  noWorktreeMatch: 'No worktree matches.',
  /** The worktrees Claude Code's subagents left behind, listed last. */
  agentWorktrees: 'Left by subagents',
  /** The worktree chosen is the one a ticket already has; `starts`: a session starts in it. */
  ticketWorktree: (key: string, starts: boolean) =>
    starts
      ? `${key} already has this worktree: the session starts in it.`
      : `${key} already has this worktree.`,
  /** A session Vitrine runs, or keeps asleep, in the worktree chosen: Enter opens it. */
  sessionHere: (title: string, sleeping: boolean) =>
    `“${title}” ${sleeping ? 'sleeps' : 'runs'} in this worktree. Enter opens it.`,
  /** Start another here chosen: a second session starts beside that one. */
  anotherHere: (title: string) => `A second session starts in this worktree, beside “${title}”.`,
  openIt: 'Open it',
  /** Starting a second session in a worktree where one runs or sleeps already. */
  startAnother: 'Start another here',
  worktreeTaken: (name: string) => `A worktree named ${name} already exists.`,
  chooseIt: 'Choose it',
  /** Why the repository holding a folder typed gets no worktrees. */
  noWorktreesHere: (why: string) => `No worktree here: ${why}`,
  checking: 'Checking',
  /** A worktree a session running in Vitrine works in. */
  inUse: 'In use',
  detached: 'detached',
  worktreeName: 'Name',
  /** A hint, never a value: the project's ticket key pattern when it has one. */
  worktreeNamePlaceholder: (prefix: string | null) =>
    prefix ? `e.g. ${prefix.toLowerCase()}-123` : 'e.g. fix-login',
  worktreeBase: 'From',
  worktreeWhere: (path: string, branch: string) => `${path}, on a new branch ${branch}`,
  ticket: 'Ticket',
  noTicket: 'No ticket',
  findTicket: 'A key or words',
  openTickets: 'Open',
  /** Tickets whose state Vitrine does not know (their tracker is not read). */
  unknownTickets: 'State not known',
  doneTickets: 'Done',
  noTicketMatch: 'No ticket matches.',
  takeKey: (key: string) => `Use ${key}`,
  takeAsTitle: (text: string) => `Use “${text}” as the title`,
  clearTicket: 'No ticket',
  /** The field's clear button, and what Backspace or Delete on the field does. */
  clearTheTicket: 'Clear the ticket',
  /** The list's search, naming the sources it searches besides the project's own tickets. */
  findTicketIn: (sources: readonly string[]) =>
    sources.length === 0 ? 'A key or words' : `Search ${sources.join(' and ')}, or type a key`,
  searchingTickets: 'Searching…',
  /** Under the list: what each source is doing for the text typed. */
  sourceSearching: (label: string) => `Searching ${label}`,
  sourceFound: (label: string, n: number) =>
    `${label}: ${n === 0 ? 'nothing found' : n === 1 ? '1 found' : `${n} found`}`,
  /** The source's own words name it (Jira at example.atlassian.net had a problem). */
  sourceFailed: (problem: string) => problem,
  noTicketSource: 'Only the tickets its sessions named: no ticket source is set.',
  pullRequest: 'Pull request',
  recentPrompts: 'Recent',
  /** The rest of them on a phone, which shows the latest. */
  moreRecent: (n: number) => `${n} more`,
  takePrompt: (prompt: string) => `Use the prompt: ${prompt}`,
  makingWorktree: 'Making the worktree',
  enterStarts: 'starts',
  folder: 'Folder',
  folderPlaceholder: '~/Work/shop',
  folderHint: 'An absolute path, or one under ~.',
  folderSuggestions: 'Folders',
  resumeLabel: 'Session to resume',
  resumePlaceholder: 'Find one by title, ticket, folder or id',
  resumeSuggestions: 'Sessions',
  resumeNone: 'No session of this machine matches.',
  /** The Project field's choice that lists every project's sessions on the Resume tab. */
  allProjects: 'All projects',
  /** A group of sessions that belong to no project Vitrine knows. */
  noProject: 'No project',
  /** A search's matches outside the project chosen, offered when it has none. */
  resumeOtherProjects: 'In other projects',
  resumeHeldHeading: 'Not offered',
  heldShort: (why: HostedResumableHeld) => HELD_SHORT[why],
  /** Why the one chosen is held back; for one open in Vitrine, by its state there when known. */
  heldWhy: (why: HostedResumableHeld, state: HostedState | null = null) =>
    why === 'hosted' && state ? IN_VITRINE[state] : HELD_WHY[why],
  /** Held back as running elsewhere, with where it runs (whereFull). */
  heldRunning: HELD_RUNNING,
  /** Running in another terminal, with a page in Vitrine too: what that page shows. */
  runningHostedNote:
    'Its page in Vitrine shows the last screen it had here and does not wake it while it runs there.',
  openLastScreen: 'Open its last screen',
  /** What is chosen, when its row is scrolled out of the list. */
  resumeChosen: (title: string) => `Chosen: ${title}`,
  /** A search's matches held back: how many, and why. */
  resumeHeldFound: (counts: { reason: HostedResumableHeld; count: number }[]) =>
    `Also found, not offered: ${counts.map((c) => HELD_COUNT[c.reason](c.count)).join(', ')}.`,
  /** The list without a search: how many of the scope's sessions are held back, and why. */
  resumeHeldListed: (counts: { reason: HostedResumableHeld; count: number }[]) =>
    `Not offered: ${counts.map((c) => HELD_COUNT[c.reason](c.count)).join(', ')}.`,
  showHeld: 'Show them',
  hideHeld: 'Hide them',
  /** Show more: how many it lists next, and of how many not listed yet. */
  resumeMore: (next: number, left: number) =>
    next < left ? `Show ${next} more of ${left}` : `Show ${next} more`,
  foundIn: (source: HostedResumableSource) => FOUND_IN[source],
  resumeNoFolder: 'Type a folder above: the sessions that worked in it are listed here.',
  prompts: (n: number) => plural(n, 'prompt', 'prompts'),
  /** A worktree or folder a session worked in, removed since, and where it runs instead. */
  placeGone: (name: string, where: string, branch: string | null) =>
    `${name} (gone): runs in ${where}${onBranch(branch)}`,
  resumeIn: (folder: string) => `Resumes in ${folder}`,
  resumeGoneWorktree: (name: string, where: string, branch: string | null) =>
    `Its worktree ${name} is gone, so it resumes in ${where}${onBranch(branch)}, as claude --resume there would.`,
  resumeGoneFolder: (folder: string, where: string, branch: string | null) =>
    `Its folder ${folder} is gone, so it resumes in ${where}${onBranch(branch)}, as claude --resume there would.`,
  resumeReopen: (name: string, branch: string, path: string) =>
    `A new worktree ${name} is made on ${branch}, at ${path}, and it resumes there.`,
  /** Its worktree gone, its branch not: where it resumes. */
  resumeWhere: 'Resume in',
  resumeInCheckout: (name: string, branch: string | null) => `${name}${onBranch(branch)}`,
  resumeInNewWorktree: (name: string, branch: string) => `New worktree ${name} on ${branch}`,
  newWorktreeNamed: (name: string) => `New worktree ${name}`,
  onBranch: (branch: string) => `on ${branch}`,
  title: 'Title',
  titlePlaceholder: 'The folder’s name',
  /** The Title field left empty for a ticket with a title: the session takes both. */
  titleFromTicket: 'The ticket’s key and title',
  firstPrompt: 'First prompt',
  /** In the field, which has no label over it. */
  firstPromptPlaceholder: 'First prompt: what Claude starts on (optional)',
  /** Under the First prompt holding a ticket's prompt: the session starts on it at once. */
  ticketStarts: 'Starts on the ticket right away. Clear the words to have it wait, or',
  /** The link that ends it, to the setting that holds the words. */
  ticketStartsWhere: 'change them in Settings',
  trust: 'Trust this folder',
  trustAbout: 'What trusting the folder answers',
  /** Under the box, unticked, for a folder no session of Vitrine's has been in. */
  trustUnticked: 'Unticked, Claude Code asks first and waits for your answer in its terminal.',
  /** Beside Start session while no project is chosen and no path is typed. */
  chooseFirst: 'Choose a folder first',
  trustHint:
    'If Claude Code asks “Is this a project you created or one you trust?”, chooses “Yes, I trust this folder”. Nothing else is answered.',
  // Start options: how claude starts for this session (src/shared/start-options.ts has each
  // option's own words)
  startOptions: 'Start options',
  startOptionsAbout: 'Change how Claude Code starts for this session',
  /** The part's first row: a terminal or the Agent SDK, which the setting sdkSessions turns on. */
  startRunsIn: 'Runs in',
  /** The row of the model, for either kind; its choices are SESSION_MODELS. */
  startModel: 'Model',
  /** On the buttons under the first prompt, while nothing is chosen there. */
  defaultModel: 'Default model',
  defaultMode: 'Default mode',
  /** That line of buttons, named for a screen reader. */
  startFacts: 'Where and how it starts',
  whereIs: (where: string) => `Where: ${where}`,
  startModelAbout:
    'For this start only (claude --model): once it has slept, it wakes on Claude Code’s own default.',
  startOptionsFolder: '/Users/me/other-folder',
  startOptionsFolderRefused: (folder: string) => `Not an absolute folder path: ${folder}`,
  startOptionsKept:
    'The session keeps these, but not the model, for every later start; Settings, Sessions holds the defaults.',
  startBadgeAbout: 'Started with this permission mode: Claude does not stop to ask you',
  start: 'Start session',
  starting2: 'Starting',
  // from GitHub: a repository cloned first
  fromGitHub: 'From GitHub…',
  fromGitHubLabel: 'From GitHub',
  newFromGitHub: 'New session from GitHub',
  repository: 'Repository',
  chooseRepository: 'Choose a repository',
  findRepository: 'Find one, or paste owner/name or a URL',
  repositorySuggestions: 'Your repositories',
  takeRepository: (name: string) => `Use ${name}`,
  noRepositoryMatch:
    'None of your repositories matches. Paste owner/name or a URL to clone another.',
  moreRepositories: (n: number) => `${n} more: type to find them`,
  loadingRepositories: 'Loading more repositories',
  private: 'Private',
  public: 'Public',
  pushed: (when: string) => `Pushed ${when}`,
  /** Where the list comes from and how cloning reaches GitHub. */
  connectedAs: (login: string | null, host: string) =>
    login ? `${login} on ${host}, through the GitHub CLI` : `${host}, through the GitHub CLI`,
  noPrivate: 'Private repositories are not listed: gh’s login lacks the repo scope. To add it, run',
  ghMissingBody: 'Vitrine clones with the GitHub CLI and its login. Install it where Vitrine runs:',
  ghLoggedOutBody:
    'Vitrine clones with the GitHub CLI and its login, and never asks for a token itself. Run this where Vitrine runs:',
  ghScope: 'It asks for the repo scope, which listing private repositories takes.',
  ghThen: 'Then log it in:',
  ghThenInline: 'then log it in with',
  checkAgain: 'Check again',
  copyCommand: 'the command',
  /** The repository chosen is on this machine already. */
  alreadyHere: (name: string) => `${name} is on this machine already.`,
  useThisFolder: 'Use this folder',
  cloneAgain: 'Or clone it again into the folder below.',
  cloneInto: 'Clone into',
  clonesInto: (path: string) => `Clones into ${path}`,
  takesEmpty: (path: string) => `Clones into the empty folder ${path}`,
  makesFolder: (path: string) => `, making the folder ${path} first`,
  clone: 'Clone',
  cloning: 'Cloning',
  stopClone: 'Stop',
  stoppingClone: 'Stopping',
  cloneProgress: 'Clone progress',
  cloneFailed: (why: string) => `Not cloned: ${why}`,
  nothingLeft: (path: string) => `Nothing was left at ${path}.`,
  cloneStopped: 'The clone was stopped; nothing was left behind.',
  /** The folder field, once a repository was cloned into it. */
  cloned: (name: string, path: string) => `Cloned ${name} into ${path}.`,
  // the GitHub CLI on the Providers page
  ghTitle: 'GitHub CLI',
  ghAbout: 'New sessions from GitHub clone with it',
  ghConnected: 'Connected',
  ghNotConnected: 'Not logged in',
  ghNotInstalled: 'Not installed',
  ghAccount: (login: string | null, host: string, protocol: string | null) =>
    `${login ? `${login} on ${host}` : host}${protocol ? `, cloning over ${protocol}` : ''}.`,
  ghRun: 'Run',
  ghWhere: 'where Vitrine runs.',
  ghPrivateFix: 'Private repositories are not listed until its login has the repo scope:',
  ghUnreadable: (why: string) => `Could not ask: ${why}`,
  // herdr
  /** Its row in Settings (Sessions), shown only where herdr is on the machine. */
  herdrRow: 'Sessions in herdr',
  herdrRowHint:
    'Bring the Claude sessions that run in herdr over: each becomes a sleeping session here, to wake once it is closed there. herdr itself is only read.',
  herdrDescription:
    'Each Claude pane in herdr becomes a sleeping session here. herdr itself is only read, never changed.',
  herdrLoading: 'Asking herdr for its panes',
  herdrNone: 'herdr has no Claude pane to bring over.',
  herdrUnavailable: 'herdr could not be asked',
  /** A pane's Claude session runs (in herdr or elsewhere): where (whereFull), then what to do. */
  herdrLive: (where: string) => `${where}. Close it there before waking it here.`,
  herdrChosen: (n: number, of: number) => `${n} of ${of} chosen`,
  selectAll: 'Select all',
  selectNone: 'Select none',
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
  otherHost: (host: string) =>
    `This session ran on ${host}; Vitrine can resume only this machine’s.`,
  // notifications
  notifications: 'Notifications',
  browserNotifications: 'Browser notifications',
  browserNotificationsHint:
    'In this browser only: when a session running in Vitrine needs you, or finishes a turn, while this page is in the background.',
  /** The same on a paired device, which hears nothing while its page is in the background. */
  browserNotificationsOnDevice:
    'On a paired device they never come: notifications show on the Mac.',
  browserBlocked:
    'The browser blocks notifications for this page: allow them in its site settings.',
  browserUnsupported: 'This browser cannot show notifications.',
  systemNotifications: 'System notifications',
  systemNotificationsHint:
    'From the session daemon, on the machine Vitrine runs on: the same moments, whether a page is open or not.',
  needsYouNotice: (title: string) => `${title} needs you`,
  finishedNotice: (title: string) => `${title} finished its turn`,
} as const;

/**
 * Copying what Claude wrote out of a session: its last reply, the pieces of a reply (the Copy
 * panel), and a selection in the terminal, clean or as shown.
 */
/**
 * What a session runs in when it is not a terminal (HostedBacking 'chat'; lib/session-kind.ts).
 * Its label is New session's row, its value the choice there (src/shared/start-options.ts).
 */
export const RUNS_IN = {
  label: TERMINAL.startRunsIn,
  sdk: 'Runs through the Agent SDK',
  /** One sentence on what that means, in place of its terminal. */
  about: 'Claude Code runs here without a terminal: everything it says and asks shows in the chat.',
  /** Only while it sleeps, above the command. */
  continueOutside: 'While it sleeps, this command goes on with it in a terminal outside Vitrine:',
  copy: 'Copy',
  close: 'Close',
  /** Above the box while it sleeps: opening it wakes nothing. */
  asleep: 'Asleep. Sending a message wakes it.',
  /** The same Claude session goes on in the other kind (lib/kind-switch.ts). */
  withoutTerminal: 'Continue without a terminal',
  inTerminal: 'Continue in a terminal',
  /** Under New session's row while the setting sdkSessions is off: a line, its end the way there. */
  isOff: 'The Agent SDK is off:',
  turnOn: 'turn on in Settings',
  /** Why the first cannot be chosen while the setting sdkSessions is off. */
  off: 'Off: turn on Sessions through the Agent SDK in Settings, Sessions',
  /** A server without the route. */
  cannotSwitch: 'This Vitrine cannot switch a session’s kind yet.',
  /** Closes the line that says why a session stayed as it was. */
  closeRefusal: 'Close this line',
  /** Why an entry for its terminal cannot run. */
  noTerminal: 'Runs through the Agent SDK: it has no terminal',
  /** Remove in its menu (TERMINAL.removeEntry is a terminal's): it has none to take. */
  removeEntry: 'End and take off the list',
  removeNote: 'Its record here goes too; Claude’s transcript stays. No undo',
  removeBody:
    'Ends it when it runs and deletes its record here, for good. Claude’s own transcript stays, so claude --resume still finds it. To put a finished session away instead, use Done: it archives it.',
  /** Interrupt's tooltip, where there is no terminal to do as. */
  interruptHint: 'Esc in the box does the same',
} as const;

/**
 * The permission mode and the model of a session through the Agent SDK, in its header, its menus
 * and the palette (lib/sdk-controls.ts). The modes' own words are the start options'.
 */
export const SDK_CONTROLS = {
  mode: 'Permission mode',
  model: 'Model',
  /** The header's one button for both, for a screen reader, each of the two: what it is, then what is in effect. */
  inEffect: (name: string, value: string) => `${name}: ${value}`,
  asleep: 'It sleeps: wake it, or send a message, to change this',
  /** On a paired device: a mode that asks less. */
  atTheMac: 'Chosen only at the Mac',
  /** The mode in effect, when a running session cannot be put in it. */
  fromTheStart: 'In effect since it started; not one a running session is put in',
  /** Claude Code names the model with its next turn. */
  modelNext: 'The new model answers from your next message',
  failed: 'Not changed',
} as const;

export const COPY = {
  lastReply: 'Copy last reply',
  lastReplyAs: (format: 'markdown' | 'plain') =>
    format === 'plain' ? 'Copy last reply as plain text' : 'Copy last reply as Markdown',
  /** The panel, and what opens it. */
  pieces: 'Copy from a reply',
  title: 'Copy from Claude’s reply',
  description: 'Each quote, code block, table and list on its own, or the whole reply.',
  shownSelection: 'Copy selection as shown',
  /** The setting: a selection copies as the screen shows it, not clean. */
  asShownDefault: 'Selections copy as shown',
  /** The same entries in a menu's Copy submenu, which names the verb. */
  inMenu: {
    lastReply: 'Last reply',
    pieces: 'From a reply',
    plain: 'Last reply as plain text',
    shown: 'Selection as shown',
  },
  format: 'Copy as',
  markdown: 'Markdown',
  plain: 'Plain text',
  kind: {
    quote: 'Quote',
    code: 'Code',
    table: 'Table',
    list: 'List',
    reply: 'Whole reply',
  },
  /** What a piece is, in a few words: "Quote", "Code · sh · 3 lines", "List · 2 items". */
  detail: (kind: 'quote' | 'code' | 'table' | 'list' | 'reply', n: number, lang: string | null) => {
    if (kind === 'code') return [lang, plural(n, 'line', 'lines')].filter(Boolean).join(' · ');
    if (kind === 'table') return plural(n, 'row', 'rows');
    if (kind === 'list') return plural(n, 'item', 'items');
    return '';
  },
  /** The copied piece, for the confirmation: "the quote", "the code". */
  what: {
    quote: 'the quote',
    code: 'the code',
    table: 'the table',
    list: 'the list',
    reply: 'the whole reply',
  },
  copy: 'Copy',
  copied: 'Copied',
  latest: 'Latest reply',
  back: (n: number) => (n === 1 ? '1 reply back' : `${n} replies back`),
  older: 'Older reply',
  newer: 'Newer reply',
  answers: 'Reply to',
  none: 'Nothing to copy yet',
  noneBody:
    'Claude has not replied in this conversation yet. Its replies show here as it writes them.',
  failed: 'The replies could not be read',
  keysPick: 'copy that piece',
  keysMove: 'choose',
  keysReplies: 'other replies',
  // what the note over the terminal says
  copiedClean: 'Copied clean',
  copiedSource: 'Copied clean, as Claude wrote it',
  copiedShown: 'Copied as shown',
  copiedReply: 'Copied the last reply',
  copiedPiece: (what: string) => `Copied ${what}`,
  noReply: 'No reply to copy yet',
  refused: 'The browser refused the clipboard',
  refusedBody: 'Select the text and copy it with the browser’s own Copy instead.',
} as const;

/**
 * The heavy slot: a limited number of heavy commands at a time (one unless its count says more)
 * across every Claude Code session on this machine (a dev server, an end-to-end run, a test run,
 * a build, an install). Shown on the Sessions page (its bar, the rows of the sessions that hold
 * or wait, the panel with its count) and set in Settings.
 */
export const SLOT = {
  name: 'Heavy slot',
  about:
    'One heavy command at a time on this machine: dev servers, end-to-end runs, test runs, builds and installs. The other sessions wait their turn.',
  // several slots
  nameMany: 'Heavy slots',
  aboutMany: (n: number) =>
    `Up to ${n} heavy commands at a time on this machine: dev servers, end-to-end runs, test runs, builds and installs. The other sessions wait their turn.`,
  heldOf: (held: number, n: number) => `${held} of ${n} held`,
  /** The same in an open session's bar, beside its icon. */
  heldShort: (held: number, n: number) => `${held}/${n}`,
  allFree: (n: number) => `${n} slots free`,
  slotN: (n: number) => `Slot ${n}`,
  slotFree: 'Free',
  over: (held: number, n: number) =>
    `${held} sessions hold one, more than ${n}: nobody is stopped, and no other session gets one until fewer hold.`,
  // the count
  count: 'At once',
  countSetting: 'Heavy commands at once',
  countAuto: (n: number | null) => (n === null ? 'Automatic' : `Automatic (${n})`),
  countWhyAuto: (gb: number, cores: number) =>
    `Worked out from this machine: ${gb} GB of memory, ${cores} performance ${cores === 1 ? 'core' : 'cores'}. One per 16 GB and per 4 performance cores, whichever gives fewer.`,
  countWhyUnknown: 'Automatic: one until Vitrine has read what this machine has.',
  countWhyHand: (auto: number | null) =>
    auto === null ? 'Set by hand.' : `Set by hand; automatic would give ${auto} here.`,
  countRisk:
    'A higher number lets heavy commands run side by side. On a small machine that is how memory runs out and everything slows down.',
  countSaved: (words: string) => `Heavy commands at once: ${words}`,
  countFailed: 'Could not change how many run at once',
  free: 'Slot free',
  freeBody: 'Nobody holds it. The next session to start a heavy command gets it.',
  off: 'Coordinating heavy commands is off. Settings turns it on.',
  heldBy: (name: string) => `Held by ${name}`,
  keptBy: (name: string) => `Kept for ${name}`,
  waiting: (n: number) => `${n} waiting`,
  heldFor: (span: string, phrase: string) => `Held ${span}, for ${phrase}`,
  forTime: (span: string) => `for ${span}`,
  processes: (n: number) => (n === 1 ? '1 process recorded' : `${n} processes recorded`),
  serverUp: 'dev server up',
  keptUntil: (time: string) => `Kept until ${time}`,
  keptForever: 'Kept until released',
  // a row of the list
  rowHoldsLong: 'Holds the heavy slot',
  rowWaitsLong: (place: number) => `Waits for the heavy slot, ${place} in line`,
  // the panel
  holder: 'Holds it',
  queue: 'Waiting',
  queueEmpty: 'Nobody waits.',
  history: 'Last day',
  historyEmpty: 'Nothing in the last day.',
  openSession: 'Open its session',
  release: 'Release',
  releaseAsk: 'Release this hold?',
  releaseStops: (n: number) =>
    n === 0
      ? 'Nothing is recorded as running for it.'
      : n === 1
        ? 'Stops the 1 process Vitrine recorded for it.'
        : `Stops the ${n} processes Vitrine recorded for it.`,
  releaseNext: 'The next session waiting gets the slot.',
  releaseDone: (name: string) => `Released ${name}’s hold`,
  cancel: 'Cancel',
  keep: 'Keep',
  keepFor: (hours: number) => `For ${hours} hours`,
  keepForever: 'Until released',
  keepHint: 'Pauses the reaper and the time limit, so a dev server stays up to look at.',
  keptDone: 'Kept',
  unkeep: 'Unkeep',
  unkeptDone: 'No longer kept',
  failed: 'The heavy slot could not be changed',
  limits: (cap: string, server: number, empty: number) =>
    `A hold ends after ${cap}, a dev server idle for ${server} min is stopped, and a hold with nothing heavy running ends after ${empty} min.`,
  event: {
    granted: (name: string, what: string) => `${name} got it for ${what}`,
    refused: (name: string, what: string) => `${name} was told to wait (${what})`,
    waiting: (name: string) => `${name} joined the queue`,
    dropped: (name: string) => `${name} left the queue: it stopped asking`,
    released: (name: string, by: string) =>
      by === 'by the owner'
        ? `You released ${name}’s hold`
        : by === 'its session ended'
          ? `${name}’s session ended; its hold went with it`
          : `${name} released it`,
    reaped: (name: string, why: string) => `${name}’s hold ended: ${why}`,
    kept: (name: string, until: string) => `${name}’s hold: ${until.toLowerCase()}`,
    unkept: (name: string) => `${name}’s hold no longer kept`,
  },
  // Settings
  settingsTitle: 'Heavy commands',
  settingsAbout:
    'A limited number of heavy commands at a time across every Claude Code session on this machine (one on a small machine); the others wait their turn instead of slowing everything down.',
  coordinate: 'Coordinate heavy commands',
  coordinateHint:
    'A hook before each shell command gives a free slot to a session and tells the others to wait for one.',
  hookInstalled: 'Its hook is in Claude Code’s settings.',
  hookMissing: 'Its hook is not in Claude Code’s settings yet: run vitrine hooks install.',
  hookLeft: 'Its hook is still in Claude Code’s settings: vitrine hooks install takes it out.',
  kinds: {
    server: 'Dev servers',
    e2e: 'End-to-end runs',
    tests: 'Test runs',
    build: 'Builds',
    install: 'Installs',
    deploy: 'Deploys',
  },
  kindCount: (n: number) => (n === 1 ? '1 pattern' : `${n} patterns`),
  edited: 'your patterns',
  defaults: 'the defaults',
  patterns: 'Patterns',
  patternsHint:
    'One regular expression a line, matched against each command of a shell line, with wrappers such as npx, nohup and FOO=1 left out.',
  repositoryTests:
    'A repository can also list its own heavy test files in .vitrine/heavy-tests.txt, one path a line.',
  savePatterns: 'Save',
  resetPatterns: 'Back to the defaults',
  editPatterns: 'Edit',
  override: 'VITRINE_SLOT=light or VITRINE_SLOT=heavy in front of a command decides that one call.',
  /** What people call it besides its title, for the Settings page's search. */
  searchNames: 'heavy slot, lock, queue, concurrency, parallel, at once, wait',
  saved: 'Saved',
} as const;

/**
 * The sessions' life cycle (docs/sessions.md, "Life cycle"): running, sleeping, archived and
 * removed, the reasons a session sleeps or was archived, waking, Keep awake, the resume after a
 * restart, and archiving (Done).
 */
export const LIFECYCLE = {
  running: 'Running',
  sleeping: 'Sleeping',
  archived: 'Archived',
  /** The chat box of an archived session: sending brings it back, then wakes it. */
  archivedSend: 'Archived: sending brings it back',
  /** The same on a phone, where a placeholder holds one line (at most 28 characters). */
  archivedSendShort: 'Archived: sending revives it',
  removed: 'Removed',
  /** Why it sleeps or ended, said after the state. */
  sleptIdle: (hours: number) => `Slept after ${hours} h idle`,
  sleptArchived: 'Put to sleep when archived',
  sleptWakeUp: 'Sleeps until its wake-up',
  sleptAsked: 'Put itself to sleep',
  sleptRestart: 'Slept when Vitrine restarted',
  stoppedByYou: 'Sleeping, stopped by you',
  /** Why it was archived. */
  archivedBy: ARCHIVED.by,
  waking: 'Waking',
  wakingAhead: (n: number) => (n <= 0 ? 'Waking' : `Waking, ${n} ahead`),
  wakeFailed: (why: string) => `Could not wake: ${why}`,
  // after a forced restart
  resumedAfterRestart: 'Resumed after a restart',
  interrupted: 'Interrupted while working',
  interruptedNote:
    'A restart of the computer or of Vitrine cut off its last turn. Continue asks Claude to go on where it stopped.',
  continue: 'Continue',
  continued: 'Asked to continue',
  // Keep awake: one session never put to sleep for being idle; not Keep this Mac awake (KEEP_MAC_AWAKE).
  keepAwake: 'Keep awake',
  keepAwakeOn: 'Kept awake: never put to sleep for being idle',
  /** Over Keep awake in its menu: what it does, and that it is not the Mac's own sleep. */
  keepAwakeAbout:
    'Vitrine never puts this session to sleep for being idle, so it stays loaded and takes memory. The Mac itself still sleeps: Keep this Mac awake, in Settings, Sessions, holds that off.',
  /** The mark on its row and bar, its tooltip and its name for a screen reader. */
  keptAwakeMark: (hours: number) =>
    `Kept awake: not put to sleep after ${hours} h idle, as others are. Keep awake in its menu turns it off.`,
  // Done (archive)
  done: 'Done',
  /** Under Done in a session's menu: that it archives, and how it comes back. */
  doneNote: 'Archives it: out of the list, nothing deleted. Bring back undoes it',
  doneNoteMany: 'Archives them: out of the list, nothing deleted. Bring back undoes it',
  doneMany: (n: number) => `Done with ${n}`,
  doneTitle: (name: string) => `Done with “${name}”?`,
  doneTitleMany: (n: number) => `Done with ${n} sessions?`,
  doneBody:
    'Archiving takes it out of the list, the board and the counts, and puts it to sleep if it runs. Nothing is deleted: Bring back, or a prompt sent to it, brings it back.',
  doneBodyMany:
    'Archiving takes them out of the list, the board and the counts, and puts those that run to sleep. Nothing is deleted: Bring back, or a prompt sent to one, brings it back.',
  doneChecking: 'Looking at what it leaves open',
  doneNothingOpen: 'Nothing is left open.',
  doneLeftOpen: 'Left open',
  leftWorking: 'It is working now: archiving stops it in the middle of its turn.',
  leftPullRequest: (label: string, state: string | null) =>
    `Pull request ${label}${state ? ` is ${state}` : ''}, not merged`,
  leftUncommitted: (n: number) =>
    n === 1 ? '1 uncommitted change in its folder' : `${n} uncommitted changes in its folder`,
  leftRecords: (questions: number, actions: number) =>
    [
      questions > 0 ? `${questions} open ${questions === 1 ? 'question' : 'questions'}` : '',
      actions > 0 ? `${actions} open action ${actions === 1 ? 'item' : 'items'}` : '',
    ]
      .filter(Boolean)
      .join(' and '),
  leftCache: (minutes: number) =>
    `Its prompt cache is alive for ${minutes} more min; a resume after that reads it all again`,
  archive: 'Archive',
  archiveMany: (n: number) => `Archive ${n}`,
  archivedToast: (name: string) => `Archived: ${name}`,
  archivedToastMany: (n: number) => `Archived ${n} sessions`,
  backToast: (name: string) => `Back: ${name}`,
  /** After Stop, with Wake beside it. */
  sleptToast: (name: string) => `Put to sleep: ${name}`,
  sleptToastMany: (n: number) => `Put ${n} sessions to sleep`,
  undo: 'Undo',
  /** Beside Undo after Done: where it went. */
  showArchived: 'Show archived',
  archiveFailed: 'Could not archive',
  bringBack: 'Bring back',
  backToastMany: (n: number) => `Back: ${n} sessions`,
  bringBackFailed: 'Could not bring it back',
  // several rows chosen at once
  selected: (n: number) => `${n} chosen`,
  clearSelection: 'Clear the choice',
  chosen: 'chosen',
  chooseRowShort: 'Choose',
  unchooseRow: 'Leave out of the choice',
  choiceLabel: 'Chosen sessions',
} as const;

/**
 * Compact from a session's menu (docs/compaction.md, "From a session's menu"): `/compact <focus>`
 * typed now into a session whose Claude is idle.
 */
export const COMPACT_NOW = {
  action: 'Compact',
  title: (name: string) => `Compact “${name}”?`,
  body: 'Claude Code replaces the conversation so far with a summary, so the next turns read less. The chat says when it is done.',
  focus: 'Focus',
  focusPlaceholder: 'What the summary keeps in view (optional)',
  focusHint: 'One line; Claude Code’s own summary when left empty.',
  start: 'Compact',
  cancel: 'Cancel',
  sent: (name: string) => `Compacting: ${name}`,
  failed: 'Could not compact',
  /** Why not now (src/shared/compact-now.ts). */
  blocked: {
    asleep: 'It does not run: wake it first',
    working: 'It is working: compact it once it is idle',
    waits: 'It waits on you: answer it first',
    scheduled: 'A compaction of it is already scheduled',
  },
} as const;

/**
 * Start fresh from the handoff (docs/compaction.md): the entry beside Compact, its dialog, and what
 * the two sessions say of each other.
 */
export const FRESH = {
  action: 'Start fresh from the handoff…',
  /** Under the entry and beside the page's button. */
  note: (written: string) => `A new session reads the handoff written ${written}`,
  title: (name: string) => `Start fresh from the handoff of “${name}”?`,
  body: 'A new session starts in the same folder, with the same model and start options. This one stays as it is.',
  knows: 'The new session knows',
  handoff: (written: string) => `The handoff, written ${written}`,
  goals: 'The goal and what is still open on this session’s card',
  knowsNot: 'It does not know',
  conversation: 'The conversation itself',
  since: 'What happened here after the handoff was written',
  /** For a long-living session: two would go on with one piece of work. */
  long: 'This session is long-living and goes on by itself. Pause it when the new one takes its place.',
  start: 'Start fresh',
  cancel: 'Cancel',
  failed: 'Could not start it',
  started: (name: string) => `Started fresh from “${name}”`,
  openBefore: 'Open the one before',
  /** On the row of the one before, at rest, and in its details. */
  row: (title: string | null) => `Continued in ${title ? `“${title}”` : 'a new session'}`,
  /** On its page and on the new one's, before the other's title. */
  continuedIn: (when: string) => `Continued at ${when} in`,
  continuedFrom: 'Started fresh from the handoff of',
  unnamed: 'a new session',
  gone: 'a session Vitrine does not have',
} as const;

/** A session's permission prompts accepted by themselves (Settings, Permission prompts). */
export const AUTO = {
  /** The session's own switch, in its row's menu and its bar's. */
  switchLabel: 'Accept prompts by itself',
  /** While the setting accepts nothing, the entry opens it instead. */
  switchOff: 'Nothing is accepted yet: opens Settings, Permission prompts',
  switchAll: 'On for every session, in Settings',
  /** The mark on its row and bar while it is on. */
  mark: (count: number) =>
    count > 0
      ? `Accepts permission prompts by itself; ${count} accepted so far`
      : 'Accepts permission prompts by itself',
  on: (title: string) => `${title} accepts prompts by itself`,
  off: (title: string) => `${title} asks you again`,
  failed: 'Could not change it',
  /** Turning it on asks once, naming the session and what it will answer. */
  confirmTitle: (title: string) => `Accept prompts by itself for “${title}”?`,
  confirmBody: (what: string, seconds: number) =>
    `It will answer: ${what.charAt(0).toLowerCase()}${what.slice(1)}, after ${seconds === 0 ? 'no wait' : `${seconds} s`}. Questions, plans and what the never list holds still wait for you.`,
  confirm: 'Switch on',
  cancel: 'Cancel',
  /** The other switch, there while the setting "Decline what nobody answers" is on. */
  declineLabel: 'Decline prompts while I am away',
  declined: (title: string) => `${title}: prompts are declined while you are away`,
  leftWaiting: (title: string) => `${title}: prompts wait for you`,
} as const;

/**
 * Groups the owner makes inside a project on the Sessions list, to put sessions in and fold
 * (lib/session-groups.ts). "Group" is the one word for them, as for the list's headings: both fold.
 */
export const GROUPS = {
  /** The heading over another computer's sessions, and what a row there does. */
  onComputer: (name: string) => `On ${name}`,
  newTab: 'opens in a new tab',
  /** Its computer cannot be reached: when its sessions were last right. */
  lastSeen: (when: string) => `last seen ${when}`,
  /** A new group's name until the owner types one. */
  newName: 'New group',
  /** The row's menu: into one of its project's groups (a submenu), a new one, out of its group. */
  moveTo: 'Move to group',
  newGroup: 'New group…',
  leave: 'Out of the group',
  /** A group's own menu (its heading's right-click and "more" button). */
  menuFor: (name: string) => `Group ${name}`,
  rename: 'Rename group',
  moveUp: 'Move up',
  moveDown: 'Move down',
  remove: 'Remove group',
  removeNote: 'Its sessions go back to the project; nothing else changes',
  removed: (name: string) => `Removed the group ${name}`,
  undo: 'Undo',
  /** A project heading's menu. */
  projectMenuFor: (name: string) => `Project ${name}`,
  /** Folding a heading, its project's or a group's (the key o): its menu entry's name. */
  foldName: 'Collapse or expand',
  fold: 'Collapse',
  unfold: 'Expand',
  /** Why a group cannot move further. */
  first: 'It is the first group already',
  last: 'It is the last group already',
  /** Why moving waits. */
  offProjects: 'The chosen sessions are in different projects',
  /** An open group with nothing in it. */
  empty: 'Empty. Drag a session here, or choose Move to group in its menu.',
  /** A folded group's marks, beside its count. */
  working: (n: number) => (n === 1 ? '1 working' : `${n} working`),
  /** A row's handle outside the owner's own order, in a project with groups. */
  drag: 'Drag into a group',
  /** While a row is dragged: where it may go. */
  dropInto: (name: string) => `Move into ${name}`,
  dropOut: 'Take out of its group',
  moved: (n: number, name: string | null) =>
    `${n === 1 ? '1 session' : `${n} sessions`} ${name ? `moved to ${name}` : 'taken out of the group'}`,
  failed: 'The groups could not be changed',
} as const;

/** What stands for a branch's parent that Vitrine does not have: made elsewhere, or removed. */
const NO_PARENT = 'a session Vitrine does not have';

/**
 * Threads (docs/sessions.md, "Threads"): a session and its branches, those made by copying its
 * conversation into a session of their own. Never the git branch, which pages that show both call
 * so.
 */
export const THREADS = {
  /** A thread's fold under its first session's row, and what a screen reader adds to it. */
  count: (n: number) => (n === 1 ? '1 branch' : `${n} branches`),
  of: (title: string) => `of ${title}`,
  /** Under the row of a branch whose thread is not in its place. */
  branchOf: (title: string | null) => `branch of ${title ?? NO_PARENT}`,
  /** The same for one its original's own wake-up made (`vitrine wake --as branch`). */
  wokenOf: (title: string | null) => `woken as a branch of ${title ?? NO_PARENT}`,
  /** On a branch's page and bar, before the session it was copied from. */
  from: 'Branched from',
  wokenFrom: 'Woken as a branch of',
  /** On the original's page, after the title of a branch its own wake-up made. */
  woken: 'woken as a branch',
  /** In a branch's bar, under the session it was copied from: that one's other branches. */
  siblings: 'Also branched from it',
  /** On a session's page and bar: those copied from it. */
  branches: 'Branches',
  unknown: NO_PARENT,
  /** Under it in a phone's sheet: why it opens nothing. */
  unknownWhy: 'Made on another computer, or removed',
  /** After Rewind to before this: the conversation as it was, under the session that went on. */
  before: 'before rewind',
  beforeCount: (n: number) => `${n} before rewind`,
  /** The same on a page and in the bar, before its title. */
  rewoundFrom: 'Before rewind',
  /** On the page of the one left as it was, before the title of the session that went on. */
  rewoundTo: (when: string) => `Rewound at ${when}: continued in`,
  /** A branch's handle in the owner's own order. */
  dragOff: 'Branches stay under their session, in the order they were made',
} as const;

/**
 * Branch: a copy of a session's conversation as a session of its own (docs/sessions.md). A git
 * branch is always called that; this word alone is the session's.
 */
export const BRANCH = {
  action: 'Branch',
  /** On a message of the chat: the copy ends there. */
  fromHere: 'Branch from here',
  title: (name: string | null) => (name ? `Branch “${name}”` : 'Branch this session'),
  body: 'A copy of the conversation starts as a session of its own. This one stays as it is. Files are not copied: both work in the same folder.',
  name: 'Name',
  /** While the original's title is not known here: the server names it after it. */
  namePlaceholder: 'The original’s title, with (branch)',
  prompt: 'First prompt (optional)',
  promptPlaceholder: 'What this one does differently',
  upTo: (words: string) => `Up to: ${words}`,
  /** A message that is images alone, in place of its first words. */
  noWords: 'a message with images',
  cut: 'It is in the middle of a turn: the copy ends at its last finished reply.',
  /** An earlier message may have no prompt cache of its own. */
  earlierCost:
    'From an earlier message, the first turn may read the whole conversation up to it again.',
  start: 'Branch',
  cancel: 'Cancel',
  made: (title: string | null) =>
    title ? `Branched from “${title}”` : 'Branched into a new session',
  /** In the toast, when the original was in the middle of a turn. */
  madeCut: 'It was in the middle of a turn: the copy ends at its last finished reply.',
  openOriginal: 'Open original',
  failed: 'Could not branch the session',
} as const;

/**
 * Ask: a question to a session, answered by a copy of it that is never saved (docs/sessions.md).
 * A session's own questions for the owner are answered, never asked (To do).
 */
export const ASK = {
  action: 'Ask',
  title: (name: string | null) => (name ? `Ask “${name}”` : 'Ask this session'),
  body: 'A copy of the conversation answers and is not saved: it can read files, never change anything. This session is not woken, and nothing is written to it.',
  question: 'Question',
  placeholder: 'What is left to do?',
  /** While the session is in the middle of a turn. */
  working: 'It is in the middle of a turn: the answer knows what its transcript holds so far.',
  cap: (most: string) => `At most ${most}.`,
  send: 'Ask',
  running: (seconds: string) => `Answering… ${seconds}`,
  stop: 'Stop',
  stopped: 'Stopped before the answer came.',
  noAnswer: 'No answer',
  /** What Copy copied, after "Copied". */
  answer: 'the answer',
  /** Said to a screen reader as the answer comes. */
  answered: 'Answered',
  copy: 'Copy',
  cost: (amount: string) => `${amount} at list price`,
  cacheRead: 'read from its prompt cache',
  cacheGone: 'read the whole conversation again',
  earlier: 'Asked before',
  failed: 'Could not ask the session',
  stopFailed: 'Could not stop it',
  listFailed: 'Could not read what it was asked before',
} as const;

/** Where no Claude Code was found: under a session's last screen, and on the first screen. */
export const NO_CLAUDE = {
  /** The first screen, in place of its line, before anything is started. */
  first: 'Claude Code was not found on this Mac, and a session cannot start without it.',
  again: 'Check again',
  cause: CLAUDE_NOT_FOUND,
  link: 'How to install',
  how: `${GET_CLAUDE}.`,
  /** The guide's page the link opens. */
  page: 'troubleshooting/a-session-will-not-start',
} as const;

/**
 * Rewind to before this (docs/sessions.md): a session goes on from just before one of the owner's prompts,
 * in a copy. Restore files is Claude Code's own menu in a terminal; in a session without one the page
 * lists what would change and asks (`files`).
 */
export const REWIND = {
  action: 'Rewind to before this',
  title: 'Rewind to before this prompt?',
  body: (words: string) =>
    `The session goes on in a copy of the conversation that ends just before “${words}”, and the prompt comes back to the box to change and send again. The conversation as it is now stays under the session as “${THREADS.before}”, and files are not changed.`,
  /** While the prompt cache is gone. */
  cost: 'Its prompt cache is gone: the next prompt has Claude read the conversation up to there again.',
  go: 'Rewind',
  cancel: 'Cancel',
  failed: 'Could not rewind the session',
  /** Under the box, over the prompt that came back. */
  back: 'The prompt you rewound to: change it and send it again.',
  backImages:
    'The prompt you rewound to. Its images stay in the session before: attach them again.',
  done: 'Rewound. The conversation as it was is kept.',
  openBefore: 'Open it',
  /** Why not now. */
  blocked: {
    starting: 'Claude is still starting',
    working: 'Claude is working: once it has finished',
    waits: 'Claude waits on a question: answer it first',
    draft: 'The terminal’s input box holds unsent text',
  } satisfies Record<RewindBlock, string>,
  restore: 'Restore files…',
  restoreTitle: 'Restore files in Claude Code’s menu?',
  restoreBody:
    'This types /rewind in the terminal and shows it: Claude Code’s own menu there offers to restore the files it edited since a prompt. Vitrine does not change files itself.',
  restoreGo: 'Open the menu',
  restoreFailed: 'Could not open Claude Code’s menu',
  asleep: 'The session is asleep: wake it first',
  olderDaemon: 'After a restart of the session daemon, which is older than this',
  files: {
    title: 'Restore files to how they were?',
    body: (words: string) =>
      `The files Claude changed with its tools since “${words}” go back to how they were at that prompt. The conversation stays as it is.`,
    reading: 'Looking at what would change',
    list: 'Files that would change',
    counted: (files: number, back: number, gone: number) =>
      `${files === 1 ? '1 file' : `${files} files`}: ${back === 1 ? '1 line comes' : `${back} lines come`} back, ${gone === 1 ? '1 goes' : `${gone} go`}`,
    more: (n: number) => `and ${n} more`,
    /** What a person loses by it. */
    lost: 'What you changed in these files yourself since then goes too, and Vitrine keeps no copy. What a command changed stays as it is.',
    go: (n: number) => (n === 1 ? 'Restore 1 file' : `Restore ${n} files`),
    close: 'Close',
    failed: 'Could not restore the files',
    done: (n: number) => (n === 1 ? 'Restored 1 file.' : `Restored ${n} files.`),
    left: (n: number) =>
      n === 1
        ? '1 file was left as it is: it is a link, or behind one.'
        : `${n} files were left as they are: they are links, or behind one.`,
  },
} as const;

/**
 * A session's wake-ups (docs/scheduling.md): the times it asked to be woken with a note to itself
 * (vitrine wake). The mark on its row and bar, the Scheduled block on its page, its menus' entries,
 * the Done dialog's line.
 */
export const WAKE_UP = {
  /** The block on the session's page and its words. */
  scheduled: 'Scheduled',
  /** The row's and the bar's mark, short: the time it wakes. */
  wakes: (when: string) => `Wakes ${when}`,
  due: 'Wake-up due',
  /** One that waits for something to happen: its row's second line, the page's, and the mark. */
  waitsFor: (what: string, until: string) => `Waits for ${what}, until ${until}`,
  waitShort: (until: string) => `until ${until}`,
  waitDetail: (o: { what: string; when: string; note: string; how: string; cost: string | null }) =>
    `Waits for ${o.what}, until ${o.when} at the latest, then wakes ${o.how}, with its own note: “${o.note}”.${o.cost ? ` ${o.cost}` : ''}`,
  /** What the last look at it saw, or why it could not be made. */
  lastLook: (when: string, said: string) => `Last look ${when}: ${said}`,
  lookFailed: (when: string, said: string) => `The last look, ${when}, failed: ${said}`,
  waitCheck: 'Runs by itself, with no model:',
  waitNote: 'Vitrine looks by itself, no model runs. At the last moment it wakes anyway.',
  /** On the calendar, at its last moment. */
  waitEnds: (what: string, note: string) => `Waits for ${what} until now at the latest: ${note}`,
  cancelWait: 'Cancel what it waits for',
  /** Its state when due and not delivered. */
  dueWaiting: 'Wake-up due, waiting for you',
  dueWorking: 'Wake-up due, waiting for it to finish',
  dueWaits: (what: string) => `Wake-up due, waiting: ${what}`,
  held: (why: string) => `Wake-up held: ${why}`,
  paused: 'Paused: scheduling is off',
  /** Why it waits or is held, in words (ScheduleWhy). */
  why: {
    clock: 'the clock just started again',
    starting: 'the session is starting',
    working: 'it is working',
    draft: 'your unsent text in its box',
    'at-once': 'three woken sessions work already',
    starts: 'enough wake-ups went out in the last ten minutes',
    load: 'this machine is under load',
    'waits-on-you': 'it waits on you',
    off: 'scheduling is off',
    missed: 'missed while this Mac slept for over a week',
    elsewhere: 'it runs in another terminal',
    'day-spend': 'today’s spend for scheduled work is reached',
    'wake-spend': 're-reading it would cost more than a wake-up may',
    failed: 'the note could not be typed',
    'plan-share': 'your plan’s limits',
    'limit-again': 'the plan limit stopped it again right after it carried on',
    'no-reset': 'when the plan limit resets is not known',
    paused: 'its long-living session is paused, or it is quiet hours',
    bound: 'its long-living session reached its budget or your plan’s pace',
    'team-paused': 'its team is paused',
  } as Record<string, string>,
  /** Due, and held so that some of the 5-hour window stays the person's. */
  dueHeld: (until: string | null) =>
    until ? `Waits for your plan’s limits until ${until}` : 'Waits for your plan’s limits',
  /** The same for one in a branch. */
  branchFailed: 'the branch could not be made',
  /** How it wakes. */
  as: {
    same: 'as it is',
    compacted: 'compacted first',
    fresh: 'as a fresh session',
    branch: 'as a branch',
    start: 'starts a session',
  } as Record<string, string>,
  /** What the wake will read again. */
  rereads: (tokens: string) => `re-reads ${tokens}`,
  rereadsCost: (tokens: string, cost: string) => `re-reads ${tokens} (${cost})`,
  warm: 'cache still alive then',
  compactsFirst: 'compacts first',
  fresh: 'starts fresh',
  /** The full words: its tooltip and accessible name. */
  detail: (o: { when: string; in: string; note: string; how: string; cost: string | null }) =>
    `Wakes ${o.when} (${o.in}), ${o.how}, with its own note: “${o.note}”.${o.cost ? ` ${o.cost}` : ''}`,
  coldCost: (tokens: string, cost: string | null) =>
    `The cache will be gone by then: it re-reads ${tokens} tokens${cost ? `, ${cost} at list price` : ''}.`,
  about: (usd: string) => `about ${usd}`,
  underCent: 'less than $0.01',
  warmCost: 'The cache will still be alive then: the wake is cheap.',
  compactCost: 'It is compacted first, so the wake reads little.',
  freshCost: 'A fresh session starts in its folder with the note and its handoff.',
  branchCost: 'A branch gets the note; the session itself is not woken.',
  more: (n: number) => (n === 1 ? '1 more wake-up' : `${n} more wake-ups`),
  setBy: (who: string, when: string) =>
    `Set by ${who === 'session' ? 'this session' : who} ${when}`,
  chain: (n: number) => `wake-up ${n} in a row`,
  /** One Vitrine made: a plan limit stopped the session (docs/scheduling.md). */
  limit: {
    stopped: 'Stopped by the plan limit',
    carriesOn: (when: string) => `Stopped by the plan limit; carries on at ${when}`,
    /** On its row, where the time must not be cut. */
    row: (when: string) => `Plan limit; carries on at ${when}`,
    detail: (o: { stopped: string; when: string; in: string; cost: string | null }) =>
      `A plan limit stopped it at ${o.stopped}. Vitrine tells it to go on at ${o.when} (${o.in}), a minute after the reset.${o.cost ? ` ${o.cost}` : ''}`,
    setBy: (when: string) => `Set by Vitrine ${when}`,
    now: 'Carry on now',
    nowNote: 'Types the prompt to go on now, whatever the caps and the limit',
    cancel: 'Do not carry on after the limit',
    carriedOn: 'Told to carry on',
    /** The palette's entry for each session that waits for a limit's reset. */
    palette: (title: string) => `Carry on now, before the plan limit resets: ${title}`,
    paletteWords: 'continue resume held stopped usage limit reset wake',
  },
  /** The switch in a session's menu, and New session's start option. */
  carryOnSwitch: 'Carry on after a limit',
  carryOnSwitchAbout:
    'When a plan limit stops it, Vitrine tells it once to go on, a minute after the reset.',
  /** One that starts a session another one asked for. */
  startCost: 'A new session starts; this one is not woken.',
  startNow: 'Start it now',
  startNowNote: 'Starts the session it asked for now, whatever the plan has left',
  startCancel: 'Do not start the session it asked for',
  started: 'Started the session it asked for',
  /** The menus' entries. */
  wakeNow: 'Wake now with its note',
  wakeNowNote: 'Types its note into the session now, whatever the caps',
  wakeBranchNote: 'Starts a branch of the session with its note now, whatever the caps',
  cancel: (when: string) => `Cancel the wake-up at ${when}`,
  cancelName: 'Cancel the wake-up',
  cancelled: 'Wake-up cancelled',
  woken: 'Woken with its note',
  wokenBranch: 'A branch started with its note',
  failed: 'Could not do it',
  /** The Done dialog: archiving cancels them. */
  leftover: (n: number) =>
    n === 1 ? '1 wake-up, cancelled when archived' : `${n} wake-ups, cancelled when archived`,
} as const;

/** What finds Pause all long-living in the palette. */
export const LONG_PALETTE_WORDS = 'long-living stop hold resume go on by itself nudge budget';

/** Long-living sessions (docs/long-living.md): the menus, New session and the mark on a card. */
export const LONG = {
  /** The switch with two names: in New session, on a session's page and in the list's filters. */
  type: 'Session type',
  name: 'Long-living',
  short: 'Short-living',
  /** One line under each: what a session of that type is. */
  shortAbout: 'For one piece of work: it stops when its turn ends and waits for you.',
  longAbout:
    'For days or weeks: it keeps a memory of its own and goes on by itself while it has steps left.',
  /** The type's button on the session's page. */
  typeIs: (type: string) => `Session type: ${type}`,
  markAbout: 'Long-living: it keeps a memory of its own, which comes back after every compaction',
  make: 'Make long-living…',
  title: (title: string) => `Make “${title}” long-living`,
  makeButton: 'Make long-living',
  about:
    'For work of days or weeks. What it is for in your words, what it learned and where the work stands come back to it after every compaction. While it has steps left it goes on by itself when you are not there, within the budget in Settings, Sessions. You read, change and pause all of it on its page.',
  purpose: 'What is it for?',
  purposeAbout: 'The job it keeps doing, in a sentence or two. You can write it later on its page.',
  before: (purpose: string) => `Its memory from before comes back as it was: “${purpose}”`,
  makeNote: 'Short-living now',
  made: (title: string) => `“${title}” is long-living`,
  makeShort: 'Make short-living',
  makeShortNote: 'Long-living now. Its memory is kept and no longer comes back to it',
  madeShort: (title: string) => `“${title}” is short-living`,
  keptAll: 'Its memory stays on its page.',
  undo: 'Undo',
  cancel: 'Cancel',
  failed: 'Could not change it',
  pause: 'Pause going on by itself',
  pauseNote: 'Nothing is typed into it and no wake-up of its own wakes it',
  goOn: 'Go on by itself',
  paused: (title: string) => `“${title}” is paused`,
  goesOn: (title: string) => `“${title}” goes on by itself`,
  pauseAll: 'Pause all long-living',
  goOnAll: 'Have all long-living go on',
  allPaused: 'All long-living sessions are paused',
  allGoOn: 'Long-living sessions go on by themselves',
  goOnShort: 'Go on',
} as const;

/**
 * What a session asked for itself, once its turn has ended (docs/sessions.md, "A session ends
 * itself"): the mark on its row and bar, the Scheduled block's line and its Cancel.
 */
export const SELF_CONTROL = {
  short: { sleep: 'Sleeps after this turn', archive: 'Archives after this turn' },
  line: {
    sleep: 'Goes to sleep once its turn has ended',
    archive: 'Archives itself once its turn has ended',
  },
  detail: (line: string, why: string | null) => (why ? `${line}: “${why}”.` : `${line}.`),
  note: 'A prompt you send first cancels it.',
  asked: (when: string) => `Asked for by this session ${when}`,
  cancel: { sleep: 'Cancel going to sleep', archive: 'Cancel archiving itself' },
  /** The small button beside the mark, on the row and the bar; its name is `cancel`'s. */
  cancelShort: 'Cancel',
  cancelled: { sleep: 'It stays awake', archive: 'It is not archived' },
  failed: 'Could not cancel it',
} as const;

/**
 * A session whose last message only promised work, with nothing after it (docs/sessions.md,
 * "Stopped before the end").
 */
export const STOPPED_EARLY = {
  /** The row's second line. */
  row: 'May have stopped before the end',
  /** The strip over the session and on its page; `why` on hover and in the row's tooltip. */
  line: 'This session may have stopped before the end.',
  why: 'Its last message says what it does next, and nothing came after it.',
  /** For a long-living session about to go on by itself: the row's end, and the strip's second sentence. */
  rowLong: 'goes on by itself',
  lineLong: 'It is long-living and goes on by itself, so you need not press anything.',
  /** The strip, for screen readers. */
  stripName: 'Stopped before the end',
  keepGoing: 'Keep going',
  /** The prompt Keep going sends, as the owner's own. */
  prompt: 'Continue from where you stopped',
  note: 'Sends “Continue from where you stopped”, as if you typed it',
  sent: 'Asked it to keep going',
  failed: 'Could not send the prompt',
  dismiss: 'Dismiss',
} as const;

/**
 * Carrying on after the Mac slept (docs/scheduling.md, "After the Mac slept"): the Scheduled
 * block's rows, a held one's words and its button.
 */
export const AFTER_SLEEP = {
  /** A typed one: "Carried on after the Mac slept, 09:11, cache warm". */
  carried: (at: string, how: string) => `Carried on after the Mac slept, ${at}, ${how}`,
  warm: 'cache warm',
  gone: 'cache expired',
  byYou: 'by you',
  /** A held one. */
  stopped: (at: string) => `Stopped when the Mac slept at ${at}.`,
  reads: (tokens: string, cost: string | null) =>
    `about ${tokens} tokens again${cost ? `, about ${cost} at list price` : ''}`,
  readsAll: 'its whole context again at full price',
  why: {
    'cache-gone': (reads: string) => `Its cache has expired: carrying on reads ${reads}.`,
    'wake-spend': (reads: string) =>
      `Carrying on reads ${reads}, more than a wake-up may spend (Settings, Scheduling).`,
    'carry-ons': () =>
      'Vitrine carried it on 3 times in the last 24 hours, the most it does by itself.',
    off: () => 'Scheduling is turned off (Settings, Scheduling).',
    'day-spend': () => 'Scheduled work reached its spend for today (Settings, Scheduling).',
    failed: () => 'The session daemon could not type the prompt.',
  } as Record<string, (reads: string) => string>,
  /** The held one's button, and what pressing it says. */
  carryOn: 'Carry on',
  carryOnNote: 'Types one prompt so it carries on from where it stopped, whatever the cache',
  /** The palette's entry for each session that has a held one. */
  paletteName: 'Carry on after the Mac slept',
  palette: (title: string) => `Carry on after the Mac slept: ${title}`,
  paletteWords: 'continue resume held stopped mid-response sleep slept wake mac',
  carriedOn: 'Carried on',
  failed: 'Could not carry it on',
} as const;

/**
 * The terminal on a phone (docs/web.md, "On a phone"): the key row over the on-screen keyboard
 * (features/terminal/key-row.tsx, lib/phone-keys.ts), its "more" sheet, and Fit to this phone. A
 * key's `label` is what its button shows; `name` is what a screen reader says.
 */
export const KEY_ROW = {
  /** The row, for a screen reader. */
  row: 'Terminal keys',
  esc: { label: 'Esc', name: 'Escape' },
  tab: { label: 'Tab', name: 'Tab' },
  /** Sticky: the next key typed goes with Ctrl. */
  ctrl: { label: 'Ctrl', name: 'Ctrl, for the next key' },
  up: { label: '↑', name: 'Up arrow' },
  down: { label: '↓', name: 'Down arrow' },
  left: { label: '←', name: 'Left arrow' },
  right: { label: '→', name: 'Right arrow' },
  enter: { label: 'Enter', name: 'Enter' },
  /** Opens the sheet of the other keys. */
  more: { label: '⋯', name: 'More keys' },
  moreTitle: 'More keys',
  ctrlC: { label: 'Ctrl+C', name: 'Ctrl+C: interrupt' },
  ctrlD: { label: 'Ctrl+D', name: 'Ctrl+D: end' },
  ctrlL: { label: 'Ctrl+L', name: 'Ctrl+L: clear the screen' },
  ctrlR: { label: 'Ctrl+R', name: 'Ctrl+R: search the history' },
  shiftTab: { label: 'Shift+Tab', name: 'Shift+Tab: switch the mode' },
  pageUp: { label: 'Page Up', name: 'Page Up' },
  pageDown: { label: 'Page Down', name: 'Page Down' },
  home: { label: 'Home', name: 'Home' },
  end: { label: 'End', name: 'End' },
  paste: { label: 'Paste', name: 'Paste from the clipboard' },
  /** The browser gave nothing to paste, or refused. */
  pasteRefused: 'Nothing to paste: the browser gave no text from the clipboard',
} as const;

/**
 * What can be done with a session by where it runs, and why not the rest (session-can.ts): the
 * same words in the chat's box, the list's row, the open session's bar, its page and the menus.
 */
export const CAN = {
  /** Starts an ended session again in Vitrine, with its conversation. */
  continueHere: 'Continue in Vitrine',
  continuing: 'Continuing in Vitrine…',
  continueNote: 'Starts it again here, in its folder, with its conversation',
  /** Not started: what failed, and the way to choose its folder and options. */
  continueFailed: 'Could not continue it in Vitrine',
  chooseHow: 'Choose how',
  /** Over the owner's threshold (Settings, Sessions): what the first message costs. */
  cost: (tokens: string) => `Its first message here reads all ${tokens} tokens again.`,
  /** The whole line: where it runs (whereFull), then what can be done here. */
  elsewhere: (where: string) =>
    `${where}. Here you can read it and answer its questions; write to it in its own terminal, or close it there to go on in Vitrine.`,
  /** A row's and a bar's: where (wherePhrase), when known, then the same in short. */
  elsewhereShort: (where: string | null) =>
    `${ELSEWHERE}${where ? `: ${where}` : ''} · read and answer here`,
  sleepingShort: 'Sleeping: a message wakes it',
  archivedShort: 'Archived: a message brings it back',
  ended: 'This session has ended. Continue in Vitrine starts it again here, to write to it.',
  endedOnly: 'This session has ended.',
  endedShort: 'Ended',
  archived: 'This session has ended and is archived: bring it back to continue it in Vitrine.',
  archivedFirst: 'Archived: bring it back first',
  noFolder: 'Its folder is not known, so it cannot start again here.',
  otherMachineShort: 'On another machine',
} as const;

/**
 * Fit to this phone: the session's terminal drawn at the phone's columns and rows until the phone
 * gives it back, its connection ends or the Mac's own viewer takes it (docs/remote.md).
 */
export const PHONE_FIT = {
  fit: 'Fit to this phone',
  back: 'Back to the Mac’s size',
  /** The quiet line while it holds. */
  fitted: 'Fitted to this phone: the Mac shows it narrow',
} as const;
