// One label per concept, for every page outside the board. A screen that names one of these
// takes the word from here, so the same thing is never called two names.
import type { HumanActionCategory } from '@shared/types';
import type { SummarySource } from './overview';
import type { BoardGroup, BoardLayout } from './search';

/** Why an act is not offered on a paired device: what the server answers it (src/server/gate.ts). */
export const ONLY_ON_MAC = 'Only on the Mac.';
/** A setting's change the server refused or never got. */
export const SETTING_NOT_SAVED = 'Could not save the setting';

/** The board's layout of sections, top to bottom (the default layout of Everything). */
export const BOARD = 'Board';
/**
 * The full history of what sessions produced, every session's card (`/everything`, the board's
 * page), and the root of the breadcrumbs of the pages under it: a session, a ticket.
 */
export const EVERYTHING = 'Everything';

/** Everything with no session in it: when one comes (one that waits to be trusted is not in yet). */
export const NO_SESSIONS_YET = 'A session appears here once it has started working.';

/** A picture in a session's Markdown that this Vitrine does not keep: named, never loaded. */
export const PICTURE = {
  /** One with no words of its own. */
  unnamed: 'Picture',
  /** Beside its words, the link that opens it: where it is. */
  at: (host: string) => `picture at ${host}`,
};

/** A block of code (components/code-block.tsx): in Markdown everywhere and in the chat's calls. */
export const CODE = {
  /** A fence with no language. */
  code: 'Code',
  theCode: 'the code',
  copy: 'Copy',
  /** Copy's name for a screen reader: what it copies. */
  copyWhat: (what: string) => `Copy ${what}`,
  copied: 'Copied',
  refused: 'Could not copy',
} as const;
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
 * Everything that waits on the owner: what sessions ask now, their open questions and action
 * items, and the ones that wait for a check. Counted in one place (lib/needs-you.ts) for the To do
 * count and the home pane; on a session's page, that session's own.
 */
export const NEEDS_YOU = 'Needs you';

/**
 * A session's state while it asks something right now (a question, a permission, the folder's
 * trust): the Sessions list's filter and groups, the board's section, the sidebar's orange count.
 * Narrower than NEEDS_YOU, which also counts what a session left open and went on from.
 */
export const ASKING = 'Asking now';
/** How many ask now: a heading's count, the board's title line. */
export const askingWords = (n: number): string =>
  n === 0 ? 'No session is asking now' : `${n} asking now`;

/** The links first in the page, shown on focus: past the sidebar to the page, or to its list. */
export const SKIP = {
  content: 'Skip to content',
  list: 'Skip to the list',
  /** A chat's prompt box (the chat view), past its conversation. */
  box: 'Skip to the message box',
  /** The main sidebar, as a screen reader's landmarks name it. */
  sidebar: 'Vitrine',
} as const;

/**
 * The app's one column (the sidebar): its row of page icons, the Sessions list below, its foot.
 * A page's name is its icon's tooltip and its name for screen readers.
 */
export const COLUMN = {
  pages: 'Pages',
  foot: 'Settings and help',
  more: 'More pages',
  search: 'Search everything',
  /** The word beside Search's icon, short for its name. */
  searchWord: 'Search',
  days: 'Day by day',
  projects: 'Projects',
  usage: 'Usage',
  data: 'Data',
  storage: 'Storage and backup',
  trash: 'Trash',
  guide: 'Guide',
  settings: 'Settings',
  shortcuts: 'Keyboard shortcuts',
  /** The slot's name (SLOT in glossary-terminal.ts), which More offers while the rail has no mark. */
  slot: 'Heavy slot',
  hide: 'Hide the sidebar',
  show: 'Show the sidebar',
  /** The toggle's own name, as its key's line in the ? overlay and the menu's key name it. */
  toggle: 'Sidebar',
  resize: 'Resize the sidebar',
  resizeHint: 'Drag, or use the arrow keys; double-click resets the width',
  /** The line between a page's list and its detail (components/list-detail.tsx). */
  resizeList: 'Resize the list',
  theme: (now: string, next: string) => `Theme: ${now} (click for ${next})`,
} as const;
export const QUESTIONS = 'Questions for you';
/** Answers the owner gave that wait for the session's next prompt (a board card's line). */
export const ANSWERS_WAITING = {
  count: (n: number) => `${n} ${n === 1 ? 'answer' : 'answers'} waiting`,
  hint: 'Waiting to be sent with the next prompt',
};
/**
 * An archived session (docs/sessions.md, "Life cycle"): the mark on its card, why it was archived
 * and when. The Sessions page's words for it (LIFECYCLE in glossary-terminal.ts) are these.
 */
