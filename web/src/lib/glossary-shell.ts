// The words the first load needs: the column's entries, the phone's bar, the header, the error page.
// Apart from glossary.ts, whose other words come with the pages that say them: a module the first
// load imports goes into it whole (docs/web.md, "Lazy chunks and the first-load budget"). The pages
// take these from glossary.ts, which exports them too; the shell's own modules import this file, and
// lib/first-load.test.ts fails when one imports the other.

/** Why an act is not offered on a paired device: what the server answers it (src/server/gate.ts). */
export const ONLY_ON_MAC = 'Only on the Mac.';
/** A setting's change the server refused or never got. */
export const SETTING_NOT_SAVED = 'Could not save the setting';
/**
 * The full history of what sessions produced, every session's card (`/everything`, the board's
 * page), and the root of the breadcrumbs of the pages under it: a session, a ticket.
 */
export const EVERYTHING = 'Everything';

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
  /** The Search page (`/`), which the palette leads to. */
  search: 'Search everything',
  /** What the rail's Search and a phone's open: the palette. Its key follows where there is one. */
  palette: 'Search and commands',
  /** The word under Search's icon, short for its name. */
  searchWord: 'Search',
  days: 'Day by day',
  projects: 'Projects',
  usage: 'Usage',
  /** What was refused, across sessions: the word of @shared/blocked-words, which loads later. */
  blocked: 'Blocked',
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
export const PHONE = {
  /** The bottom bar, for a screen reader. */
  bar: 'Pages',
  /** The bar's last entry, which opens the sheet of the rest. */
  more: 'More',
  moreTitle: 'More pages and actions',
  /** That sheet's two groups. */
  morePages: 'Pages',
  moreActions: 'Actions',
  /** The palette's field there, in one line. */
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

/** What waits on the owner, of every session; the rest of its words are in glossary-todo.ts. */
export const TODO_PAGE = 'To do';
export const TODO_ABOUT = 'what sessions need you to do outside the chat, and their questions';

/**
 * What happened that is worth knowing, as notifications read and dismissed: the sidebar's entry,
 * its count and the mark on a session's card and row. The rest of its words are in
 * glossary-inbox.ts, which loads with the Inbox's page.
 */
export const INBOX_PAGE = 'Inbox';
export const INBOX_ABOUT = 'what happened that is worth knowing';

/**
 * What sessions suggest the sessions after them be told (docs/improvements.md): the column's
 * entry and the palette. The rest of its words are in glossary-improvements.ts.
 */
export const IMPROVEMENTS_PAGE = 'Improvements';

/**
 * Logins and 2FA secrets in one encrypted file (docs/vault.md): the column's entry. The rest of
 * its words are in glossary-vault.ts.
 */
export const VAULT_PAGE = 'Vault';

/**
 * The Claude Code skills this machine's sessions load: personal, each project's, each plugin's.
 * The rest of their words are in glossary-skills.ts, which loads with the Skills page.
 */
export const SKILLS_PAGE = 'Skills';
export const SKILLS_ABOUT = 'the skills Claude Code loads in your sessions';

export const MAP_PAGE = 'Map';
export const MAP_ABOUT = 'All sessions at once, and how they relate';

/** The agenda and the calendar; the rest of their words are in glossary-reminders.ts. */
export const CALENDAR_PAGE = 'Calendar';
/** What runs on a schedule; the rest of its words are in glossary-routines.ts. */
export const ROUTINES_PAGE = 'Routines';

export const ASK_HELPER = 'Ask the helper';
/** The helper's panel as a part of the page that can fail on its own (its error box). */
export const HELPER_PART = 'The helper';

/**
 * The master agent's page: one chat that knows every session and manages them. Its sidebar entry
 * and palette entry say this; the rest of its words are in glossary-master.ts, with its page.
 */
export const MASTER = 'Master';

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
