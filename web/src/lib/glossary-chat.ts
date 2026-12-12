// The glossary's part for the chat view: a session's conversation as a chat, its prompt box and
// the cards for what Claude Code asks the owner. Loaded with the view (on demand), so the board's
// first load does not carry it. One label per concept, taken from here; a tool call's verb comes
// from glossary-activity.ts (VERB), as the Activity panel says it.

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const CHAT = {
  /** The two views of a session, and the switch between them. */
  chat: 'Chat',
  terminal: 'Terminal',
  views: 'Chat or terminal',
  switchKey: 'T',
  /** The same switch in a session's menus (its row's and its bar's). */
  showChat: 'Show the chat',
  showTerminal: 'Show the terminal',
  conversation: 'Conversation',
  conversationNote: 'What the session said, from its transcript',
  show: 'Show',
  hide: 'Hide',
  reading: 'Reading the conversation…',
  missing: 'No transcript yet: the conversation shows once Claude Code writes one.',
  empty: 'Nothing said yet.',
  earlier: 'Earlier messages',
  readingEarlier: 'Reading earlier messages…',
  start: 'Start of the transcript',
  readFailed: 'Could not read the conversation',
  /** Claude at work: a turn runs. */
  working: 'Working',
  workingOn: (what: string) => `Working · ${what}`,
  /** The lines Claude Code draws while it writes, before the transcript has them. */
  writing: 'Writing',
  /** No line has come from the hooks: the view follows the transcript alone. */
  noLines:
    'Replies show a block at a time. With Vitrine’s hooks installed (vitrine hooks install) they show line by line as Claude writes.',
  you: 'You',
  claude: 'Claude',
  images: (n: number) => plural(n, 'image', 'images'),
  image: (n: number) => `Image ${n}`,
  openImage: (n: number) => `Open image ${n}`,
  cut: 'Cut here: the text is longer.',
  jumpToEnd: 'Jump to the end',
  /** Quiet lines between messages. */
  note: {
    compact: (tokens: string | null) =>
      tokens
        ? `Conversation compacted (${Number(tokens).toLocaleString()} tokens after)`
        : 'Conversation compacted',
    clear: 'Conversation cleared (/clear). What came before is in the previous session.',
    mode: (mode: string) => `Mode: ${mode}`,
    model: (model: string) => `Model: ${model}`,
    interrupt: 'Interrupted',
  },
  /** A tool call, opened. */
  call: {
    command: 'Command',
    output: 'Output',
    /** What a block's Copy copies, for a screen reader. */
    copies: {
      command: 'the command',
      output: 'the output',
      input: 'the input',
      text: 'the text written',
      task: 'the task',
      lines: 'the lines read',
    },
    noOutput: 'No output',
    showAll: (n: number) => `Show all ${n} lines`,
    showLess: 'Show less',
    lines: (from: number, count: number | null) =>
      count === null ? `from line ${from}` : `lines ${from} to ${from + count - 1}`,
    added: (n: number) => `+${n}`,
    removed: (n: number) => `−${n}`,
    changes: (added: number, removed: number) => `${added} added, ${removed} removed`,
    background: 'In the background',
    steps: 'Its steps',
    readingSteps: 'Reading its steps…',
    noSteps: 'No steps yet.',
    task: 'Task given',
    input: 'Input',
    plan: 'Plan',
    fileText: 'Text written',
    notAnswered: 'Not answered yet',
    answered: 'Answer',
    open: (what: string) => `Show details: ${what}`,
  },
  todo: {
    completed: 'Done',
    in_progress: 'In progress',
    pending: 'To do',
  } as Record<string, string>,
} as const;

export const BOX = {
  label: 'Message Claude',
  placeholder: 'Message Claude…',
  placeholderBusy: 'Claude works: a message now waits its turn',
  placeholderAsleep: 'Sleeping: sending wakes it',
  send: 'Send',
  /** Esc, as in the terminal: stops what Claude is doing. "Stop" is the session's own. */
  interrupt: 'Interrupt',
  interruptHint: 'Esc, as in the terminal',
  keys: 'Enter sends · Shift+Enter adds a line · ↑ earlier prompts',
  sending: 'Sending…',
  waking: 'Waking the session…',
  sent: 'Sent',
  queued: 'Waits its turn: sent while Claude worked',
  failed: 'Not sent',
  retry: 'Send again',
  dismiss: 'Dismiss',
  notHosted:
    'Vitrine does not run this session, so it cannot type into it. Write in its own terminal; questions and permissions can be answered here.',
  noDaemon: 'The session daemon is not running: nothing can be sent.',
  waiting: 'Claude waits on a dialog: answer it first.',
  draft: (text: string) =>
    `The terminal’s own input holds unsent text (“${text}”). Sending from here adds yours to it.`,
  /** Takes that text into this box, out of the terminal's. */
  moveHere: 'Move it here',
  moveFailed: 'Could not move it here',
  /** An interrupt before Claude answered: the message is back, as the terminal puts it back. */
  restored:
    'Interrupted before Claude answered: your message is back here, to change or send again.',
  sendFailed: 'Could not send',
  interruptFailed: 'Could not interrupt',
} as const;