export const ARCHIVED = {
  mark: 'Archived',
  by: {
    owner: 'Archived by you',
    untouched: (days: number) => `Archived after ${days} days untouched`,
    untouchedLong: 'Archived after a long time untouched',
    gone: 'Archived: its temporary folder is gone',
    self: 'Archived itself',
    routine: 'Archived: older than the runs its routine keeps',
    /** By another session's command (`vitrine session archive`). */
    session: (title: string) => `Archived by the session “${title}”`,
    another: 'Archived by another session',
  },
  /** Why, then when: "Archived by you, 3 Dec, 1:20 PM". */
  when: (why: string, at: string) => `${why}, ${at}`,
  /** What h and a card's menu do. */
  archive: 'Archive',
  bringBack: 'Bring back',
};
/**
 * Removing for good (docs/sessions.md, "Removing for good"): archived sessions with all Vitrine
 * holds of them, and a work item. One name for the action wherever it is offered.
 */
export const REMOVE_FOR_GOOD = {
  action: 'Remove for good…',
  actionMany: (n: number) => `Remove ${n} for good…`,
  allShown: (n: number) => `Remove all ${n} shown for good…`,
  note: 'Takes it out of Vitrine; Claude Code’s transcript stays. No undo',
  /**
   * An archived row's menu, below Remove terminal and a separator: what it takes, in other words
   * than Remove's. Its key and palette name stay `action`.
   */
  entry: 'Delete its records for good…',
  entryNote: 'Deletes its page, records, activity and files; the transcript and usage totals stay',
  title: (n: number) =>
    n === 1 ? 'Remove this session for good?' : `Remove ${n} sessions for good?`,
  measuring: 'Working out what would go…',
  previewFailed: 'What would go could not be worked out',
  goes: 'Everything Vitrine holds about them goes: their page, records, activity, links and files.',
  stays:
    'Claude Code’s transcript files stay on disk, and so do their folders, git and the usage totals.',
  noUndo: 'This cannot be undone. Resuming one from Claude Code brings it back, read anew.',
  files: (n: number, size: string) => `${n} ${n === 1 ? 'file' : 'files'} of theirs, ${size}`,
  rows: (n: number) => `${n} ${n === 1 ? 'row' : 'rows'} in the store`,
  workItems: (n: number) =>
    `${n} ${n === 1 ? 'ticket' : 'tickets'} made only from a mention, left with nothing, go too`,
  /** The conversations before a rewind, which go too unless unchecked; what they are, below. */
  before: (n: number) =>
    n === 1
      ? 'Remove the conversation before its rewind too'
      : `Remove the ${n} conversations before a rewind too`,
  beforeNote: 'The same conversation as it was. Branches stay: they are sessions of their own.',
  beforeLine: (title: string, when: string) => `${title}, rewound ${when}`,
  refusedHeading: 'Not removed',
  why: {
    running: 'it still runs',
    'hosted-alive': 'Vitrine runs it now',
    'not-archived': 'it is not archived',
    unknown: 'no such session',
  },
  nothing: 'None of these can be removed.',
  typeCount: (n: number) => `Type ${n} to confirm`,
  confirm: (n: number) => (n === 1 ? 'Remove for good' : `Remove ${n} for good`),
  cancel: 'Cancel',
  removed: (n: number) => (n === 1 ? 'Removed for good' : `${n} sessions removed for good`),
  failed: 'Could not remove them',
  // A work item's page.
  workItem: 'Remove this work item…',
  workItemTitle: (key: string) => `Remove ${key} for good?`,
  workItemBody:
    'The ticket goes from Vitrine with its links. Its sessions and pull requests stay. A mention in a session does not bring it back; picking it in New session or setting it as a session’s ticket does.',
  workItemConfirm: 'Remove',
  workItemRemoved: (key: string) => `${key} removed`,
  workItemFailed: 'Could not remove the work item',
  // The Storage page.
  storage: (n: number) =>
    `${n} archived ${n === 1 ? 'session' : 'sessions'}: they can be removed for good from the archive.`,
  storageLink: 'Show the archived sessions',
};

