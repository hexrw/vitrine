// The Master page: its words, loaded with the page. Its name, for the sidebar and the palette, is
// in glossary.ts (MASTER). The settings' own words come from the settings registry.
import type {
  MasterCardKind,
  MasterCardState,
  MasterMemoryKind,
  MasterNote,
  MasterTeamAct,
} from '@shared/types';
import { CHECK_IN_NOW } from './glossary';
import { TERMINAL } from './glossary-terminal';

export const MASTER_TEXT = {
  title: 'Master',
  about: 'One chat that knows every session and manages them.',
  /** Under the box: how the master writes to sessions, and how the owner writes as themself. */
  writes:
    'The master writes to sessions marked as its own, never as you; Send as mine types your own words into the session picked with @.',
  label: 'Message the master',
  placeholder: 'Ask about your sessions, or tell it what to do. @ picks a session.',
  /** The same on a phone, where a placeholder holds one line (at most 28 characters). */
  placeholderShort: 'Ask the master…',
  sendAsMine: 'Send as mine',
  sendAsMineTo: (title: string) => `Send as mine to ${title}`,
  sendAsMineHint: 'Types your own words into the picked session, as its own box would; no model.',
  stop: 'Stop',
  thinking: 'Thinking…',
  newConversation: 'New conversation',
  menu: 'More',
  keys: (mac: boolean) =>
    `Enter sends · Shift+Enter adds a line · @ picks a session · ${mac ? '⌥Enter' : 'Alt+Enter'} sends as yours`,
  keysAnswering: 'Esc stops the answer',
  pick: 'Pick a session',
  pickSearch: 'Find a session…',
  pickNone: 'No session Vitrine runs has that name.',
  removePick: (title: string) => `Remove ${title}`,
  picked: 'Picked',
  empty: 'Ask about every session at once, start one, or pick one with @ and tell it what to do.',
  /** On arrival, before the first message: what waits and what works. */
  arrival: 'What waits on you and what works now',
  quiet: 'Nothing waits on you and nothing works now.',
  moreSessions: (n: number) => `${n} more in Sessions`,
  today: (cost: string, cap: string) => `${cost} of ${cap} today`,
  model: (name: string) => name.charAt(0).toUpperCase() + name.slice(1),
  /** The stop switch in the header: Master acts. */
  actsOn: 'Master acts',
  actsOnHint:
    'On: it answers when you write, and posts on events when Settings says Also on events. Off: it answers nothing and open cards go stale.',
  actsOff: 'Master acts is off: it answers nothing until you switch it on.',
  /** masterConfirm's choice auto, as the header's menu and the palette offer it (the setting's own words). */
  rightAway: 'Act right away',
  rightAwayHint:
    'The master acts on sessions as soon as it decides to, in a turn you started, with no card; everything it does is listed in the chat with Undo where one exists. Off: it asks with a card.',
  /** The quiet line beside the switch while masterConfirm is auto. */
  actingRightAway: 'Acting right away',
  /** The confirmation the first time Act right away is turned on in a browser session. */
  rightAwayConfirmTitle: 'Turn on Act right away?',
  rightAwayTurnOn: 'Turn on',
  rightAwayCancel: 'Cancel',
  watching: (n: number) => `Watching ${n === 1 ? '1 session' : `${n} sessions`} for a reply`,
  cut: 'Cut off when the server restarted. Ask again.',
  stopped: 'Stopped.',
  failed: 'No answer',
  offline: 'The master cannot be reached. It tries again by itself.',
  limitWarning: 'Close to your Claude usage limit.',
  limitReached: (at: string | null) =>
    at
      ? `Your Claude usage limit is reached; it resets at ${at}.`
      : 'Your Claude usage limit is reached.',
  capReached: (cap: string) =>
    `Today's limit of ${cap} is used up; the master answers again tomorrow (Settings, Master).`,
  directTo: (title: string) => `To ${title}, as yours`,
  directRefused: 'Not sent',
  openRow: (title: string) => `Open ${title}`,
} as const;

