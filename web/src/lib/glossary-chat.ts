// The glossary's part for the chat view: a session's conversation as a chat, its prompt box and
// the cards for what Claude Code asks the owner. Loaded with the view (on demand), so the board's
// first load does not carry it. One label per concept, taken from here; a tool call's verb comes
// from glossary-activity.ts (VERB), as the Activity panel says it.
import { refusedWords } from '@shared/refusal';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A tool call by its kind, one and several (ChatTool), in a folded run's name. */
const FOLD_KINDS: Record<string, readonly [string, string]> = {
  bash: ['command', 'commands'],
  edit: ['edit', 'edits'],
  write: ['file written', 'files written'],
  read: ['read', 'reads'],
  search: ['search', 'searches'],
  fetch: ['page fetched', 'pages fetched'],
  agent: ['subagent', 'subagents'],
  tasks: ['task update', 'task updates'],
};
const FOLD_OTHER: readonly [string, string] = ['other step', 'other steps'];

export const CHAT = {
  /** The two views of a session, and the switch between them. */
  chat: 'Chat',
  terminal: 'Terminal',
  views: 'Chat or terminal',
  switchKey: 'T',
  /** The third view: the session's own page, what it did (docs/web.md, "A session's three views"). */
  overview: 'Overview',
  overviewKey: 'V',
  /** The bar's switch between the three, by its accessible name ("chat or terminal" stays in it). */
  allViews: 'Overview, chat or terminal',
  /** The same switch for a session that has no terminal (it runs through the Agent SDK). */
  viewsNoTerminal: 'Overview or chat',
  /** The same switch in a session's menus (its row's and its bar's). */
  showChat: 'Show the chat',
  showTerminal: 'Show the terminal',
  conversation: 'Conversation',
  /** The rows of the conversation, one Tab stop with the arrows inside. */
  rows: 'Messages and tool calls',
  conversationNote: 'What the session said, from its transcript',
  reading: 'Reading the conversation…',
  missing: 'No transcript yet: the conversation shows once Claude Code writes one.',
  empty: 'Nothing said yet.',
  /** Claude Code's folder trust dialog, in place of the empty conversation (TERMINAL.asksTrust). */
  trust: {
    title: 'Claude Code asks whether to trust this folder',
    why: 'You answer it in the terminal. The conversation starts here after that.',
  },
  /** A session Vitrine runs, nothing said yet: where to write. */
  emptyHere: 'Nothing said yet. Write to Claude in the box below; the conversation shows here.',
  /**
   * In a branch, between what was copied and its own messages, before the title of the session it
   * was copied from (its name while Vitrine does not have it: THREADS.unknown).
   */
  branchedHere: 'Branched here from',
  /** The same where a wake-up of the original's own made the branch. */
  wokenHere: 'Woken here as a branch of',
  earlier: 'Earlier messages',
  readingEarlier: 'Reading earlier messages…',
  start: 'Start of the transcript',
  readFailed: 'Could not read the conversation',
  /** Claude at work: a turn runs. */
  working: 'Working',
  workingOn: (what: string) => `Working · ${what}`,
  /** The lines Claude Code draws while it writes, before the transcript has them. */
  writing: 'Writing',
  you: 'You',
  /** A prompt Vitrine typed for the session's own wake-up (docs/scheduling.md), not the owner's. */
  wakeUp: (asked: string, due: string) => `Its own wake-up, asked for at ${asked}, due ${due}`,
  /** One Vitrine made after a plan limit stopped the session, neither its own nor the owner's. */
  limitCarryOn: (at: string) => `Vitrine, after the plan limit that stopped it at ${at} reset`,
  /** A prompt Vitrine typed after the Mac slept mid-response (docs/scheduling.md), not the owner's. */
  carryOn: (at: string) => `Vitrine, after the Mac slept mid-response at ${at}`,
  /** A prompt a session sent by command (docs/sessions.md), not the owner's; its title follows. */
  sentBy: 'Sent by the session',
  sentByName: 'Sent by',
  sentBySelf: 'Sent by this session itself',
  sentByAnother: 'Sent by another session',
  /** The mark on the owner's own message: where they wrote it, and when (docs/sent-from.md). */
  sentFrom: (place: string, at: string | null) => `Sent from ${place}${at ? `, ${at}` : ''}`,
  claude: 'Claude',
  images: (n: number) => plural(n, 'image', 'images'),
  image: (n: number) => `Image ${n}`,
  openImage: (n: number) => `Open image ${n}`,
  cut: 'Cut here: the text is longer.',
  jumpToEnd: 'Jump to the end',
  /** Beside it, and the keys [ and ]: to the prompt before or after what is in view. */
  prevPrompt: 'Previous prompt',
  nextPrompt: 'Next prompt',
  /**
   * A screen of Claude Code's own in the session's terminal (a slash command's panel, a dialog no
   * card holds), which the chat cannot draw.
   */
  screen: {
    named: (name: string) => `“${name}” is open in the terminal`,
    unnamed: 'Claude Code shows a screen of its own in the terminal',
    asks: 'Claude Code asks you something in the terminal',
    why: 'The chat cannot show it. Answer it in the terminal, or close it there.',
    whyAsks: 'The chat cannot show it: answer it in the terminal.',
    keys: (keys: string) => `Its keys in the terminal: ${keys}`,
    open: 'Open the terminal',
    close: 'Close it (Esc)',
    closeHint:
      'Sends Esc to the terminal, which leaves it without choosing anything (Esc in the box does the same)',
    closeFailed: 'Could not close it',
    held: 'What you write here waits in this box until it closes.',
    /** Shown above the terminal while the page shows it for a command sent from the chat. */
    opened: (what: string | null, auto: boolean) =>
      `Shown for ${what ?? 'Claude Code’s screen'}${auto ? ', sent from the chat' : ''}. The chat comes back once it closes.`,
    back: 'Back to the chat',
  },
  /** Finished tool calls in a row, in one line that opens to them (lib/call-fold.ts). */
  fold: {
    calls: (n: number) => plural(n, 'call', 'calls'),
    files: (n: number) => plural(n, 'file', 'files'),
    /** The line's name and tooltip: how many of each kind. */
    label: (n: number, kinds: string) => `${plural(n, 'call', 'calls')}: ${kinds}`,
    kinds: (tool: string, n: number) => {
      const [one, many] = FOLD_KINDS[tool] ?? FOLD_OTHER;
      return plural(n, one, many);
    },
  },
  /** The lines above the box: what runs for the session now. */
  strips: {
    label: 'Running now',
    background: (n: number, what: string) => `${n} in the background: ${what}`,
    subagents: (n: number, what: string) =>
      `${n === 1 ? 'A subagent works' : `${n} subagents work`}: ${what}`,
    /** On a phone, after the state on its one line: the count and the first one's task. */
    subagentsShort: (n: number, first: string) =>
      `${plural(n, 'subagent', 'subagents')}${first ? `: ${first}` : ''}`,
    goal: (condition: string) => `Goal: ${condition}`,
  },
  /** Find in the conversation: the whole transcript, read back from its end. */
  find: {
    action: 'Find in the conversation',
    placeholder: 'Find in the conversation…',
    close: 'Close find',
    results: 'Found',
    reading: 'Reading back…',
    none: 'Not found.',
    count: (n: number, more: boolean) =>
      `${n === 0 ? 'None' : n} found${more ? ' so far' : ''}, newest first`,
    earlier: 'Find earlier',
    stillReading: (mb: number) => `Read ${mb} MB back: not to the start yet.`,
    failed: 'Could not search the conversation',
    kind: { prompt: 'You', text: 'Claude', call: 'Call', output: 'Output' } as Record<
      string,
      string
    >,
    around: 'Around it, earlier in the transcript',
    readingAround: 'Reading around it…',
    show: 'Show in the conversation',
    hint: 'Enter finds · ↑ ↓ choose · Esc closes',
  },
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
    /** Where messages were that the owner went back over with Claude Code's /rewind. */
    rewound: (count: string | null) =>
      count === '1'
        ? '1 earlier message was rewound'
        : count
          ? `${Number(count).toLocaleString()} earlier messages were rewound`
          : 'Earlier messages were rewound',
    /** After a limit's line of a session through the Agent SDK. */
    resets: (when: string) => `resets ${when}`,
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
      diff: 'the changes',
    },
    noOutput: 'No output',
    showAll: (n: number) => `Show all ${n} lines`,
    showLess: 'Show less',
    /** Under a diff's first lines: how many more it has. */
    showMore: (n: number) => `Show ${n} more`,
    /** At a call's line: the lines read or written, a test run's count. */
    lineCount: (n: number) => plural(n, 'line', 'lines'),
    passed: (n: number) => `${n} pass`,
    failed: (n: number) => `${n} fail`,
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
    /** What Claude Code added to a result for Claude (a memory's age), set apart from it. */
    reminder: (text: string) => `Claude Code’s note to Claude: ${text}`,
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
  /** At a desk, where there is room to say what the box offers. */
  placeholderDesk: 'Message Claude: / for commands, @ for files',
  placeholderBusy: 'Claude works: a message now waits its turn',
  placeholderAsleep: 'Sleeping: sending wakes it',
  send: 'Send',
  /** While Claude works, for a session through the Agent SDK: beside Send, which waits its turn. */
  sendNow: 'Send now',
  sendNowHint: 'Interrupts what Claude does: it reads this at once',
  sendNowEmpty: 'Nothing to send: write a message first.',
  /** Esc, as in the terminal: stops what Claude is doing. "Stop" is the session's own. */
  interrupt: 'Interrupt',
  interruptHint: 'Esc, as in the terminal',
  keys: 'Enter sends · Shift+Enter adds a line · ↑ earlier prompts · @ a file · / a command',
  /** The same while a card waits and nothing is written: the key presses the card's main button. */
  keysCard: (key: string, action: string) => `${key} presses ${action} while nothing is written`,
  /** The same for a command that runs outside the sandbox, which the key never allows. */
  clickCard: (key: string, action: string) =>
    `Click ${action}: ${key} does not allow a command outside the sandbox`,
  sending: 'Sending…',
  /** Under the prompt a session was started with, until Claude works on it. */
  starting: 'Starting',
  stopped: 'the session stopped before Claude read it',
  waking: 'Waking the session…',
  sent: 'Sent',
  queued: 'Waits its turn: sent while Claude worked',
  failed: 'Not sent',
  retry: 'Send again',
  dismiss: 'Dismiss',
  noDaemon: 'The session daemon is not running: nothing can be sent.',
  waiting: 'Claude waits on a dialog: answer it first.',
  /** Claude Code's folder trust dialog (CHAT.trust): the box is off until it is answered. */
  placeholderTrust: 'Waits for your answer in the terminal',
  trust: 'Claude Code asks whether to trust this folder: answer it in the terminal first.',
  /** A screen of Claude Code's own shows in the terminal (CHAT.screen): the box holds the text. */
  placeholderHeld: 'A screen is open in the terminal: what you write waits here',
  notSent: 'Not sent: your message stays here until the screen in the terminal closes.',
  /** Claude Code's one input box holds unsent text: a prompt from any page is added to it. */
  draft: (text: string) =>
    `The terminal’s input box already holds unsent text (“${text}”). What you send is added to it, and both are sent together.`,
  /** An interrupt before Claude answered: the message is back, as the terminal puts it back. */
  restored:
    'Interrupted before Claude answered: your message is back here, to change or send again.',
  /** A waiting message taken back with Withdraw (QUEUE): it is here again. */
  withdrawn: 'Taken back before Claude read it: your message is here, to change or send again.',
  /** An earlier session's prompt taken from an empty chat's lines. */
  taken: 'An earlier session was started with this: change it, or send it.',
  sendFailed: 'Could not send',
  /** Another device changed this session's draft while a text is being written here. */
  elsewhere: {
    changed: 'Changed on another device.',
    use: 'Use that text',
    /** It was sent or cleared there. */
    gone: 'Sent or cleared on another device.',
    empty: 'Clear it here too',
    keep: 'Keep this text',
  },
  /** Files attached in the box, sent as @path. */
  attach: {
    action: 'Attach a file',
    hint: 'Images, PDFs and text files up to 10 MB; or paste or drop one here',
    /** On a phone, which has nothing to drop. */
    hintPhone: 'Images, PDFs and text files up to 10 MB',
    /** The same where images go to Claude as images (a session through the Agent SDK). */
    hintImages: 'Images up to 3.75 MB, PDFs and text files up to 10 MB; or paste or drop one here',
    /** Its own entry of the "+" sheet on a phone, there. */
    addImage: 'Attach an image',
    imageHint: 'PNG, JPEG, HEIC, GIF or WebP, up to 3.75 MB each and 10 to a message',
    fileHint: 'PDFs and text files up to 10 MB: Claude reads them by their path',
    /** In the desktop app alone. */
    window: 'Attach a picture of a window',
    windowHint: 'You choose the window, and nothing is sent until you send the message',
    windowFailed: 'No picture taken',
    remove: (name: string) => `Remove ${name}`,
    /** The bar of a file on its way, and the share sent beside it; all sent, the server keeps it. */
    sending: (name: string) => `Attaching ${name}`,
    share: (percent: number, size: string) =>
      percent < 100 ? `${percent}% of ${size}` : 'Attaching…',
    failed: 'Not attached',
    again: 'Try again',
    againFor: (name: string) => `Try again: ${name}`,
    tooBig: 'Larger than 10 MB',
    drop: 'Drop to attach',
    /** At the box while a file is dragged over the window: whose message it goes into. */
    dropTo: (title: string) => `Drop to attach to ${title}`,
    /** A file let go on a session's card, which stays closed. */
    attachingTo: (title: string) => `Attaching to ${title}…`,
    attachedTo: (title: string) => `Attached to ${title}`,
    notAttachedTo: (title: string) => `Not attached to ${title}`,
    notUndone: (title: string) => `Still attached to ${title}`,
    /** Undo, once the message went or was changed. */
    goneFrom: (title: string) => `No longer in the message to ${title}`,
    refused: 'The server did not keep it',
    /** What the desktop app made of files dropped on the box, and the button that changes it. */
    droppedPath: (n: number) => (n === 1 ? 'Added as its path' : `Added as ${n} paths`),
    droppedCopy: (n: number) => (n === 1 ? 'Attached as a copy' : `Attached as ${n} copies`),
    makeCopy: (n: number) => (n === 1 ? 'Attach a copy' : 'Attach copies'),
    makePath: (n: number) => (n === 1 ? 'Use its path' : 'Use their paths'),
    file: (name: string) => `Attached: ${name}`,
    image: (name: string) => `Attached image ${name}`,
    list: 'Attached to this message',
    /** A sent message's attachments, in the conversation. */
    sent: 'Attached files',
  },
  /** The box's menus: a file after @, a slash command at the start. */
  menu: {
    files: 'Files and folders',
    commands: 'Commands and skills',
    noFiles: 'No file or folder starts so here.',
    /** A command in no list, typed by hand: still sent as typed. */
    unknownCommand: 'Not in the list: Enter sends it to Claude Code as typed.',
    /** A command that, typed alone, opens a screen of its own in the terminal. */
    screen: 'Opens in the terminal',
    reading: 'Reading…',
    folder: 'Folder',
    /** The / menu's two groups, the session's skills first. */
    groups: { skill: 'This session’s skills', command: 'Claude Code’s commands' },
    hint: '↑ ↓ choose · Enter or Tab puts it in · Esc closes',
  },
  interruptFailed: 'Could not interrupt',
  /** The row on a phone (lib/phone-box.ts): "+" opens a sheet of what sits beside the desk's box. */
  phone: {
    plus: 'More for this message',
    /** One line each (at most 28 characters); the desk's long sentences stay for the desk. */
    placeholderBusy: 'Write the next message…',
    placeholderHeld: 'Waits here: screen open',
  },
} as const;