/** A card's Answer: what the session asks, answered in a box over the card. */
export const ANSWER_HERE = {
  button: 'Answer',
  label: (name: string) => `Answer: ${name}`,
};
/** A card pinned to the top of the board (p, its pin and its menu). */
export const PIN = { pin: 'Pin to the top', unpin: 'Unpin', mark: 'Pinned' };
/** What the owner decided in Claude Code and what the session recorded they did. */
export const YOUR_DECISIONS = 'Your decisions';
/** The decisions the session itself recorded making. */
export const SESSION_DECISIONS = 'Session decisions';
export const FIRST_PROMPT = 'First prompt';
export const LATEST_REPORT = 'Latest report';
export const ACTIVITY = 'Activity';
export const TICKETS = GROUP_LABEL.tickets;
export const PULL_REQUESTS = 'Pull requests';

/** Said of a check of the owner's that only the session reports (`vitrine human --checked`). */
export const CHECK_RECORDED = 'The session says you checked it';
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
/**
 * How a session's work was confirmed, as its card shows it: verified by the session (it ran or
 * saw it), only read from the code, checked by the owner, or not right in the owner's view.
 * The session page's own words for its checks are in glossary-checks.ts.
 */
export const CHECK_STATE = {
  verified: 'Verified',
  read: 'Read only',
  checked: 'Checked by you',
  /** On the session's word: it reports that the owner checked it, who has not confirmed it. */
  recorded: 'Reported as checked by you',
  wrong: 'Not right',
} as const;
/** Sessions reported done that the owner has not looked at: a board filter and a To do group. */
export const WAITING_FOR_CHECK = 'Waiting for your check';
/** A page's filters behind one button (components/filter-menu.tsx), and how many are on. */
export const FILTERS = {
  name: 'Filters',
  count: (n: number) => (n > 0 ? `Filters, ${n} on` : 'Filters'),
} as const;

/** What the board's Filters keep, beside Waiting for your check, and its controls' names. */
export const BOARD_FILTER = {
  evidence: 'With something to show',
  archived: 'Archived',
  unread: 'Unread',
  project: 'Project',
  layout: 'Layout',
} as const;

/** Whether the session asked for it. */
export const ASKED = 'asked by the session';
export const UNASKED = 'on your own';

/** A session that only names a ticket in its transcript. */
export const MENTIONS = 'Also mentioned in';

/**
 * A session's prompt cache: while it is alive, the next prompt reads the session's context
 * cheaply; once it has expired, the next prompt pays for all of it again. Running out: its last
 * ten minutes.
 */
export const CACHE = {
  word: 'Cache',
  alive: (left: string) => `Cache alive for ${left}`,
  ending: (left: string) => `Cache running out: ${left} left`,
  expired: (when: string) => `Cache expired ${when}`,
  /** The same in two words, where the sentence is in the tooltip. */
  gone: 'Cache expired',
  compacted: (when: string) => `Cache expired with the compaction ${when}`,
  cached: (n: string) => `${n} tokens cached`,
  reread: (n: string) => `next prompt re-reads ${n} tokens`,
  underMinute: 'under a minute',
  /** What the ring is, for someone who never heard of a prompt cache: under its words on hover. */
  why: 'Claude reads a conversation cheaply only for a while after its last message; after that, the next message pays for all of it again.',
  /** The order that puts the caches closest to expiring first. */
  order: 'Cache: soonest to expire',
  /** The filter that keeps the sessions whose cache is alive. */
  aliveFilter: 'Cache alive',
} as const;

/**
 * The page of the Claude Code sessions Vitrine runs itself (hosted sessions), each shown in its
 * terminal (a chat view may join it). The board shows every Claude session's work; this page is
 * where the ones running here are worked with: SESSIONS_ABOUT says so wherever both could be
 * meant. Its own labels (the list, a terminal's states and actions, the dialogs that start or
 * import one) are in glossary-terminal.ts, which loads with the pages that show them.
 */