/** The master's earlier conversations: the list, one of them read, and what can be done with it. */
export const EARLIER_TEXT = {
  /** The page's title and the Master page's menu entry; the palette says MASTER_EARLIER (glossary.ts). */
  title: 'Earlier conversations',
  empty: (days: number) =>
    `No earlier conversations. Start a new one and this one is kept here for ${days === 1 ? '1 day' : `${days} days`}.`,
  kept: (days: number) =>
    `Kept for ${days === 1 ? '1 day' : `${days} days`} without use, then deleted.`,
  /** After it, a link to the setting. */
  change: 'Change it in Settings',
  /** What Settings is opened on: the setting's label, as its search finds it. */
  setting: 'Keep earlier master conversations',
  messages: (n: number) => (n === 1 ? '1 message' : `${n} messages`),
  deletedIn: (days: number) =>
    days === 0 ? 'Deleted today' : `Deleted in ${days === 1 ? '1 day' : `${days} days`}`,
  /** One with no words of the owner's: check-ins, and what sessions reported. */
  untitled: 'Notes and check-ins',
  open: 'Open',
  /** The one action of an earlier conversation: it becomes the current one. */
  continue: 'Continue this conversation',
  continues:
    'Continued, it is the current conversation again, and the one you have now is kept with the earlier ones.',
  startsFresh:
    'The master no longer has its side of this conversation: continued, it starts fresh and does not know what was said here.',
  continueFailed: 'It was not continued',
  delete: 'Delete now',
  deleted: 'Conversation deleted',
  deletedNote: 'What the master noted from it stays in its memory.',
  deleteFailed: 'It was not deleted',
  keepFailed: 'It was not brought back',
  gone: 'This conversation is not here any more: it was deleted, or it is the current one.',
};

/** The Memory page, and the remember card in the chat. */
export const MEMORY_TEXT = {
  /** The page's title and the Master page's menu entry; the palette says MASTER_MEMORY (glossary.ts). */
  title: 'Memory',
  off: 'Master memory is off: the master keeps nothing and reads nothing. Turn it on in Settings, under Master.',
  offShort: 'Master memory is off',
  empty:
    'Nothing is remembered yet. Tell the master a preference or a decision in its chat: it keeps it here and uses it in every conversation.',
  back: 'Master',
  everywhere: 'Everywhere',
  project: (name: string) => `Project ${name}`,
  session: (title: string) => `Session “${title}”`,
  kind: {
    preference: 'Preference',
    fact: 'Fact',
    decision: 'Decision',
    rule: 'Rule',
    note: 'Note',
  } as Record<MasterMemoryKind, string>,
  fromChat: 'From the chat',
  fromConversation: 'From a conversation’s notes',
  fromSession: (title: string) => `From the session “${title}”`,
  fromPage: 'From this page',
  used: (when: string) => `Used ${when}`,
  neverUsed: 'Never used',
  earlier: (n: number) => `${n} earlier ${n === 1 ? 'version' : 'versions'}`,
  pinned: 'pinned',
  edit: 'Edit',
  editTitle: 'Edit memory',
  editAbout: 'The text it had before is kept as an earlier version.',
  text: 'Text',
  kindLabel: 'Kind',
  count: (n: number, max: number) => `${n} of ${max}`,
  save: 'Save',
  cancel: 'Cancel',
  pin: 'Pin',
  unpin: 'Unpin',
  delete: 'Delete',
  deleteTitle: 'Delete this memory?',
  deleteBody: 'The master forgets it for good, with its earlier versions.',
  forgetProject: 'Forget everything about this project',
  forgetProjectTitle: (name: string) => `Forget everything about ${name}?`,
  forgetProjectBody: (n: number) =>
    `The master forgets ${n === 1 ? 'its one memory' : `all ${n} memories`} about this project, for good.`,
  forget: 'Forget',
  export: 'Export as Markdown',
  markdownTitle: 'Master memory',
  remembered: (text: string) => `Remembered: ${text}`,
  forgotten: (text: string) => `Forgotten: ${text}`,
  keepRule: (text: string) => `Keep this rule? ${text}`,
  ruleTitle: 'Keep a rule',
  keep: 'Keep',
  undo: 'Undo',
  /** The master's own instructions (memories of kind rule kept everywhere), first on the page. */
  instructions: 'Instructions the master follows',
  instructionsAbout:
    'The master loads these first in every conversation, in this order, and keeps them up itself when you correct how it works.',
  instructionsEmpty:
    'None yet. When you correct how the master works, or say how you want something done from now on, it writes one here.',
  retired: 'Retired',
  add: 'Add an instruction',
  addTitle: 'Add an instruction',
  addAbout: 'One sentence the master follows from now on, in every conversation.',
  written: (when: string, by: string) => `Written ${when} by ${by}`,
  changed: (when: string, by: string) => `Changed ${when} by ${by}`,
  byMaster: 'the master',
  byYou: 'you',
  versions: 'Versions',
  versionsTitle: 'Earlier versions',
  versionsAbout: 'Restore puts that text back; the one it replaces is kept as a version too.',
  noVersions: 'No earlier versions.',
  restore: 'Restore',
  /** Under the editor, and under an earlier version, when an instruction reads like a permission; it is saved anyway. */
  readsLikePermission:
    'This reads like a permission. What the master may do is set in Settings, Master, not in its instructions.',
  retire: 'Retire',
  bringBack: 'Bring back',
  newRule: (text: string) => `New instruction for myself: ${text}`,
  changedRule: (text: string) => `Changed an instruction: ${text}`,
  retiredRule: (text: string) => `Retired an instruction: ${text}`,
  openRule: 'See it on the Memory page',
} as const;

