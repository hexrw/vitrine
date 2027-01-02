// The words of the rows' menus (docs/web.md, "Where an action lives"): what a right-click, the
// menu key, Shift+F10, a long press or a row's "more" button offers, in the same words as the
// buttons, keys and palette entries that do the same. Loaded with the menus, never with the
// board's first paint. A word that names a page's own concept (Done, Keep awake, Dismiss) stays in
// that page's glossary and the menu imports it from there.

export const ROW_MENU = {
  /** The visible button that opens a row's menu, after the row's name. */
  more: 'more',
  moreFor: (name: string) => `${name}: more`,
  /** The menu's own name, for a screen reader. */
  menuFor: (name: string) => `Actions for ${name}`,
  menuForMany: (n: number) => `Actions for ${n} chosen`,
  open: 'Open',
  typeHere: 'Type in the session',
  /** The row's submenu for the places it opens in other than here, and its entries' short words. */
  openElsewhere: 'Open elsewhere',
  openIn: { tab: 'In a new tab', page: 'Its session page', project: 'Its project' },
  openTab: 'Open in a new tab',
  showOnMap: 'Show on the map',
  /** A session's own notices, in the Inbox (docs/inbox.md). */
  notices: (n: number) => `Its notifications, ${n} unread`,
  openProject: 'Open the project',
  /** A project's tickets by status (features/tickets/), from its heading. */
  openTickets: 'Open its tickets',
  /** The icon picker, for a session or a project (features/icons/icon-picker.tsx). */
  changeIcon: 'Change icon…',
  changeIconFor: (name: string) => `Change icon: ${name}`,
  openSessionPage: 'Open the session page',
  openInSessions: 'Open in Sessions',
  openTicket: 'Open the ticket',
  answer: 'Answer',
  answerNote: 'Opens it with its Activity panel, where what it waits on is answered',
  answerOnPage: 'Opens its page, where its question is answered',
  sendAnswers: 'Send answers now',
  markRead: 'Mark as read',
  /** A reminder linked to this session (docs/scheduling.md, "Reminders and events"). */
  remind: 'Remind me…',
  makeRoutine: 'Make a routine from this…',
  /** A session's submenu of what is rarely needed (lib/session-menu.ts, withMore). */
  moreMenu: 'More',
  /** Its submenu of how it goes on with nobody there. */
  byItselfMenu: 'On its own',
  /** The row's Copy submenu, and the short words of its entries there (each named in full too). */
  copyMenu: 'Copy',
  copyIn: { id: 'The id', resume: 'Resume command', path: 'Folder path' },
  copyId: 'Copy the id',
  copyPath: 'Copy the path',
  copyName: 'Copy the name',
  copyResume: 'Copy resume command',
  /** The same on a paired device, whose clipboard is not the Mac's: where each is of use. */
  onMac: {
    copyIn: { resume: 'Resume command, for a terminal on the Mac', path: 'Folder path on the Mac' },
    copyPath: 'Copy the path on the Mac',
    copyResume: 'Copy resume command, for a terminal on the Mac',
  },
  /** The session page's menu: its address, and its pull request. */
  copyLink: 'Copy link',
  openPr: 'Open the pull request',
  copyText: 'Copy the text',
  copyKey: 'Copy the ticket key',
  copied: (what: string) => `Copied ${what}`,
  refused: 'The browser refused the clipboard',
  /** What was copied, for the confirmation. */
  what: {
    id: 'the id',
    path: 'the path',
    resume: 'the resume command',
    text: 'the text',
    name: 'the name',
    key: 'the ticket key',
    draft: 'the draft',
    command: 'the command',
  },
  // why an entry cannot run now
  noDaemon: 'The session daemon is not running',
  neverRan: 'It never ran here: nothing to copy yet',
  noClaudeSession: 'Its Claude session is not known yet',
  noSelection: 'Select text in the terminal first',
  saving: 'Saving a change to it',
  notHere: 'Vitrine does not run it, so answers go with your next prompt',
  // several rows chosen at once
  wakeMany: (n: number) => `Wake ${n}`,
  stopMany: (n: number) => `Stop ${n}`,
  bringBackMany: (n: number) => `Bring back ${n}`,
  keepAwakeMany: (n: number) => `Keep ${n} awake`,
} as const;

/** The desktop app's Open in … for a session's folder and its files (lib/open-with.ts). */
export const OPEN_WITH = {
  openIn: (program: string) => `Open in ${program}`,
  terminal: 'Open in terminal',
  showIn: (files: string) => `Show in ${files}`,
  finder: 'Finder',
  /** The file manager on Linux, whichever the desktop has. */
  files: 'Files',
  refused: 'The desktop app did not open it',
} as const;

/** The palette's list of what the page offers for what it shows. */
export const PAGE_ACTION = {
  on: 'on',
  off: 'off',
} as const;

/** The "i" beside a control that explains it (components/explain.tsx). */
export const EXPLAIN = { about: (name: string) => `About ${name}` } as const;