export const SESSIONS_PAGE = 'Sessions';
export const SESSIONS_ABOUT = 'Claude Code running in Vitrine';
/** Starting one, from the Sessions page or from a ticket's page. */
export const NEW_SESSION = 'New session';

/** The phone layout's own words (components/phone-bar.tsx, docs/web.md "On a phone"). */
/** The palette (⌘K), as its dialog, the shortcuts and a phone's More sheet name it. */
export const PALETTE_NAME = 'Go to a session, a page or an action, or search everything';

export const PHONE = {
  /** The bottom bar, for a screen reader. */
  bar: 'Pages',
  /** The bar's last entry, which opens the sheet of the rest. */
  more: 'More',
  moreTitle: 'More pages and actions',
  /** That sheet's two groups. */
  morePages: 'Pages',
  moreActions: 'Actions',
  /** The palette there, in one line. */
  palette: 'Go to or search anything',
  /** Asks again for everything on screen: a phone has no pull to refresh. */
  refresh: 'Refresh',
  /** The header's one menu on a phone, holding the views and the session's actions. */
  sessionMenu: 'Views and actions',
  /** The views' group in that menu. */
  views: 'View',
  /** The bar's More while a session is open: the group that leads to its one menu. */
  thisSession: 'This session',
  /** Under a sheet of actions, on a card of its own: closes it. */
  cancel: 'Cancel',
} as const;
/**
 * The header's session switcher (features/switcher/): the Sessions list in a popover, shown while
 * the column's list is out of sight. Its button, its key and the palette say its name.
 */
export const SWITCHER = {
  name: 'Switch session',
  find: 'Find a session',
  none: 'No session matches.',
  loading: 'Loading the sessions…',
  current: 'open now',
  unseen: 'new since you looked',
  all: 'All sessions',
} as const;

/**
 * What a session needs the owner to do outside the conversation (post a comment, send a
 * message, do a step by hand), one item per thing; and the page that lists them with the open
 * questions of every session. The rest of their words are in glossary-todo.ts, which loads with
 * the pages that show them.
 */
export const ACTION_ITEMS = 'Action items';
export const TODO_PAGE = 'To do';
export const TODO_ABOUT = 'what sessions need you to do outside the chat, and their questions';

/**
 * What happened that is worth knowing, as notifications read and dismissed: the sidebar's entry,
 * its count and the mark on a session's card and row. The rest of its words are in
 * glossary-inbox.ts, which loads with the Inbox's page.
 */
export const INBOX_PAGE = 'Inbox';
export const INBOX_ABOUT = 'what happened that is worth knowing';
/** The mark on a session: unread notifications about it, a warning among them. */
export const inboxMarkLabel = (n: number, warning: boolean) =>
  `${n} unread in ${INBOX_PAGE}${warning ? ', a warning among them' : ''}`;

/**
 * The Claude Code skills this machine's sessions load: personal, each project's, each plugin's.
 * The rest of their words are in glossary-skills.ts, which loads with the Skills page.
 */
/** The heavy-use mark on a session's card and row (docs/usage.md); the rest is in glossary-usage.ts. */
export const HEAVY = {
  factor: (times: string) => `${times}x usual`,
  /** The same on a row of the Sessions list, where its sentence is on hover. */
  times: (times: string) => `${times}x`,
  label: (factor: string) => `Heavy use: ${factor} for your sessions`,
  agentLabel: (factor: string) => `Heavy use: a subagent at ${factor} for its kind`,
  /** What the flame means, under its words on hover. */
  why: 'It uses far more tokens than your sessions usually do, so your plan’s limits come sooner.',
};

/**
 * What sessions suggest the sessions after them be told (docs/improvements.md): the column's
 * entry and the palette. The rest of its words are in glossary-improvements.ts.
 */
export const IMPROVEMENTS_PAGE = 'Improvements';
/**
 * The reviewer's two actions the palette offers, by the names the Improvements page's buttons
 * use (docs/improvements.md, "Deciding").
 */
export const IMPROVE_ACTIONS = {
  reviewNow: 'Review now',
  reviewNowWords: 'reviewer batch suggestions improvements start run',
  approveRest: 'Approve the rest',
  approveRestWords: 'improvements batch changes approve all reviewer decide',
  applyAll: 'Apply all approved',
  applyAllWords: 'improvements apply write approved changes files instructions skills undo',
  pruneNow: 'Prune now',
  pruneNowWords: 'improvements prune rules loop budget review cost recurrence reviewer',
  auditNow: 'Audit now',
  auditNowWords: 'prompt audit doctor instructions skills claude md check outdated conflicting',
} as const;

