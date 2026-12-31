// The glossary's part for a session's tool calls as they happen: the Activity panel on the
// Sessions page and the live part of a session page's Activity row. Kept apart from glossary.ts
// because only the panel shows them, and it loads on demand. One label per concept, as there.
import type { BrowserAction, ToolCallState } from '@shared/types';
import { ACTIVITY } from './glossary';

export const PANEL = {
  title: ACTIVITY,
  toggle: 'Show or hide the activity',
  close: 'Close the activity',
  calls: 'Tool calls',
  browser: 'Browser',
  loading: 'Reading the transcript',
  none: 'No tool calls yet.',
  missing: 'No transcript of this session on the Mac.',
  noSession: 'This session has not started Claude yet.',
  cut: 'Earlier calls are left out.',
  ended: 'The session is not running.',
  input: 'Input',
  output: 'Result',
  noOutput: 'No output.',
  captures: 'Captures',
  pages: 'Pages',
  steps: 'Steps',
  noBrowser: 'No browser use in the calls read.',
  openCapture: (what: string) => `Open ${what} large`,
  capture: (n: number) => `Capture ${n}`,
  subagent: 'Subagent',
  images: (n: number) => (n === 1 ? '1 image' : `${n} images`),
  callCount: (n: number) => (n === 1 ? '1 call' : `${n} calls`),
  failedToLoad: 'The activity could not be read',
} as const;

/** A call's state, said with its mark. */
export const CALL_STATE: Record<ToolCallState, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  stopped: 'No result',
};

/** What a call did, as the first words of its line. */
export const VERB = {
  Bash: 'Ran',
  BashOutput: 'Read the output of',
  KillShell: 'Stopped',
  Edit: 'Edited',
  MultiEdit: 'Edited',
  Write: 'Wrote',
  NotebookEdit: 'Edited',
  Read: 'Read',
  LS: 'Listed',
  Grep: 'Searched for',
  Glob: 'Looked for files',
  WebSearch: 'Searched the web for',
  WebFetch: 'Fetched',
  Agent: 'Started a subagent:',
  Task: 'Started a subagent:',
  Skill: 'Used the skill',
  TodoWrite: 'Updated the plan',
  TaskCreate: 'Added a task:',
  TaskUpdate: 'Updated a task',
  TaskList: 'Read the task list',
  AskUserQuestion: 'Asked you',
  ExitPlanMode: 'Proposed a plan',
  ToolSearch: 'Loaded tools',
  SendMessage: 'Sent a message',
  Monitor: 'Watched',
  Workflow: 'Ran the workflow',
  TaskStop: 'Stopped',
  CronCreate: 'Scheduled',
  CronDelete: 'Cancelled a schedule',
  ScheduleWakeup: 'Scheduled a wakeup:',
  EnterPlanMode: 'Entered plan mode',
  EnterWorktree: 'Entered a worktree',
  ExitWorktree: 'Left the worktree',
} as const satisfies Record<string, string>;

/** A browser step in words: what it did, then on what. */
export const STEP: Record<BrowserAction, string> = {
  open: 'Opened',
  click: 'Clicked',
  type: 'Typed into',
  key: 'Pressed',
  screenshot: 'Took a screenshot',
  read: 'Read the page',
  script: 'Ran a script in the page',
  wait: 'Waited',
  close: 'Closed a page',
  command: 'Ran',
  other: 'Used the browser',
};

// ------------------------------------------------------------------ state
// What Claude Code keeps for a session (the State section at the top of the panel, and the marks
// on a session's row and terminal bar), in Claude Code's own words where it has them.