/** Messages sent through the Agent SDK that Claude has not read yet, above the box. */
export const QUEUE = {
  list: 'Messages waiting their turn',
  count: (n: number) => (n === 1 ? '1 message waits its turn' : `${n} messages wait their turn`),
  withdraw: 'Withdraw',
  withdrawHint: 'Take it back before Claude reads it; it goes into the box',
} as const;

/**
 * A session's prepared prompts: written in the box and set aside to send later, one at a time
 * (lib/prepared-prompts.ts). "Prepared" is the concept's one word; Set aside is the action.
 */
export const PREPARED = {
  setAside: 'Set aside',
  /** The palette's entry and the key's name. */
  setAsideThis: 'Set aside this prompt',
  setAsideHint: 'Keep it in this session’s prepared prompts, to send later; the box empties',
  list: 'Prepared prompts',
  count: (n: number) => plural(n, 'prepared prompt', 'prepared prompts'),
  show: 'Show them',
  hide: 'Hide them',
  files: (n: number) => plural(n, 'file', 'files'),
  sendNow: 'Send now',
  edit: 'Edit',
  editNote: 'Back into the box; what the box holds is set aside in its place',
  save: 'Save…',
  moveUp: 'Move up',
  moveDown: 'Move down',
  first: 'Already first',
  last: 'Already last',
  delete: 'Delete',
  menuFor: (line: string) => `Prepared prompt: ${line}`,
  deleted: 'Prepared prompt deleted',
  undo: 'Undo',
  /** Undo could not put it back: the list is full meanwhile. */
  undoFull: 'Not put back: the list is full.',
  refused: {
    empty: 'Nothing to set aside: write a prompt first.',
    adding: 'A file is still being attached: wait for it.',
    full: 'At most 20 prepared prompts a session: send or delete one first.',
    long: 'A prepared prompt holds at most 20,000 characters.',
    store:
      'Not set aside: this browser’s storage is full or closed to the page. The prompt stays in the box.',
  },
  /** Send now while the session cannot take a prompt: the box's own words, else these. */
  cannotSend: 'The session cannot take a prompt now.',
  /** Send now failed: the prompt is back in the list. */
  notSent: 'Not sent: it is back in the prepared prompts.',
  /** Kept with the draft, which follows the owner. */
  kept: 'Kept with the session’s draft, on every device; nothing is sent by itself.',
} as const;