/** A card's title, by what it does. */
export const CARD_TITLE: Record<MasterCardKind, (title: string) => string> = {
  start: () => 'Start a session',
  resume: (title) => `Resume ${title}`,
  wake: (title) => `Wake ${title}`,
  stop: (title) => `Stop ${title}`,
  sleep: (title) => `Put ${title} to sleep`,
  compact: (title) => `Compact ${title}`,
  archive: (title) => `Archive ${title}`,
  keep_awake: (title) => `Keep ${title} awake`,
  rename: (title) => `Rename ${title}`,
  send: (title) => `Send to ${title}`,
  answer_question: (title) => `Answer ${title}`,
  answer_permission: (title) => `Answer ${title}’s permission prompt`,
  answer_plan: (title) => `Answer ${title}’s plan`,
  remember: () => MEMORY_TEXT.ruleTitle,
  team: (title) => `Make the team ${title}`,
  team_act: (title) => `Pause the team ${title}`,
};

export const CARD = {
  /** The button that does it. */
  press: {
    start: 'Start it',
    resume: 'Resume it',
    wake: 'Wake it',
    stop: 'Stop it',
    sleep: 'Put to sleep',
    compact: 'Compact it',
    archive: 'Archive it',
    keep_awake: 'Keep awake',
    rename: 'Rename it',
    send: 'Send',
    answer_question: 'Answer',
    answer_permission: 'Answer',
    answer_plan: 'Answer',
    remember: MEMORY_TEXT.keep,
    team: 'Make it',
    team_act: 'Pause it',
  } as Record<MasterCardKind, string>,
  sendTo: (n: number) => `Send to ${n}`,
  sendSeveral: (n: number) => `Send to ${n} sessions`,
  sendText: 'The exact message',
  targets: 'Sessions',
  tick: (title: string) => `Send to ${title}`,
  notTicked: 'Not ticked',
  repliesUnder: 'Replies',
  asks: 'Asks',
  answeredBefore: 'You answered',
  suggests: 'Suggests',
  because: 'Because',
  answerField: 'Answer',
  suggestion: (words: string, reason: string | null) =>
    `The master suggests: ${words}${reason ? `, because ${reason}` : ''}.`,
  requestGone: 'This request is no longer held: it was answered elsewhere, or it ended.',
  decision: {
    allow: 'Allow once',
    always: 'Always allow',
    deny: 'Deny',
    approve: 'Approve',
    keepPlanning: 'Send back',
  },
  approveInto: (mode: string) => `Approve, then ${mode}`,
  keepPlanningWith: (message: string) => `Keep planning: ${message}`,
  denyWith: (message: string) => `Deny: ${message}`,
  unarchive: 'Bring it back',
  keepAwakeOff: 'Let it sleep',
  bringBack: (title: string) => `Bring ${title} back`,
  letSleep: (title: string) => `Let ${title} sleep when idle`,
  dismiss: 'Dismiss',
  openInNewSession: 'Edit in New session',
  undo: 'Undo',
  undone: 'Put back',
  open: 'Open',
  state: {
    open: 'Waits for your press',
    done: 'Done',
    refused: 'Dismissed',
    stale: 'Stale',
    failed: 'Did not work',
  } as Record<MasterCardState, string>,
  doneNow: 'Done at once: you picked it with @ and asked',
  /** An act done under "Act right away": its line in the card's place. */
  doneRightAway: 'Done right away',
  stopAndArchive: 'Stop and archive it',
  /** A start's Undo that no longer applies: done right away, and why it can no longer be put back. */
  undoStale: (why: string) => `Done right away · Stop and archive it is stale: ${why}`,
  rightAwayVerb: {
    start: 'Started',
    resume: 'Resumed',
    wake: 'Woke',
    stop: 'Stopped the turn of',
    sleep: 'Put to sleep',
    compact: 'Compacted',
    archive: 'Archived',
    keep_awake: 'Kept awake',
    rename: 'Renamed',
    send: 'Sent to',
    answer_question: 'Answered',
    answer_permission: 'Answered',
    answer_plan: 'Answered',
    remember: 'Kept',
    team: 'Made the team',
    team_act: 'Changed the team',
  } as Record<MasterCardKind, string>,
  rightAwayBringBack: 'Brought back',
  rightAwayLetSleep: 'Lets sleep when idle',
  newSession: 'a new session',
  typed: 'Typed',
  /** A message waiting for its session's turn to end (send when idle). */
  sendWhenIdle: (title: string) => `Send to ${title} when its turn ends`,
  pendingNote: (until: string) =>
    `Waits for its turn to end, then Vitrine types it; dropped at ${until} if it has not ended.`,
  cancel: 'Cancel',
  pending: 'Pending',
  why: (why: string) => `A card because ${why}.`,
  project: 'Project',
  where: 'Where',
  ticket: 'Ticket',
  titleField: 'Title',
  prompt: 'First message',
  model: 'Model',
  modelDefault: 'Default',
  /** What the session runs in, when it was asked for: New session's words. */
  runsIn: TERMINAL.startRunsIn,
  focus: 'Focus',
  /** What a card does to a whole team: its title, its button, and what the press means. */
  teamAct: {
    pause: {
      title: (name: string) => `Pause the team ${name}`,
      press: 'Pause it',
      means: 'Nothing starts by itself in its sessions; what works goes on to its end.',
    },
    go_on: {
      title: (name: string) => `Let the team ${name} go on`,
      press: 'Go on',
      means: 'What waited may start again.',
    },
    stop: {
      // The page's word for it: its Stop all puts them to sleep.
      title: (name: string) => `Interrupt the team ${name}`,
      press: 'Interrupt all',
      means: 'Ends the turns that run now. The sessions stay open.',
    },
    archive: {
      title: (name: string) => `Archive the sessions of ${name}`,
      press: 'Archive all',
      means: 'Puts each session to sleep and out of the list. Nothing is deleted.',
    },
  } satisfies Record<
    MasterTeamAct,
    { title: (name: string) => string; press: string; means: string }
  >,
  means: 'What it does',
  /** A team: its goal, who is in it (the lead named so), and the way to its page once made. */
  goal: 'Goal',
  members: 'Sessions',
  lead: (title: string) => `${title} (lead)`,
  noMembers: 'none yet',
  openTeam: 'Open the team',
  from: 'Now',
  to: 'New title',
  cold: (tokens: string | null) =>
    tokens ? `Its cache is gone: waking reads ${tokens} tokens again.` : 'Its cache is gone.',
  started: 'Open the new session',
  newWorktreeIn: (folder: string) => `A new worktree in ${folder}`,
} as const;