/** Where an "always" choice is saved (a permission update's destination). */
const SAVED_IN: Record<string, string> = {
  session: 'for this session only',
  localSettings: 'saved in this project, for you (.claude/settings.local.json)',
  projectSettings: 'saved in this project, for everyone (.claude/settings.json)',
  userSettings: 'saved for all your projects (~/.claude/settings.json)',
};

/** A mode in words, as Claude Code names it in its status bar. */
export const MODE_WORDS: Record<string, string> = {
  default: 'ask before edits',
  manual: 'ask before edits',
  acceptEdits: 'accept edits',
  auto: 'auto mode',
  plan: 'plan mode',
  dontAsk: 'only what is allowed',
  bypassPermissions: 'bypass permissions',
};

/** What a tool asks to do, as the card's first line. */
const ASKS: Record<string, string> = {
  Bash: 'Claude wants to run a command',
  Edit: 'Claude wants to edit a file',
  MultiEdit: 'Claude wants to edit a file',
  Write: 'Claude wants to write a file',
  NotebookEdit: 'Claude wants to edit a notebook',
  Read: 'Claude wants to read a file',
  WebFetch: 'Claude wants to fetch a page',
  WebSearch: 'Claude wants to search the web',
};

/** The cards for what Claude Code asks the owner (a held PermissionRequest). */
export const CARD = {
  asks: (tool: string) => ASKS[tool] ?? `Claude wants to use ${tool}`,
  questions: (n: number) => (n === 1 ? 'Claude asks you' : `Claude asks you ${n} questions`),
  plan: 'Claude has a plan for you to approve',
  allowOnce: 'Allow once',
  always: {
    rules: (rules: string[], behavior: string | null) =>
      `${behavior === 'deny' ? 'Always deny' : behavior === 'ask' ? 'Always ask for' : 'Always allow'} ${rules.join(', ')}`,
    directories: (dirs: string[]) => `Allow access to ${dirs.join(', ')}`,
    mode: (mode: string | null) => `Switch to ${MODE_WORDS[mode ?? ''] ?? mode ?? 'another mode'}`,
    other: (type: string) => `Apply ${type}`,
  },
  savedIn: (destination: string | null) =>
    SAVED_IN[destination ?? ''] ?? (destination ? `saved in ${destination}` : ''),
  deny: 'Deny',
  denyWith: 'Deny…',
  reason: 'Optional: Claude reads it',
  reasonLabel: 'Why you deny it',
  cancel: 'Cancel',
  other: 'Other',
  otherLabel: (question: string) => `Your own answer to: ${question}`,
  otherPlaceholder: 'Your own answer',
  multi: 'Choose any',
  send: 'Send answers',
  approve: 'Approve',
  thenMode: 'Then',
  approveInto: (mode: string) => `Approve, then ${MODE_WORDS[mode] ?? mode}`,
  keepPlanning: 'Keep planning…',
  change: 'What to change',
  changePlaceholder: 'Claude reads it and plans again',
  sendBack: 'Keep planning',
  terminalToo: 'The terminal shows the same question; the first answer counts.',
  until: (time: string) => `Answer by ${time}, or in the terminal`,
  failed: 'Could not answer',
  gone: 'Already answered in the terminal.',
  /** A request that went without an answer here. */
  ended: {
    auto: 'Accepted by itself',
    answered: 'Answered here',
    elsewhere: 'Answered in the terminal',
    expired: 'No answer in time: the terminal still asks',
    lost: 'Vitrine restarted: answer in the terminal',
  },
  answer: {
    allow: 'Allowed once',
    always: 'Always allowed',
    deny: 'Denied',
    answers: 'Answered',
    approve: (mode: string) => `Plan approved, ${MODE_WORDS[mode] ?? mode}`,
    keepPlanning: 'Sent back to planning',
  },
  /** Accepted by itself after a wait (Settings, Permission prompts). */
  auto: {
    in: (seconds: number) =>
      seconds > 0 ? `Accepted by itself in ${seconds} s` : 'Being accepted by itself…',
    rule: {
      edits: 'file edits and new files are accepted by themselves',
      commands: 'commands are accepted by themselves',
      everything: 'every prompt is accepted by itself',
    } as Record<string, string>,
    now: 'Accept now',
    keep: 'Don’t accept',
    kept: 'This one waits for you.',
    never: (what: string) => `Not accepted by itself: it ${what}.`,
  },
  /** The request this page showed is gone without an answer: Vitrine restarted meanwhile. */
  lost: 'Vitrine restarted while this waited: answer it in the terminal.',
  openTerminal: 'Open the terminal',
} as const;