/**
 * Logins and 2FA secrets in one encrypted file (docs/vault.md): the column's entry. The rest of
 * its words are in glossary-vault.ts.
 */
export const VAULT_PAGE = 'Vault';

export const SKILLS_PAGE = 'Skills';
export const MAP_PAGE = 'Map';
/** In the palette; on the Map itself it is under Show. */
export const MAP_TIDY = 'Tidy up the map';
export const MAP_ABOUT = 'All sessions at once, and how they relate';
export const SKILLS_ABOUT = 'the skills Claude Code loads in your sessions';

/**
 * What a running session is doing now, in two or three words, from its newest tool call (its row
 * on the Sessions page, its terminal's bar, its board card and page). The panel that lists the
 * calls is ACTIVITY; the rest of its words are in glossary-activity.ts, which loads with it.
 */
export const DOING = {
  command: 'Running a command',
  editing: 'Editing files',
  reading: 'Reading files',
  searching: 'Searching the code',
  web: 'Searching the web',
  fetching: 'Reading a web page',
  subagent: 'Waiting for a subagent',
  browser: 'Using a browser',
  planning: 'Planning',
  asking: 'Asking you',
  skill: 'Using a skill',
  tool: 'Using a tool',
} as const;
/** The mark on a session while it drives a browser: the same words as DOING.browser. */
export const USING_BROWSER = DOING.browser;

/**
 * The helper: a small Claude conversation of the app's own that finds sessions, opens pages and
 * changes settings. Its button and key are on every page; the rest of its words are in
 * glossary-helper.ts, which loads with its panel.
 */
export const HELPER = 'Helper';
export const ASK_HELPER = 'Ask the helper';
/** The helper's panel as a part of the page that can fail on its own (its error box). */
export const HELPER_PART = 'The helper';

/**
 * The master agent's page: one chat that knows every session and manages them. Its sidebar entry
 * and palette entry say this; the rest of its words are in glossary-master.ts, with its page.
 */
export const MASTER = 'Master';
/** The master's Memory page, as the palette names it; its own words are in glossary-master.ts. */
export const MASTER_MEMORY = 'Master memory';
/** The master's one-off check-in, as the Master page's button and the palette name it. */
export const CHECK_IN_NOW = 'Check in now';
/** What a failed Check in now says before why. */
export const CHECK_IN_FAILED = 'No check-in';

/**
 * The page when even the error page could not load (its chunk is away with the server): it loads
 * with the board. The other words of error surfaces are in glossary-errors.ts, which uses these.
 */
export const PLAIN_ERROR = {
  title: 'This page could not be shown',
  hint: 'Reload to try again. If Vitrine’s server stopped, start it with vitrine serve.',
  /** The same on a paired device. */
  hintOnDevice: 'Reload to try again. The Mac may be asleep, or Vitrine stopped.',
  reload: 'Reload',
  part: 'This part of the page could not be shown.',
};
/** The board's own answer failed (its error box says why). */
export const BOARD_FAILED = 'The board could not be loaded';

/**
 * An empty list's one line (components/empty-state.tsx, EmptyLine), on the pages without a
 * glossary file of their own; the others keep theirs beside their words.
 */
export const EMPTY = {
  projects: 'No projects yet. One appears with the first session that runs in its folder.',
  projectSessions: 'No session has run here yet.',
  projectTickets: 'No ticket mentioned by its sessions.',
  projectPulls: 'No pull request opened or mentioned yet.',
  workSessions: 'No session has worked on it.',
  workPulls: 'No pull request carries it yet.',
  trash: 'The trash is empty.',
  search: (q: string) => `Nothing matches “${q}”.`,
  /** Search held to one kind; its action shows every kind, as the chip of that name does. */
  searchKind: (q: string, kind: string) => `Nothing matches “${q}” among ${kind.toLowerCase()}.`,
  searchAll: 'Everything',
  /** A session's Evidence with nothing in it; what to type follows, set as a phrase. */
  evidence: 'Nothing to show yet. Ask the session:',
};
