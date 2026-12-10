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
  missing: 'No transcript of this session on this machine.',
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