/** What a watch posted. */
export const NOTE = {
  reply: (title: string) => `${title} replied`,
  question: (title: string) => `${title} waits on you`,
  ended: (title: string) => `${title}`,
  /** What an event rule posted (Master acts: Also on events). */
  waiting: (title: string) => `${title} waits on you`,
  failed: (title: string) => `${title} stopped`,
  heavy: (title: string) => `${title} costs more than usual`,
  cache: (title: string) => `${title}: answers wait, its cache is about to go`,
  /** What a session wrote to the master itself (vitrine master tell, ask). */
  told: (title: string) => `${title} wrote to the master`,
  asked: (title: string) => `${title} asked the master`,
  /** Under a session's question: the master's answer, or what stands in its place. */
  answer: 'The master answered',
  answering: 'The master is answering…',
  notAnswered: (why: string | null) => `Not answered${why ? `: ${why}` : ''}`,
  /** Under an event's answer card with no suggestion of its own. */
  chooseOnCard: 'Choose on the card: nothing is answered until you do.',
  open: 'Open',
  reply_: 'Reply',
  replyLabel: (title: string) => `Reply to ${title}: pick it in the box`,
  /** In the row of the session it is about, which names it: what came back. */
  word: {
    reply: 'Replied',
    question: 'Waits on you',
    ended: null,
    waiting: 'Waits on you',
    failed: 'Stopped',
    heavy: 'Costs more than usual',
    cache: 'Answers wait, its cache is about to go',
    told: 'Wrote to the master',
    asked: 'Asked the master',
  } satisfies Record<MasterNote['kind'], string | null>,
  /** On a long one there. */
  showAll: 'Show all',
  showLess: 'Show less',
} as const;

