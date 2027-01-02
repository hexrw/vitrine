// The glossary's part for action items and the To do page: an action's kinds, the draft, the
// verbs that close or reopen an item, the list's views and groupings, and the fields a record's
// history names. Kept apart from glossary.ts because only pages loaded on demand show them (To
// do, a session's page), so the board's first load does not carry them. The same rule holds:
// one label per concept, taken from here.
import type { LaterChoice } from '@shared/repeat';
import type {
  ActionKind,
  AnswerFixed,
  AnswerFrom,
  GivenAnswer,
  RecordAuthor,
  TodoAutomationKind,
} from '@shared/types';

export const ACTION_KIND: Record<ActionKind, string> = {
  manual: 'By hand',
  comment: 'Post a comment',
  message: 'Send a message',
  review: 'Review or approve',
  provide: 'Provide something',
};
/** The text the session drafted for the owner to post or send, as written. */
export const DRAFT = 'Draft';
export const COPY_DRAFT = 'Copy the draft';
/** Opens an action item's "where" when it is a web address (its pull request, its ticket). */
export const OPEN_WHERE = 'Open the link';
/** The owner closes an item: an action is done, a question answered; or no longer needed. */
export const MARK_DONE = 'Mark done';
export const MARK_ANSWERED = 'Mark answered';
export const DROP = 'Drop';
export const REOPEN = 'Reopen';
/** In the toast after items are closed: opens them again. */
export const UNDO = 'Undo';
/** What the toasts say after items are closed, and after they are taken back. */
export const CLOSED_TOAST = {
  items: (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`,
  done: (what: string) => `Done: ${what}`,
  dropped: (what: string) => `Dropped: ${what}`,
  reopened: (what: string) => `Reopened: ${what}`,
  /** A call of its session was waiting for the answer, so the session knows it is closed. */
  heard: (n: number) =>
    n === 1 ? '1 was already heard by its session' : `${n} were already heard by their sessions`,
  heardOne: 'Its session has already heard it, so it cannot be taken back',
  failed: 'Could not change it',
  notReopened: 'Could not reopen it',
} as const;
export const HISTORY = 'History';
/** An open item chosen for closing several at once, or left out again. */
export const SELECT = 'Select';
export const DESELECT = 'Deselect';
/** An open item nobody changed for the owner's expiry setting. */
export const EXPIRED = 'Expired';
export const EVERYTHING = 'Everything';
export const NO_PROJECT = 'No project';
export const NO_TICKET = 'No ticket';
/** The names of To do's filters: its views, then its Filters menu's two groups, then the field. */
export const TODO_FILTER = {
  view: 'Open or closed',
  kind: 'Kind',
  group: 'Group',
  /** The field over the list, and the button that opens it. */
  find: 'Find in this list',
  findHint: 'Words of an item, its session or its answer',
  none: 'Nothing here holds that.',
  clear: 'Clear',
} as const;
/** How the To do list is laid out: one list, or grouped. */
export const TODO_GROUP_LABEL = {
  session: 'By session',
  none: 'Newest first',
  project: 'By project',
  ticket: 'By ticket',
} as const;
/** Why a group stands where it does, at its heading's right. */
export const TODO_REASON = {
  now: 'waits for you now',
  cache: (clock: string) => `cache until ${clock}`,
  /** `when`: "today", "tomorrow", "in 3 days". */
  expires: (when: string) => `expires ${when}`,
} as const;
/** Items that came in while the list was in use, and the press that sorts it again. */
export const NEW_ABOVE = (n: number) => `${n} new above`;
export const NEW_ABOVE_HINT = 'Sorts the list again';
/** To do's own controls: the list, the chosen line's detail and the page's menu. */
export const TODO_PAGE_WORDS = {
  menu: 'More for To do',
  selected: 'Selected items',
  selectAll: 'Select every item shown',
  selectOne: (text: string) => `Select “${text}”`,
  chosen: (n: number) => `${n} selected`,
  clear: 'Clear the selection',
  closeOlder: 'Close older items…',
  expiry: 'How long items stay open',
  about: 'About this page',
} as const;
/** The closed list's next items. */
export const SHOW_MORE_CLOSED = (n: number) => `Show ${n} more`;
/** Who wrote a record or one of its versions. */
export const AUTHOR_LABEL: Record<RecordAuthor, string> = {
  owner: 'You',
  agent: 'The session',
  classifier: 'A classifier',
  system: 'Vitrine',
};
/** A record's fields, as the history of its versions names them. */
export const RECORD_FIELD = {
  text: 'Title',
  state: 'State',
  actionKind: 'Kind',
  where: 'Where',
  to: 'To',
  why: 'Why',
  draft: DRAFT,
  defaultAction: 'If nobody answers',
  answer: 'Answer',
  options: 'Suggested answers',
  delivery: 'Delivery',
  remember: 'Noted for itself',
  wentOn: 'Went on with',
  closedWhy: 'Why it was closed',
} as const;
/** Opens a session's checks, from the To do page's "Waiting for your check". */
export const OPEN_CHECKS = 'Look at the checks';
/** One question, as a To do item's kind. */
export const QUESTION = 'Question';
/** The To do list's views: what is open, what was put off, and what was closed or expired. */
export const TODO_VIEW = { open: 'Open', later: 'Later', closed: 'Closed' } as const;
/** The one line of each view with nothing in it. */
export const TODO_EMPTY = {
  open: 'Nothing waits on you.',
  later: 'Nothing is put off. Later on an item puts it here until its time.',
  closed: 'Nothing closed recently.',
} as const;
/** The open view before a first item: how something gets there. */
export const TODO_FIRST =
  'Nothing waits on you yet. When a session asks you something or needs a step from you, it shows here.';
/** Why Answer one by one is off. */
export const NOTHING_TO_ANSWER = 'No session waits on an answer now';
/** What To do holds, said where it is empty. */
export const TODO_ABOUT =
  'What sessions need you to do outside the chat, and the questions they asked, come here.';
/** How an item was closed. */
export const TODO_STATE: Record<string, string> = {
  done: 'Done',
  answered: 'Answered',
  dropped: 'Dropped',
  expired: EXPIRED,
};
/**
 * How a closed item was settled (SettledBy), after its state word: "Answered in the chat",
 * "Dropped by the session". archived: what follows "Dropped:" when the record gives no reason.
 */
export const SETTLED = {
  owner: 'in Vitrine',
  chat: 'in the chat',
  session: 'by the session',
  archived: 'the session was archived',
} as const;
/** Before the reason a session gave for dropping an item. */
export const SETTLED_WHY = 'Why';
/** A quiet mark on an open item whose session has ended: nobody there will settle it. */
export const SESSION_ENDED = 'Its session has ended';
/** A To do item's state, open or closed, as its history names it. */
export const STATE_LABEL: Record<string, string> = { open: TODO_VIEW.open, ...TODO_STATE };

/** Answering a question from Vitrine: the box, its ways of sending, and answers on their way. */
export const ANSWER = {
  field: 'Your answer',
  placeholder: 'Write your answer',
  options: 'Its suggested answers',
  answer: 'Answer',
  next: 'Send with the next prompt',
  wake: 'Send now and wake',
  sendNow: 'Send now',
  edit: 'Edit',
  save: 'Save',
  cancel: 'Cancel',
  withdraw: 'Withdraw',
  keys: 'Enter sends, Shift+Enter starts a new line.',
  hintAnswer: 'Sends it to the session now, while its cache is warm.',
  hintAnswerWakes:
    'Sends it now. The session is asleep, so it is woken first; its cache is still warm.',
  hintNext: 'Kept until your next prompt to this session, which carries it.',
  hintWake: 'Sends it now, waking the session if it sleeps.',
  notHosted: 'Vitrine does not run this session, so the answer goes with your next prompt to it.',
  elsewhere:
    'This session runs in another terminal, so the answer goes with your next prompt there.',
  archived:
    'This session is archived. Sending now brings it back; an answer for the next prompt waits until you bring it back and prompt it.',
  archivedNext: 'This session is archived: the answer waits until you bring it back and prompt it.',
  archivedSend: 'This session is archived: sending now brings it back.',
  /** Its folder is gone: the answer goes nowhere, and says so. */
  keep: 'Keep it on the card',
  lost: 'The folder the session ran in is gone: your answer is kept on its card, and nobody is told.',
  waiting: (n: number) =>
    `${n} ${n === 1 ? 'answer' : 'answers'} waiting to be sent with the next prompt`,
  waitingShort: (n: number) => `${n} ${n === 1 ? 'answer' : 'answers'} waiting`,
  /** Answers waiting for a session that is gone (TodoResponse.waitingGone): apart, not open. */
  left: (n: number) => `${n} ${n === 1 ? 'answer' : 'answers'} left for sessions that are gone`,
  leftNote: 'These wait for no prompt. Withdraw takes one back and opens its question again.',
  gone: {
    archived: 'The session is archived',
    folder: 'The folder the session ran in is gone',
  },
  /** Where an answer is on its way (AnswerDelivery). */
  state: {
    waiting: 'Waits for your next prompt',
    sending: 'Sending now…',
    sent: 'Sent',
    delivered: 'Delivered',
  },
  failed: (reason: string) => `Could not send it now: ${reason}`,
  answered: 'Answered',
  sentToast: 'Sending your answer to the session',
  keptToast: 'Answer kept for the next prompt',
  withdrawnToast: 'Answer withdrawn; the question is open again',
  sendFailed: 'Could not send the answer',
  /** Claude Code's own dialogs, answered in the session's terminal. */
  dialogs: 'Claude Code asks',
  hintDialog:
    'Chooses or types it in the dialog on the session’s screen, after checking it is this question.',
  dialogNotHere: 'Vitrine does not run this session here: answer it in its own terminal.',
  dialogSeveral: 'This dialog asks several questions: answer them in the session.',
  dialogMulti: 'This question takes several answers: pick them in the session.',
  permission: 'Waits for your permission',
  otherWait: 'Waits for you',
  openSession: 'Open the session',
  dialogSent: 'Answered in the session',
  dialogFailed: 'Could not answer the dialog',
} as const;

/**
 * Changing an answer the session has heard (docs/questions.md, "Changing an answer"). Never "take
 * back": the session is told, it does not forget.
 */
export const CHANGE = {
  name: 'Change answer',
  /** The form, and what sending it means. */
  about:
    'The session is told that you changed your mind, with both answers. What it did on the first one stays done until it redoes it.',
  why: 'Why (optional)',
  whyPlaceholder: 'What changed your mind; the session reads it',
  now: 'Tell it now',
  wake: 'Wake it and tell it',
  hintWake: 'Wakes the session and tells it now.',
  asleep: 'This session does not run now: the change waits for your next prompt to it.',
  cancel: 'Cancel',
  toldToast: 'Telling the session that you changed your answer',
  keptToast: 'Changed; the session hears it with your next prompt',
  undoneToast: 'Your answer before stands again',
  failed: 'Could not change the answer',
  changed: 'Changed',
  before: 'Before',
  noWords: 'marked answered, without words',
  because: 'Why',
  /** Why no change is offered (AnswerFixed). */
  fixed: {
    waiting: 'The session has not heard this answer yet: edit or withdraw it where it waits.',
    'no-answer': 'Closed without an answer.',
    acted: 'Cannot be changed: the command has run, or it did not.',
    plan: 'Cannot be changed: the session went on from it. Stop the session and write what to do.',
    moved: 'The session is on another computer now: change it there.',
    folder: 'The folder the session ran in is gone, so it takes no prompt any more.',
  } satisfies Record<AnswerFixed, string>,
} as const;

/** What the owner answered a session, listed on its page. */
export const GIVEN = {
  title: 'You answered',
  count: (n: number) => `${n} ${n === 1 ? 'answer' : 'answers'}`,
  search: 'Find an answer',
  none: 'No answer holds these words.',
  all: (n: number) => `Show all ${n}`,
  fewer: 'Show fewer',
  kind: {
    question: 'Question',
    dialog: 'Question card',
    permission: 'Permission',
    plan: 'Plan',
  } satisfies Record<GivenAnswer['kind'], string>,
  /** Where the answer was given. */
  from: {
    page: 'in Vitrine',
    phone: 'on your phone',
    computer: 'from a linked computer',
    master: 'through the Master',
    command: 'with vitrine answer',
    claude: 'in Claude Code',
  } satisfies Record<AnswerFrom, string>,
  /** The same where the place itself is known (docs/sent-from.md): "from the iPhone app". */
  place: (place: string) => `from ${place}`,
  chat: 'in the chat',
  byDefault: 'going with its default',
} as const;

/** Agreeing to what a session does if nobody answers its question. */
export const DEFAULTS = {
  go: 'Go with its default',
  /** For the selected questions, their number after it. */
  goMany: 'Go with their defaults',
  /** What the session is told, in the owner's name. */
  answer: (words: string) => `Yes, go with your default: ${words}`,
  title: 'Go with these defaults?',
  about:
    'Each session is told so as if you had typed it: at once while its cache is warm, else with your next prompt to it. None is woken.',
  confirm: (n: number) => `Go with ${n === 1 ? 'it' : `all ${n}`}`,
  cancel: 'Not yet',
  went: (n: number) =>
    n === 1 ? 'Went with the default of 1 question' : `Went with the defaults of ${n} questions`,
  allSent: 'Sent to their sessions',
  allKept: 'Kept for the next prompt to each session',
  someKept: (sent: number, kept: number) =>
    `${sent} ${sent === 1 ? 'was' : 'were'} sent at once; Undo takes back the other${kept === 1 ? '' : ` ${kept}`}`,
  takenBack: (n: number) =>
    n === 1
      ? 'Taken back; the question is open again'
      : `Taken back; ${n} questions are open again`,
} as const;

/** Putting an item off until a time: the button and menu entry, its choices, what the page says. */
export const LATER = {
  name: 'Later',
  choices: {
    '1h': '1 hour',
    evening: 'This evening',
    morning: 'Tomorrow morning',
    monday: 'Monday morning',
  } satisfies Record<LaterChoice, string>,
  pick: 'Pick a time…',
  pickTitle: 'Back at',
  pickSave: 'Put off',
  /** Brings an item that is away back to Open now. */
  back: 'Bring back',
  put: (what: string, when: string) => `Put off until ${when}: ${what}`,
  stays: (n: number) =>
    n === 1 ? '1 stays: its session waits for the answer' : `${n} stay: their sessions wait`,
  broughtBack: (what: string) => `Back on the list: ${what}`,
  until: (when: string) => `Back ${when}`,
  since: (when: string) => `Back since ${when}`,
  failed: 'Could not put it off',
  notBack: 'Could not bring it back',
} as const;

/** What Vitrine does by itself that waits for the owner: routines, wake-ups and carry-ons held. */
export const AUTOMATION = {
  section: 'Routines and wake-ups',
  /** Per kind: what it is, its first act and the one that lets it go, and what the toasts say. */
  kinds: {
    proposed: {
      what: 'Proposed routine',
      main: 'Accept',
      leave: 'Decline',
      did: (name: string) => `${name} accepted`,
      left: (name: string) => `${name} declined`,
    },
    paused: {
      what: 'Paused itself',
      main: 'Resume',
      leave: '',
      did: (name: string) => `${name} resumed`,
      left: (name: string) => name,
    },
    missed: {
      what: 'Missed run',
      main: 'Run now',
      leave: 'Leave it',
      did: (name: string) => `${name} started`,
      left: (name: string) => `Left the missed run of ${name}`,
    },
    'wake-held': {
      what: 'Held wake-up',
      main: 'Wake now',
      leave: 'Cancel',
      did: (name: string) => `Waking ${name}`,
      left: (name: string) => `Cancelled the wake-up of ${name}`,
    },
    'carry-on': {
      what: 'Stopped by a sleep',
      main: 'Carry on',
      leave: 'Leave it',
      did: (name: string) => `${name} carries on`,
      left: (name: string) => `Left ${name} as it is`,
    },
    charter: {
      what: 'Proposed for its charter',
      main: 'Keep',
      leave: 'Drop',
      did: (name: string) => `Kept in the charter of ${name}`,
      left: (name: string) => `Dropped what ${name} proposed`,
    },
    lesson: {
      what: 'A lesson for the whole project',
      main: 'Share',
      leave: 'Do not share',
      did: (name: string) => `Shared with the project: a lesson of ${name}`,
      left: (name: string) => `The lesson stays with ${name}`,
    },
  } satisfies Record<
    TodoAutomationKind,
    {
      what: string;
      main: string;
      leave: string;
      did: (name: string) => string;
      left: (name: string) => string;
    }
  >,
  see: 'See it in Routines',
  runs: 'See the runs',
  folder: 'Folder',
  times: 'When',
  next: 'Next times',
  model: 'Model',
  effort: 'Effort',
  permissions: 'Permissions',
  reading: 'Reading the whole of it',
  /** Over a proposed routine's check. */
  check: 'Its check: runs first, with your rights',
  /** Under it. */
  checkFiles:
    'A file this check names can still change after you accept: each run takes it as it is then.',
  notRead: 'The whole of it could not be read, so it cannot be accepted here.',
  failed: (act: string) => `${act} did not work`,
} as const;

/** A session's question card: its description, options, attachments and wait (docs/questions.md). */
export const QUESTION_CARD = {
  meanwhile: 'Meanwhile',
  showMore: 'Show more',
  showLess: 'Show less',
  /** The disclosure under an option: its explanation and attachments. */
  more: 'More',
  moreAbout: (label: string) => `More about “${label}”`,
  pickOne: 'Pick one',
  pickSeveral: 'Pick one or more',
  addOwn: 'Add your own words (optional)',
  attachments: 'Supporting material',
  enlarge: (title: string) => `Enlarge ${title}`,
  picture: 'Picture',
  video: 'Video',
  diagram: 'Diagram',
  table: 'Table',
  drawing: 'Drawing the diagram',
  gone: (title: string | null) =>
    title
      ? `“${title}” is no longer on the session’s page`
      : 'An attachment is no longer on the session’s page',
  waiting: 'The session is waiting for your answer now',
  left: (clock: string) => `${clock} left`,
} as const;

/**
 * A question that has waited (docs/questions.md, "A late answer"): how it stands, in parts that make
 * one sentence, what its session noted for itself, and To do's place for those a session went on
 * without.
 */
export const LATE = {
  asked: (when: string) => `Asked ${when}`,
  session: 'the session',
  it: 'it',
  wentOn: (what: string) => `the session went on with: ${what}`,
  /** `times`: "once", "twice", "3 times". */
  compacted: (times: string) => `was compacted ${times} since`,
  and: ' and ',
  withNotes: 'gets your answer with its own notes',
  withQuestion: 'gets your answer with the whole question and what it did since',
  noted: 'What the session noted for itself',
  notedAbout: 'Only this session gets it back, with an answer that comes late.',
  /** A line of To do, before what the session went on with. */
  row: 'Went on with',
  section: 'Answer when you can: the session went on',
} as const;

/** To do's entry per reviewer batch with changes waiting for the owner (docs/improvements.md). */
export const IMPROVE_TODO = {
  section: 'Improvements to decide',
  line: (waiting: number, global: number): string =>
    `Improvements: ${waiting} ${waiting === 1 ? 'change' : 'changes'} to decide${
      global > 0 ? ` (${global} to the global instructions)` : ''
    }`,
  open: 'Decide',
  started: 'Batch reviewed',
} as const;
