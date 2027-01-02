// The Inbox's words (docs/inbox.md): its page, its rows, the notice strip and the toasts. Loaded
// only with them; the page's name and the mark on a session's card are in glossary.ts, since they
// show with the board. A kind's name is its label in src/shared/inbox-kinds.ts.
import { inboxKind } from '@shared/inbox-kinds';
import type { InboxSeverity } from '@shared/types';
import { INBOX_PAGE, TODO_PAGE } from './glossary';

export { INBOX_ABOUT, INBOX_PAGE } from './glossary';

export const INBOX = {
  intro: `What happened that is worth knowing. Nothing here waits on you: that is ${TODO_PAGE}.`,
  /** The page's own menu: what the bar has no room for, and the Guide's page about it. */
  pageMenu: 'Inbox options',
  aboutPage: 'About this page',
  kindsLink: 'Which kinds come in',
  /** What stands on a phone's page of one notice once it is gone. */
  notHere: 'This notification is no longer in the Inbox.',
  kept: (days: number) => `A notification goes ${days} days after it last came in.`,
  /** Unread sessions on the board: the other "new", one click away. */
  unreadSessions: (n: number) =>
    `${n} ${n === 1 ? 'session has' : 'sessions have'} something new since you last looked`,
  unreadSessionsLink: 'See them on the board',
  show: 'Show',
  all: 'All',
  unread: 'Unread',
  dismissedView: 'Dismissed',
  search: 'Search the Inbox',
  /** The search field's hint; its words are found in dismissed ones too. */
  searchHint: 'Search, dismissed ones too',
  leaveSearch: 'Close the search',
  finding: 'Searching the Inbox',
  findFailed: 'Could not search the Inbox.',
  showMore: 'Show more',
  bringBack: 'Bring back',
  broughtBack: 'Brought back',
  kind: 'Kind',
  anyKind: 'Every kind',
  group: 'Group',
  byDay: 'By day',
  bySession: 'By session',
  /** The heading of those about no session. */
  ofNoSession: 'Vitrine',
  untitled: 'A session without a title',
  dismissThese: 'Dismiss these',
  dismissedThese: (n: number) => `Dismissed ${n} ${n === 1 ? 'notification' : 'notifications'}`,
  /** Over the list while it shows one session's. */
  onlySession: (title: string) => `Only ${title}`,
  everySession: 'Show every session',
  severity: 'Severity',
  severityAny: 'Any',
  severityNotice: 'Notices and warnings',
  severityWarning: 'Warnings',
  /** One word each, beside a row's icon (a warning also has its own icon). */
  severityWord: { info: 'Info', notice: 'Notice', warning: 'Warning' } satisfies Record<
    InboxSeverity,
    string
  >,
  unreadMark: 'Unread',
  /** A mark's word, for a screen reader and its tooltip, where the kind's name does not say it. */
  markWord: { failed: 'Failed', waiting: 'Warning', done: 'Finished' },
  /** A group's read notices of the kinds kept quiet, as one line, and what that line leads to. */
  quietMany: (n: number) => `${n} quiet`,
  quietAbout: 'Vitrine’s own housekeeping: kept here, and folded into one line once read.',
  showThem: 'Show them',
  hideThem: 'Hide them',
  dismissThem: 'Dismiss them',
  times: (n: number) => `${n} times`,
  timesShort: (n: number) => `×${n}`,
  lastAt: (when: string) => `Last ${when}`,
  firstAt: (when: string) => `first ${when}`,
  from: (session: string) => `Sent by ${session}`,
  fromOutside: 'Sent from outside a session',
  about: 'About',
  goTo: (what: string) => `Open ${what}`,
  /** Where it is about a session, which the line or the title names already. */
  openSession: 'Open the session',
  /** The row's own text, opened in place (Enter), or closed again. */
  readHere: 'Read it here',
  closeIt: 'Close it',
  gone: 'no longer there',
  /** What can be done about it here: the key's name, whatever the act of the notice at hand. */
  act: 'Do it now',
  /** Its matter is over: nothing is left to do about it. */
  settled: 'Settled',
  /** A proposed routine, read before it is accepted. */
  readFirst: 'Shows its whole prompt, folder and times first',
  proposalLoading: 'Loading the proposal',
  proposalFailed: 'Could not load the proposal; its own page has it.',
  nextTimes: 'Next times',
  permissions: 'Permissions',
  /** Finished work: the session's newest picture, and what it made since its prompt. */
  newestPicture: 'Its newest picture',
  newestVideo: 'Its newest video',
  made: 'Made',
  thePrompt: 'the prompt',
  theCommand: 'the command',
  markRead: 'Mark read',
  markUnread: 'Mark unread',
  markAllRead: 'Mark all read',
  readMany: (n: number) => `Marked ${n} ${n === 1 ? 'notification' : 'notifications'} read`,
  nothingUnread: 'Nothing here is unread',
  dismiss: 'Dismiss',
  dismissAllRead: 'Dismiss read',
  dismissAllReadLong: 'Dismiss every read notification',
  mute: (kind: string) => `Mute “${kind}”`,
  muteName: 'Mute',
  muteHint: 'Notifications of this kind stop coming in. Settings, Inbox turns them back on.',
  muteSession: 'Mute this session',
  muteSessionHint: 'What is raised about it or by it arrives read. Its warnings still count.',
  unmuteSession: 'Count this session again',
  unmuteSessionHint: 'What is raised about it arrives unread again.',
  unmuteOf: (title: string) => `Count again: ${title}`,
  noneMuted: 'None muted.',
  quiet: (kind: string) => `Keep “${kind}” quiet`,
  quietName: 'Keep quiet',
  quietHint: 'New ones arrive read and are not counted. A warning always counts.',
  loud: (kind: string) => `Count “${kind}” again`,
  loudHint: 'New ones arrive unread again.',
  // toasts after an action
  mutedSession: 'Muted this session',
  unmutedSession: 'This session counts again',
  madeQuiet: (kind: string) => `Kept “${kind}” quiet`,
  madeLoud: (kind: string) => `“${kind}” counts again`,
  dismissed: 'Dismissed',
  dismissedMany: (n: number) => `Dismissed ${n} read ${n === 1 ? 'notification' : 'notifications'}`,
  dismissedQuiet: (n: number) => `Dismissed ${n} quiet notifications`,
  nothingRead: 'Nothing read to dismiss',
  muted: (kind: string) => `Muted “${kind}”`,
  /** The toast's way back after a dismiss. */
  undo: 'Undo',
  restoreFailed: 'Could not bring it back',
  failed: 'Could not change it',
  // empty and loading
  loading: 'Loading the Inbox',
  empty: 'Nothing new.',
  /** While nothing ever came: what the page is for. */
  nothingYet: 'Finished work, problems and limits show here as sessions report them.',
  emptyFiltered: 'Nothing matches these filters.',
  emptyFound: (words: string) => `Nothing matches “${words}”.`,
  emptyDismissed: (days: number) => `Nothing dismissed in the last ${days} days.`,
  dismissedLately: (n: number, more: boolean) =>
    `${n}${more ? ' or more' : ''} dismissed in the last seven days.`,
  dismissedLink: 'Show them',
  showAll: 'Show everything',
  // the notice strip on a session's page and terminal bar
  strip: 'Warnings about this session',
  stripMore: (n: number) => `${n} more in ${INBOX_PAGE}`,
  // toasts of new warnings
  open: 'Open',
  // the list's keys, for the shortcuts overlay's group
  keysTitle: INBOX_PAGE,
} as const;

/** A kind's name; a kind this build does not know reads as a note. */
export const kindLabel = (kind: string): string => inboxKind(kind)?.label ?? 'Note';

/** A permission prompt declined while the owner was away (docs/chat.md), allowed from its notice. */
export const DECLINED = {
  allow: 'Allow it now and tell the session',
  allowNote:
    'The session is told, and woken when it sleeps. That one command then runs once without asking, within the hour.',
  allowed: 'Allowed: the session is told',
  failed: 'Could not allow it',
} as const;

/** Settings, Inbox: what becomes of each kind. */
export const INBOX_KIND_CHOICE = {
  title: 'Kinds of notification',
  about:
    'Counted arrives unread. Quiet is kept, arrives read and is not counted, except a warning, which always counts. Off is not kept at all.',
  words: { counted: 'Counted', quiet: 'Quiet', off: 'Off' },
} as const;