export const STATE = {
  title: 'State',
  section: 'What Claude Code keeps for this session',
  groups: {
    waiting: 'Waiting',
    goal: 'Goal',
    plan: 'Plan',
    tasks: 'Tasks',
    background: 'Background',
    scheduled: 'Scheduled',
    modes: 'Mode',
    context: 'Context',
    environment: 'Environment',
  },
  // Goal
  condition: 'Condition',
  setAt: 'Set',
  endedAt: 'Ended',
  reason: 'Latest verdict',
  turns: (n: number) => (n === 1 ? '1 turn' : `${n} turns`),
  tokens: (n: string) => `${n} tokens`,
  spent: 'Spent',
  runningFor: (d: string) => `for ${d}`,
  // Plan
  planMode: 'Plan mode on',
  planFile: 'Plan file',
  noPlanText: 'The plan is not written yet.',
  // Tasks
  tasksDone: (done: number, total: number) => `${done} of ${total} done`,
  // Mode
  permission: 'Permission mode',
  model: 'Model',
  effort: 'Effort',
  fast: 'Fast mode',
  fastOn: 'On',
  outputStyle: 'Output style',
  // Context
  inContext: 'In context',
  ofWindow: (pct: number, window: string) => `${pct}% of ${window}`,
  compactions: (n: number, cut: boolean) =>
    `${cut ? 'at least ' : ''}${n === 1 ? '1 compaction' : `${n} compactions`}`,
  lastCompaction: 'Last compaction',
  compacted: (trigger: string | null, before: string | null, after: string | null) =>
    [
      trigger === 'auto' ? 'Automatic' : trigger === 'manual' ? '/compact' : null,
      before && after ? `${before} → ${after}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
  checkpoints: 'Rewind points',
  cost: 'Cost',
  lines: (added: number, removed: number) => `+${added} −${removed} lines`,
  // Background
  backgroundCount: (parts: string[]) => `${parts.join(', ')} running`,
  backgroundEnded: 'Ended',
  // Scheduled
  next: (when: string) => `next ${when}`,
  lastFired: (when: string) => `last ran ${when}`,
  recurring: 'Recurring',
  once: 'Once',
  scheduledCount: (n: number) => (n === 1 ? '1 scheduled' : `${n} scheduled`),
  // Waiting
  queued: 'Queued',
  queuedCount: (n: number) => (n === 1 ? '1 prompt queued' : `${n} prompts queued`),
  // Environment
  cwd: 'Folder',
  worktree: 'Worktree',
  addedDirs: 'Added folders',
  name: 'Name',
  mcpUsed: 'MCP servers used',
  mcpFailed: 'Failed to connect',
  mcpNeedsAuth: 'Needs a login',
  mcpCount: (n: number, failed: number) =>
    `${n === 1 ? '1 MCP server' : `${n} MCP servers`}${failed > 0 ? `, ${failed} failed` : ''}`,
  skills: 'Skills used',
  memory: 'Memory files',
  team: 'Team',
  version: 'Claude Code',
} as const;

/** Permission modes as Claude Code names them; any other value is shown as written. */
export const PERMISSION_MODE: Record<string, string> = {
  default: 'Manual',
  acceptEdits: 'Accept edits',
  plan: 'Plan mode',
  auto: 'Auto',
  dontAsk: 'Don’t ask',
  bypassPermissions: 'Bypass permissions',
};

export const GOAL_STATE = {
  active: 'Active',
  met: 'Achieved',
  cleared: 'Cleared',
  failed: 'Failed',
} as const;

export const PLAN_STATE = {
  drafting: 'Planning',
  proposed: 'Waiting for approval',
  approved: 'Approved',
  rejected: 'Not approved',
} as const;

export const BACKGROUND_KIND = {
  command: { one: 'command', many: 'commands' },
  monitor: { one: 'monitor', many: 'monitors' },
  workflow: { one: 'workflow', many: 'workflows' },
  subagent: { one: 'subagent', many: 'subagents' },
  teammate: { one: 'teammate', many: 'teammates' },
} as const;

export const BACKGROUND_STATE = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
} as const;

export const SCHEDULE_KIND = { cron: 'Scheduled prompt', wakeup: 'Wakeup' } as const;

/** What Claude Code waits on, from its live session file. */
export const WAITING_FOR: Record<string, string> = {
  'permission prompt': 'Waiting for permission',
  'dialog open': 'A Claude Code dialog is open',
  'input needed': 'Claude Code is waiting for your input',
  'sandbox request': 'A sandboxed command needs network access',
};

/** The marks on a session's row and terminal bar. */
export const STATE_MARK = {
  goal: (condition: string) => `Goal: ${condition}`,
  plan: 'Plan mode on',
  mode: (mode: string) => PERMISSION_MODE[mode] ?? mode,
  scheduled: (n: number, next: string | null) =>
    `${STATE.scheduledCount(n)}${next ? `, next at ${next}` : ''}`,
  background: (n: number) =>
    n === 1 ? '1 task in the background' : `${n} tasks in the background`,
} as const;

/**
 * Self-compaction (docs/compaction.md): a compaction, a compaction Claude asked for and a reminder
 * as entries among the tool calls, and their lines in the State's Context group.
 */
export const COMPACT = {
  compacted: {
    claude: 'Compacted by Claude',
    person: 'Compacted with /compact',
    asked: 'Compacted with /compact, as Claude asked',
    auto: 'Compacted by Claude Code',
  },
  /** Who started it, after the time in the Context group. */
  by: {
    claude: 'by Claude, through vitrine compact',
    person: 'with /compact',
    auto: 'Automatic',
  },
  request: {
    waiting: 'Compaction scheduled',
    compacting: 'Compacting',
    failed: 'Compaction not done',
    cancelled: 'Compaction cancelled',
    asked: 'Claude asked for /compact',
  },
  waitsForTurn: 'once the turn ends',
  typed: '/compact typed',
  continued: 'continued from the handoff',
  reminded: 'Reminded to compact',
  remindedLate: "Reminded to compact: Claude Code's own compaction is near",
  ofWindow: (pct: number, window: string) => `${pct}% of ${window}`,
  sizes: (before: string, after: string) => `${before} → ${after}`,
  handoff: 'Handoff',
  /** The Context group. */
  autoLabel: 'Compacts by itself',
  autoAt: (at: string, window: string) => `at about ${at} of ${window}`,
  autoOff: 'Off',
  remindersLabel: 'Reminders',
  remindFrom: (pct: number, tokens: string | null) => `from ${pct}%${tokens ? ` (${tokens})` : ''}`,
  remindersSent: (n: number) => (n === 1 ? '1 sent' : `${n} sent`),
  remindedLast: (when: string) => `last ${when}`,
  remindersOff: 'Off',
  handoffLabel: 'Handoff',
  handoffOnPage: "On the session's page",
  scheduledLabel: 'Compaction',
  scheduled: 'scheduled',
} as const;

/** A permission prompt accepted by itself (Settings, Permission prompts), among the calls. */
/** "Accept prompts by itself" switched on or off: by whom, from where (docs/chat.md). */
export const SWITCHED = {
  title: (on: boolean) => `Accept prompts by itself: ${on ? 'switched on' : 'switched off'}`,
  via: {
    row: 'from its row’s menu',
    bar: 'from the terminal bar’s menu',
    palette: 'from the palette',
    key: 'by a key',
  } as Record<string, string>,
  page: 'from the page',
  request: 'by a request without a page (a script or a command)',
} as const;

export const ACCEPTED = {
  title: 'Accepted by itself',
  rule: {
    edits: 'file edits',
    commands: 'commands',
    everything: 'everything',
  } as Record<string, string>,
} as const;

/** What Vitrine refused it by itself (docs/chat.md). */
export const REFUSED = {
  title: { 'never-run': 'Refused: never run', away: 'Declined while you were away' },
  line: (line: string) => `on your list as “${line}”`,
} as const;

/** What a session sent to this one by command (docs/sessions.md, "Sent by command"). */
export const SENT = {
  self: 'This session itself',
  /** A session whose title is not known. */
  another: 'Another session',
  prompt: (who: string) => `${who} sent a prompt`,
  first: (who: string) => `${who} started it with a prompt`,
  started: (who: string) => `${who} started it`,
  answer: (who: string) => `${who} sent an answer to its question`,
  stopped: (who: string) => `${who} stopped it`,
  archived: (who: string) => `${who} archived it`,
  renamed: (who: string) => `${who} renamed it`,
  woke: (who: string) => `${who} woke it`,
  broughtBack: (who: string) => `${who} brought it back`,
  /** The names of the keys; a typed character is counted, never named. */
  keys: (who: string, keys: string) => `${who} pressed ${keys}`,
  byCommand: 'by a command',
  /** The link to the page of the session that sent it. */
  open: 'Sender',
} as const;