/** What a tool did, as one quiet line. The helper's tools keep the helper's words. */
export const MASTER_STEP = {
  list_sessions: (count: number | null, view: string | null) =>
    `Read ${count ?? 0} session ${count === 1 ? 'digest' : 'digests'}${view && view !== 'all' ? ` (${view})` : ''}`,
  read_conversation: (subject: string | null) =>
    `Read the end of ${subject ? `“${subject}”` : 'a conversation'}`,
  read_answer: (subject: string | null) =>
    `Read the answer of ${subject ? `“${subject}”` : 'a session'}`,
  session_card: (subject: string | null) =>
    `Read the card of ${subject ? `“${subject}”` : 'a session'}`,
  session_changes: (subject: string | null, count: number | null) =>
    `Read what ${subject ? `“${subject}”` : 'a session'} changed: ${count ?? 0} ${count === 1 ? 'file' : 'files'}`,
  list_answers: (subject: string | null, count: number | null) =>
    `Read what you answered ${subject ? `“${subject}”` : 'a session'}: ${count ?? 0} ${count === 1 ? 'answer' : 'answers'}`,
  list_teams: (count: number | null) => `Read your teams: ${count ?? 0}`,
  waiting_on_me: (count: number | null) =>
    `Read what waits on you: ${count ?? 0} ${count === 1 ? 'thing' : 'things'}`,
  search_conversation: (subject: string | null, count: number | null) =>
    `Searched a conversation for “${subject ?? ''}”: ${count ?? 0} found`,
  start_session: (subject: string | null) => `New session${subject ? ` in ${subject}` : ''}`,
  recall: (subject: string | null, count: number | null) =>
    `Recalled “${subject ?? ''}”: ${count ?? 0} found`,
  forget: (subject: string | null) => `Forgot “${subject ?? ''}”`,
  act: (kind: string, subject: string | null) => {
    const verb: Record<string, string> = {
      wake: 'Wake',
      sleep: 'Sleep',
      stop: 'Stop',
      compact: 'Compact',
      archive: 'Archive',
      keep_awake: 'Keep awake',
      rename: 'Rename',
      send: 'Message',
      answer_question: 'Answer',
      answer_permission: 'Answer a permission prompt of',
      answer_plan: 'Answer the plan of',
      team: 'Team',
      team_act: 'Team',
    };
    return `${verb[kind] ?? kind}: ${subject ? `“${subject}”` : 'a session'}`;
  },
} as const;

/** The master's acts in a session's Activity. */
export const MASTER_ACTIVITY = {
  title: (tool: string) => {
    const words: Record<string, string> = {
      start: 'Started by the master',
      resume: 'Resumed by the master',
      wake: 'Woken by the master',
      stop: 'Stopped by the master (Esc)',
      sleep: 'Put to sleep by the master',
      compact: 'Compacted by the master',
      archive: 'Archived or brought back by the master',
      keep_awake: 'Keep awake changed by the master',
      rename: 'Renamed by the master',
      direct: 'Your words, sent from the master chat',
      send: 'A message from the master',
      answer_question: 'Question answered through the master',
      answer_permission: 'Permission answered through the master',
      answer_plan: 'Plan answered through the master',
      told: 'A message to the master',
      asked: 'A question to the master',
      answered: 'The master’s answer, typed in',
    };
    return words[tool] ?? `The master: ${tool}`;
  },
  by: {
    press: 'you pressed its card',
    'asked-now': 'you picked it with @ and asked',
    'right-away': 'the master, acting right away',
    owner: 'Send as mine',
    undo: 'put back',
    session: 'this session ran vitrine master',
  } as Record<string, string>,
  undone: 'put back since',
} as const;

/** Scheduled check-ins: the page's status line, its button and a check-in's mark in the chat. */
export const CHECKIN_TEXT = {
  name: 'Check-ins',
  now: CHECK_IN_NOW,
  nowHint:
    'The master writes one check-in now about what changed since the last one: only reading, never acting on a session. With nothing new it writes and spends nothing.',
  off: 'Check-ins are off: turn them on in Settings, Master, Check-ins.',
  next: (at: string) => `Check-ins: next at ${at}`,
  noTimes: 'Check-ins: no time set (Settings, Master, Check-in times)',
  sent: (at: string) => `the last, at ${at}, was sent`,
  nothing: (at: string) => `Nothing new at ${at}`,
  held: (at: string, why: string | null) => `held at ${at}${why ? `: ${why}` : ''}`,
  stopped: (at: string) => `stopped at ${at}`,
  failed: (at: string) => `failed at ${at}`,
  mark: (at: string) => `Check-in · ${at}`,
  markAsked: (at: string) => `Check-in you asked for · ${at}`,
} as const;
