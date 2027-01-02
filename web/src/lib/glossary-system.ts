// The glossary's part for what sessions ask the desktop app to do on this computer (To do, the
// needs-you panel, Settings' Desktop app). What an ask or a rule is in words is shared with the
// command and the desktop app: src/shared/system-words.ts.

export const SYSTEM_ASKS = {
  /** To do's section. */
  section: 'Asks to open something here',
  /** To do's section for the actions sessions propose. */
  proposed: 'Proposed actions',
  /** The kind of wait, on the home pane. */
  what: 'Open here',
  whatProposed: 'Proposed action',
  /** In a session's Activity. */
  asked: 'Asked to open something here',
  /** The session's own line, never Vitrine's word. */
  why: 'The session says:',
  /** Of a saved action that is a script. */
  shell: 'This script runs shell commands.',
  once: 'Allow once',
  session: 'Allow in this session',
  project: 'Allow in this project',
  deny: 'Don’t allow',
  /** A rule covers it already. */
  open: 'Open',
  ready: 'Allowed already. It waits because this session had something opened a moment ago.',
  /** The same for a saved action. */
  run: 'Run',
  readyToRun:
    'Allowed already. It waits because this session had several run a moment ago, or you were away.',
  /** What the two that remember would allow: "open addresses on localhost:5173". */
  reach: (what: string) =>
    `Allowed in this session or project, it may ${what} without asking, until you remove that in Settings or it goes 30 days unused.`,
  appClosed: 'The desktop app is not open: what you allow is done once it is.',
  /** An action a session wrote: nothing runs at Save. */
  save: 'Save',
  dismiss: 'Dismiss',
  savesOnly:
    'Save runs nothing. Read all of it first: once you run it, it can do whatever you can on this computer. It is then in Settings, Desktop app, Actions, for you alone, until you let sessions ask for it there.',
  inputs: (inputs: string) => `Asks for: ${inputs}`,
  failed: 'Could not answer it',
  said: { allowed: 'Allowed', denied: 'Not allowed', saved: 'Saved', dismissed: 'Dismissed' },
} as const;

export const SYSTEM_RULES = {
  title: 'What sessions may do here',
  about:
    'What you let a session open on this computer without asking you each time. A line goes by itself after 30 days unused.',
  empty: 'Nothing: sessions ask you each time.',
  remove: 'Remove',
  removeLabel: (rule: string) => `Remove: ${rule}`,
  removed: 'Removed: they ask you again',
  failed: 'Could not remove it',
  /** The checkout whose sessions it is for. */
  where: (root: string) => `In ${root}`,
  made: (when: string) => `allowed ${when}`,
  used: (n: number, when: string | null) =>
    n === 0 || !when ? 'not used yet' : `used ${n} ${n === 1 ? 'time' : 'times'}, last ${when}`,
  record: 'What sessions asked for',
  noRecord: 'No session asked for anything yet.',
  /** Who decided, in the record. */
  by: {
    owner: 'decided by you',
    rule: 'let through by what you allow',
    vitrine: 'before you were asked',
  },
} as const;