/** Saved prompts: the owner's own texts, kept by the server, put into any session's box. */
export const SAVED = {
  picker: 'Saved prompts',
  pickerHint: 'Put a saved prompt into the box, at the caret',
  search: 'Search saved prompts',
  none: 'No saved prompt yet: Save one from the box’s menu or a prepared prompt’s.',
  noMatch: 'No saved prompt holds that.',
  loading: 'Reading…',
  failed: 'Could not read the saved prompts',
  thisProject: 'This project',
  everywhere: 'Everywhere',
  projectGroup: (name: string) => `This project: ${name}`,
  save: 'Save…',
  saveThis: 'Save this prompt',
  saveTitle: 'Save prompt',
  editTitle: 'Edit saved prompt',
  saveHint:
    'A saved prompt can be put into the box of any session of this project, or of every one.',
  name: 'Name',
  text: 'Text',
  where: 'Where',
  noProject: 'This session belongs to no project: it is saved for everywhere.',
  noFiles: (n: number) =>
    `${plural(n, 'attached file', 'attached files')} ${n === 1 ? 'is' : 'are'} not saved: a saved prompt holds text only.`,
  tooLong: 'A saved prompt holds at most 20,000 characters.',
  nameNeeded: 'Give it a name.',
  textNeeded: 'Write the prompt’s text.',
  saveButton: 'Save',
  cancel: 'Cancel',
  saved: (name: string) => `Saved “${name}”`,
  changed: (name: string) => `Changed “${name}”`,
  saveFailed: 'Could not save the prompt',
  edit: 'Edit…',
  moveProject: 'Move to this project',
  moveEverywhere: 'Move to Everywhere',
  inProject: 'Already in this project',
  inEverywhere: 'Already everywhere',
  delete: 'Delete',
  deleted: (name: string) => `Deleted “${name}”`,
  undo: 'Undo',
  changeFailed: 'Could not change the saved prompt',
  used: (n: number) => (n === 0 ? 'Not used yet' : `Used ${plural(n, 'time', 'times')}`),
  menuFor: (name: string) => `Saved prompt: ${name}`,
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
/** The same in one word, where a narrow message box has no room for all of them. */
export const MODE_SHORT: Record<string, string> = {
  acceptEdits: 'edits',
  auto: 'auto',
  plan: 'plan',
  dontAsk: 'allowed',
  bypassPermissions: 'bypass',
};

/** What a tool asks to do, as the card's first line. */
const ASKS: Record<string, string> = {
  Bash: 'Run a command?',
  Edit: 'Edit a file?',
  MultiEdit: 'Edit a file?',
  Write: 'Write a file?',
  NotebookEdit: 'Edit a notebook?',
  Read: 'Read a file?',
  WebFetch: 'Fetch a page?',
  WebSearch: 'Search the web?',
};

/** The cards for what Claude Code asks the owner (a held PermissionRequest). */
export const CARD = {
  /** In the card's place while its code comes. */
  loading: 'Loading what Claude asks',
  asks: (tool: string) => ASKS[tool] ?? `Use ${tool}?`,
  questions: (n: number) => (n === 1 ? 'Claude asks you' : `Claude asks you ${n} questions`),
  plan: 'Claude has a plan for you to approve',
  allowOnce: 'Allow once',
  /** Under a command longer than its box: brings the next part of it. */
  readOn: 'Read on',
  /** On a card that comes up over other work (the map's). */
  readFirst: 'Read it to its end first.',
  openFirst: 'Allow it in the session.',
  openSession: 'Open the session',
  moreBelow: 'There is more below.',
  /** The card holds only the start of a very long command, input or plan. */
  cut: 'Too long to show whole here: read the rest in the session before you answer.',
  /** A file edit, drawn as a diff: the line over it, and what the diff does not show. */
  edit: {
    whole: (lines: number) => `The whole file, ${plural(lines, 'line', 'lines')}`,
    all: 'Replaces every match in the file',
    none: 'Changes nothing: the old and the new text are the same',
  },
  /** What a shell command asks for beside its text. */
  shell: {
    unsandboxed: 'Runs outside the sandbox',
    background: 'in the background',
    upTo: (time: string) => `up to ${time}`,
  },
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
  /** A question put away without an answer, with a word on why. */
  skipWith: (n: number) => (n === 1 ? 'Skip the question…' : 'Skip the questions…'),
  skip: 'Skip',
  skipLabel: 'Why you skip it',
  /** The last row under a question's options: it opens the field of the person's own words. */
  other: 'Something else',
  otherLabel: (question: string) => `Your own answer to: ${question}`,
  otherPlaceholder: 'Your own answer',
  multi: 'Choose any',
  send: 'Send answers',
  /** Beside Send answers: how many of the questions have one, and which are left. */
  answered: (done: number, of: number, left: readonly string[]) =>
    `${done} of ${of} answered${left.length > 0 ? `, left: ${left.join(', ')}` : ''}`,
  answerFirst: 'Choose an answer first',
  approve: 'Approve',
  /** Under a plan that asks for permissions of its own; each is its tool and what it would do. */
  planAsks: 'The plan asks for these permissions:',
  planAsk: (tool: string, prompt: string) => `${tool}: ${prompt}`,
  planAsksHint: 'Claude Code decides whether they apply, and asks you again where they do not.',
  thenMode: 'Then',
  approveInto: (mode: string) => `Approve, then ${MODE_WORDS[mode] ?? mode}`,
  /** On a paired device, beside the one mode it may approve a plan into. */
  modesAtMac: 'Auto and accept edits are chosen at the Mac.',
  keepPlanning: 'Keep planning…',
  /** Under a plan longer than the card has room for: it opens in a wide dialog. */
  wholePlan: 'Read the whole plan',
  change: 'What to change',
  changePlaceholder: 'Claude reads it and plans again',
  sendBack: 'Keep planning',
  terminalToo: 'The terminal shows the same question; the first answer counts.',
  until: (time: string) => `Answer by ${time}, or in the terminal`,
  failed: 'Could not answer',
  gone: 'Already answered.',
  /** The same for a request of the Agent SDK, which only pages answer. */
  goneSdk: 'Claude no longer waits on this.',
  /** More than one request waits: which this is, of how many. */
  nth: (n: number) => `1 of ${n}: the next one shows once this one is answered.`,
  /** What the Agent SDK says of a request, under its heading. */
  because: (reason: string) => `Why it asks: ${reason}`,
  blockedPath: (path: string) => `For the path ${path}`,
  askRule: (rule: string) => `Your own rule asks first: ${rule}`,
  /** A request that went without an answer here. */
  ended: {
    auto: 'Accepted by itself',
    answered: 'Answered here',
    elsewhere: 'Answered in the terminal',
    expired: 'No answer in time: the terminal still asks',
    lost: 'Vitrine restarted: answer in the terminal',
  },
  /** The same for a request of the Agent SDK, when the server gives no words of its own. */
  endedSdk: {
    elsewhere: 'Answered on another page',
    expired: 'The turn was interrupted',
    lost: 'Cut off by a restart',
  },
  /** An MCP server's question (an elicitation): only of a session through the Agent SDK. */
  elicit: {
    asks: (server: string) => `${server} asks you for input`,
    /** Under a heading of the server's own. */
    from: (server: string) => `From the MCP server ${server}`,
    send: 'Send',
    done: 'Done',
    decline: 'Decline',
    declineHint: 'Tells the server no',
    /** It answers the question; putting the card away is Later (on a phone, the sheet's). */
    cancel: 'Cancel the request',
    cancelHint: 'The tool is told you gave no answer',
    left: (seconds: number) =>
      seconds > 0
        ? `${seconds} s left to answer, then it is declined by itself.`
        : 'Time is up: it is being declined.',
    openFirst: 'Open this address, finish there, then press Done.',
    noAddress: 'The server gave no address that can be opened here.',
    yes: 'Yes',
    no: 'No',
    optional: 'optional',
    choose: 'Choose one',
    none: 'No answer',
    /** A schema the card cannot draw as fields. */
    json: 'This form cannot be shown as fields. Write the answer as a JSON object.',
    jsonLabel: 'The answer as JSON',
    jsonWrong: 'Not a JSON object yet.',
    schema: 'What the server expects',
    format: {
      email: 'An e-mail address',
      uri: 'An address (URL)',
      date: 'A date, like 2026-12-31',
      'date-time': 'A date and time, like 2026-12-31T09:00:00Z',
    } as Record<string, string>,
    problem: {
      number: 'A number is needed.',
      whole: 'A whole number is needed.',
      least: (n: number, text: boolean) => (text ? `At least ${n} characters.` : `At least ${n}.`),
      most: (n: number, text: boolean) => (text ? `At most ${n} characters.` : `At most ${n}.`),
    },
    answered: { accept: 'Sent', decline: 'Declined', cancel: 'Cancelled' },
  },
  /** The model refused to answer: only of a session through the Agent SDK. */
  refusal: {
    asks: refusedWords,
    /** Claude Code's word for what it refused. */
    category: (word: string) => `What it refused: ${word}`,
    explain:
      'Another model can answer in its place, or you change the prompt. Claude Code waits a few minutes, then the turn ends with the refusal.',
    fallback: (model: string) => `Answer with ${model}`,
    otherModel: 'another model',
    fallbackHint: 'The turn goes on with that model',
    edit: 'Change the prompt',
    editHint: 'The turn ends and your prompt comes back to the box',
    leave: 'End the turn',
    leaveHint: 'The turn ends with the refusal, as if nobody chose',
    learnMore: 'Read about these refusals',
    answered: {
      fallback: 'Another model answers',
      edit: 'Turn ended, to change the prompt',
      leave: 'Turn ended',
    },
    /** Under the box, over the prompt that came back. */
    back: 'The prompt the model refused: change it and send it again.',
  },
  answer: {
    allow: 'Allowed once',
    always: 'Always allowed',
    deny: 'Denied',
    skipped: 'Skipped',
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

/**
 * The chat view's hooks (docs/chat.md, "Whether the hooks work"): the chat's note when replies come
 * a block at a time, and the Settings section that sets them up.
 */
export const HOOKS = {
  /** The Settings section, and the link to it from the chat's note. */
  title: 'Chat hooks',
  about:
    'Two hooks in Claude Code’s settings send the chat a reply’s lines as Claude writes them, and its permission prompts and questions as cards. Without them the chat shows a reply once Claude Code has written it to the transcript.',
  howTo: 'How to set up the chat hooks',
  install: 'Install the chat hooks',
  /** While both are in place, what unfolds the rest: Install, the command and what to check. */
  more: 'Install them again, or see why a reply still comes a block at a time',
  installHint:
    'Writes the two hooks into Claude Code’s settings.json, posting to this server; everything else in the file stays as it is.',
  installed: 'The chat hooks are installed. Sessions use them from their next reply.',
  unchanged: 'The chat hooks were already in place.',
  installFailed: 'Could not install the chat hooks',
  /** The chat's note: why a reply comes a block at a time, and the one step that fixes it. */
  note: {
    remote:
      'Replies show a block at a time: this server listens beyond this machine only, where Claude Code’s hooks cannot reach it.',
    unreadable: (why: string) =>
      `Replies show a block at a time: Claude Code’s settings could not be read (${why}).`,
    missing:
      'Replies show a block at a time: Vitrine’s chat hooks are not in Claude Code’s settings.',
    elsewhere: (url: string) =>
      `Replies show a block at a time: the chat hooks post to ${url}, not to this server.`,
    secret:
      'Replies show a block at a time: the chat hooks carry another install’s secret, so this server refuses them.',
    silent:
      'Claude wrote its last reply without calling Vitrine’s hook, so replies show a block at a time.',
  },
  /** Each hook's row in Settings. */
  events: {
    MessageDisplay: 'Replies line by line (MessageDisplay)',
    PermissionRequest: 'Prompts and questions as cards (PermissionRequest)',
  } as Record<string, string>,
  state: {
    here: 'In place, posting to this server.',
    missing: 'Not in Claude Code’s settings.',
    elsewhere: (url: string | null) => `Posts to ${url ?? 'another address'}, not to this server.`,
    secret: 'Carries another install’s secret: this server refuses it.',
  },
  file: (path: string) => `Read from ${path}.`,
  heard: (when: string) => `A session last called them ${when}.`,
  notHeard: (since: string) => `No session has called them since this server started (${since}).`,
  refused: (when: string) => `A call with another install’s secret was refused ${when}.`,
  /** From a terminal: every hook of Vitrine's, these two among them. */
  terminal: 'Or, in a terminal on the Mac (installs all of Vitrine’s hooks):',
  copy: 'Copy the command',
  /** When a reply still comes whole although they are in place. */
  stillWhole: 'If a reply still comes a block at a time',
  causes: [
    'An older Claude Code may lack the MessageDisplay hook (checked with 2.1.345 and later): update it.',
    'Hooks turned off for the session’s folder ("disableAllHooks" in its .claude/settings.json) or only managed hooks allowed.',
    'A session started with another settings folder (CLAUDE_CONFIG_DIR) or --settings reads other hooks.',
    'A session already running picks the hooks up on its next reply; no restart is needed.',
  ],
} as const;

/**
 * What goes with the next prompt (above the box) and what went with a prompt (under it in the
 * conversation): the owner's answers that wait for it. The actions keep To do's names (ANSWER in
 * glossary-todo.ts: Edit, Withdraw, Send now).
 */
/** The open questions the session recorded, above the chat's box. */
export const ASKED = {
  title: (n: number) => (n === 1 ? 'The session asks you' : `The session asks you ${n} questions`),
} as const;

/**
 * What waits on the owner, on a phone: the card in a sheet over the conversation, and the line above
 * the box while it is put away (lib/card-sheet.ts).
 */
export const CARD_SHEET = {
  /** The line, by what waits; any other request goes by its card's heading. */
  questions: (n: number) => (n === 1 ? 'A question waits' : `${n} questions wait`),
  plan: 'A plan waits for you',
  /** A request lost to a restart: only the terminal can answer it. */
  lost: 'Claude waits in the terminal',
  andMore: (what: string, n: number) => `${what}, and ${n} more`,
  /** How long it has waited. */
  minutes: (n: number) => `${n} min`,
  hours: (n: number) => `${n} h`,
  days: (n: number) => `${n} d`,
  later: 'Later',
  laterHint: 'Puts this away unanswered. A line above the message box brings it back.',
  /** The line's hint. */
  open: 'Opens it again',
  previous: 'Previous one',
  next: 'Next one',
  nth: (i: number, n: number) => `${i} of ${n}`,
} as const;

export const NEXT = {
  carries: (n: number) => `Your next prompt carries ${plural(n, 'answer', 'answers')}`,
  how: 'Vitrine adds them to what you send next, as context Claude reads once; then they show under your prompt in the conversation.',
  hide: 'Hide them',
  show: 'Show them',
  showAll: 'Show all',
  showLess: 'Show less',
  /** Where an answer came from: its question's short name, when it was asked and answered. */
  from: (ref: string, asked: string, answered: string) =>
    `${ref}, asked ${asked}; answered in Vitrine ${answered}`,
  /** Send now's hint when more wait: the prompt it types carries them too (the prompt hook). */
  withOthers: (n: number) =>
    n === 1
      ? 'The other answer waiting goes with it.'
      : `The other ${n} answers waiting go with it.`,
  /** Under a prompt in the conversation: what a hook added to it. */
  sentWith: (refs: readonly string[]) =>
    refs.length === 1
      ? `Sent with this prompt: your answer to ${refs[0]}`
      : `Sent with this prompt: your answers to ${refs.join(', ')}`,
  added: 'Added to this prompt by a hook',
  /** Under a prompt: the notes hooks added for the session, folded in one line (lib/hook-notes.ts). */
  sessionNotes: (n: number, vitrineOnly: boolean) =>
    `${vitrineOnly ? 'Vitrine' : 'Hooks'} added ${plural(n, 'note', 'notes')} for the session`,
  showText: 'Show what Claude read',
  hideText: 'Hide what Claude read',
} as const;

/** A session without a terminal whose Claude Code is not logged in (lib/chat-login.ts). */
export const LOGIN = {
  /** The line above the box, for screen readers. */
  name: 'Not logged in',
  line: 'Log in once in a terminal, then try again here.',
  open: 'Open a terminal to log in',
  openNote: 'Starts Claude Code in a terminal, in this session’s folder, and types /login there',
  /** While the terminal opened for it still runs. */
  show: 'Show the login',
  /** That terminal's title in the Sessions list. */
  title: 'Log in to Claude Code',
  opened: 'Log in here, then press Try again in the chat',
  back: 'Back to the chat',
  openFailed: 'Could not open a terminal',
  again: 'Try again',
  againNote: 'Asks the session to go on with your last message, with the new login',
  /** What Try again sends, as the owner's own. */
  prompt:
    'Claude Code was not logged in, which stopped your last turn. It is logged in again: go on with my last message.',
  againFailed: 'Could not try again',
} as const;
