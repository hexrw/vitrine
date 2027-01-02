// The simple mode and Advanced mode: the one table that says, for every page, entry of the
// column, palette entry, key, row or page action and Settings group, whether the simple mode shows
// it. The column, the palette, the keys and their ? overlay, the menus and the Settings page read
// it through one hook (hooks/use-mode.ts); `modes.test.ts` fails when a route, a palette entry, a
// key or a menu entry has no answer here. Hidden is not removed: a hidden page opened by its
// address still works (with one line saying it is part of Advanced mode), and what it shows keeps
// being recorded; the hooks, the heavy slot and archiving run as before.
//
// Advanced mode is the `advancedMode` setting (src/shared/settings-registry.ts); a browser may
// keep its own choice, and a phone is always simple, paired or not (lib/device.ts). The mode itself
// and the answers the column needs (pages, its buttons, keys, parts of a page) are in modes-shell.ts,
// which the first load carries; this file, with the rest, exports them too. Types only from the
// other modules it names.

import type { AppSettings, SettingGroupId } from '@shared/types';
import type { ReminderAction } from './agenda';
import type { MessageAction } from './branch';
import type { ComposioAppAction } from './composio-apps';
import type { InboxAction, InboxPageAction } from './inbox-menu';
import type { ShortcutId, ShortcutScope } from './keymap';
import type { LessonAction, StepAction } from './long';
import {
  type Belongs,
  KEYS,
  type ModeContext,
  type PagePath,
  shows,
  type Table,
} from './modes-shell';
import type { PreparedAction } from './prepared-prompts';
import type { SavedAction } from './saved-prompts';
import type { BarAction, ChoiceAction, HeadingAction, PageAction } from './session-menu';
import type { MemberAction, TeamPageAction } from './team-page';
import type { TodoAction } from './todo-menu';

export * from './modes-shell';

/** The palette's pages and actions (features/palette/command-palette.tsx), by id; `x:` ids by prefix. */
export const PALETTE = {
  board: 'advanced',
  'board-layout': 'advanced',
  'columns-layout': 'advanced',
  'list-layout': 'advanced',
  'tickets-group': 'advanced',
  'sessions-group': 'advanced',
  blocked: 'both',
  terminals: 'both',
  'new-session': 'both',
  'next-needs': 'both',
  'herdr-import': 'advanced',
  'new-session-github': 'both',
  inbox: 'both',
  unread: 'advanced',
  search: 'both',
  days: 'advanced',
  projects: 'advanced',
  usage: 'both',
  limits: 'both',
  data: 'mac',
  storage: 'advanced',
  worktrees: 'advanced',
  guide: 'both',
  settings: 'both',
  notifications: 'both',
  // Settings' Remote access, and Pair a device there: in both modes, as the group is.
  'remote-access': 'both',
  'remote-pair': 'both',
  'keep-mac-awake': 'both',
  'restart-session-daemon': 'both',
  // Settings' Computers, and the two halves of linking there (left out on a paired device).
  computers: 'both',
  'computer-link': 'both',
  'computer-let-in': 'both',
  // Settings' Connections (the providers' section): Advanced mode's.
  connections: 'advanced',
  'connection-add': 'mac',
  // Settings' Composio group and its apps' Connect: Advanced mode's.
  composio: 'advanced',
  'composio-connect': 'mac',
  master: 'advanced',
  'master-memory': 'advanced',
  'master-earlier': 'advanced',
  'master-check-in': 'mac',
  helper: 'both',
  // Reminders live on the Calendar page.
  remind: 'advanced',
  calendar: 'advanced',
  map: 'both',
  'map-screens': 'both',
  // Places are made at a desk.
  'map-tidy': 'advanced',
  routines: 'advanced',
  'new-routine': 'advanced',
  agenda: 'advanced',
  improvements: 'advanced',
  'improve-review-now': 'advanced',
  'improve-audit-now': 'advanced',
  'improve-approve-rest': 'advanced',
  'improve-apply-all': 'mac',
  'improve-prune-now': 'mac',
  vault: 'vault',
  // Offered while a session is long-living.
  'long-pause-all': 'both',
  'vault-lock': 'vault',
  'vault-new-entry': 'vault',
  'vault-new-mailbox': 'vault',
  'vault-import': 'vault',
  'vault-export': 'vault',
  'vault-recovery-key': 'vault',
  // The chat's prompt box on screen: prepared and saved prompts, basic chat.
  'prompt-send-now': 'both',
  'prompt-set-aside': 'both',
  'prompt-prepared': 'both',
  'prompt-saved': 'both',
  'prompt-speak': 'both',
  todo: 'both',
  // The needs-you panel; on a phone To do serves, and the palette leaves it out.
  panel: 'both',
  skills: 'advanced',
  trash: 'advanced',
  sidebar: 'both',
  // The header's session switcher (docs/web.md, "The header").
  switcher: 'both',
  light: 'both',
  dark: 'both',
  system: 'both',
  keys: 'both',
  // The switch between the modes.
  mode: 'both',
  // A project's page, its tickets, and a new session in its folder.
  'project:': 'advanced',
  'tickets:': 'mac',
  'new-in:': 'both',
  // A team's page; making one is arranging the list, as a group is.
  'team:': 'both',
  'new-team': 'advanced',
  'message-team:': 'both',
  // Carry on after the Mac slept, one entry per session with a held carry-on.
  'carry-on:': 'both',
} as const satisfies Table<string>;

export type PaletteId = keyof typeof PALETTE;

/**
 * The menus of the pages the simple mode shows (docs/web.md, "Where an action lives"), each entry
 * by its id. The palette lists the open session's entries from the same menus, so it follows.
 */
export const MENUS: {
  session: Table<BarAction>;
  choice: Table<ChoiceAction>;
  heading: Table<HeadingAction>;
  team: Table<TeamPageAction>;
  member: Table<MemberAction>;
  page: Table<PageAction>;
  todo: Table<TodoAction>;
  inbox: Table<InboxAction>;
  inboxPage: Table<InboxPageAction>;
  reminder: Table<ReminderAction>;
  composioApp: Table<ComposioAppAction>;
  prepared: Table<PreparedAction>;
  message: Table<MessageAction>;
  saved: Table<SavedAction>;
  lesson: Table<LessonAction>;
  longStep: Table<StepAction>;
} = {
  // A lesson of a long-living session, on its page (lib/long.ts).
  lesson: {
    edit: 'both',
    pin: 'both',
    unpin: 'both',
    keep: 'both',
    drop: 'both',
    suggest: 'both',
    share: 'both',
    unshare: 'both',
    versions: 'both',
  },
  // A step a long-living session has left, on its page: in both modes, as its memory is.
  longStep: { first: 'both', later: 'both', edit: 'both', done: 'both', drop: 'both' },
  // The Sessions list's rows and the open session's bar.
  session: {
    open: 'both',
    focus: 'both',
    showChat: 'both',
    showTerminal: 'both',
    find: 'both',
    openElsewhere: 'both',
    openTab: 'both',
    // Its folder in the person's own programs: only ever in the desktop app, in either mode.
    openEditor: 'both',
    openTerminal: 'both',
    openFiles: 'both',
    notices: 'both',
    // The Activity panel.
    activity: 'advanced',
    full: 'both',
    // Fit to this phone: only ever on a paired device, in either mode.
    fitPhone: 'both',
    list: 'both',
    sessionPage: 'both',
    // The project's page.
    project: 'advanced',
    answer: 'both',
    sendAnswers: 'both',
    wake: 'both',
    stop: 'both',
    interrupt: 'both',
    continue: 'both',
    keepGoing: 'both',
    // Self-compaction and accepting prompts by themselves: their settings are Advanced mode's.
    compact: 'advanced',
    startFresh: 'advanced',
    wakeUpNow: 'both',
    cancelWakeUp: 'both',
    // A sleep or an archive the session asked for itself, taken back.
    cancelSelf: 'both',
    // Carry on after the Mac slept: how a stopped session continues, in both modes.
    carryOn: 'both',
    remind: 'advanced',
    // Its page, Routines, is Advanced mode's.
    makeRoutine: 'advanced',
    keepAwake: 'both',
    limitCarryOn: 'both',
    autoAccept: 'advanced',
    declineAway: 'advanced',
    // A session of days or weeks; a phone, always simple, makes one normal again.
    makeLong: 'both',
    backToNormal: 'both',
    pauseLong: 'both',
    goOnLong: 'both',
    // What an Agent SDK session runs with, which its header shows in both modes.
    setMode: 'both',
    setModel: 'both',
    // Between a terminal and the Agent SDK, as New session's Runs in is in both modes.
    withoutTerminal: 'both',
    inTerminal: 'both',
    rename: 'both',
    changeIcon: 'both',
    newHere: 'both',
    // A copy of the conversation as a session of its own.
    branch: 'both',
    // A question answered by a copy that is never saved: a phone asks too, always simple as it is.
    ask: 'device',
    // Grouping the list.
    moveToGroup: 'advanced',
    newGroup: 'advanced',
    leaveGroup: 'advanced',
    // Teams: making and arranging them is Advanced mode's; what a session made can be opened, and a
    // session taken out of it, in both.
    // The submenu, which goes with its entries.
    team: 'both',
    addToTeam: 'advanced',
    newTeam: 'advanced',
    makeLead: 'advanced',
    leaveTeam: 'both',
    showOnMap: 'both',
    openTeam: 'both',
    choose: 'both',
    markRead: 'both',
    done: 'both',
    bringBack: 'both',
    copy: 'both',
    copyReply: 'both',
    copyPieces: 'both',
    copyId: 'both',
    copyResume: 'both',
    copyPath: 'both',
    removeForGood: 'both',
    remove: 'both',
    copyPlain: 'both',
    copyShown: 'both',
    asShown: 'both',
  },
  choice: {
    wakeAll: 'both',
    stopAll: 'both',
    keepAwakeAll: 'both',
    doneAll: 'both',
    bringBackAll: 'both',
    moveToGroup: 'advanced',
    newGroup: 'advanced',
    leaveGroup: 'advanced',
    // The submenu, which goes with its entries.
    team: 'both',
    addToTeam: 'advanced',
    newTeam: 'advanced',
    leaveTeam: 'both',
    leaveOut: 'both',
    clear: 'both',
    removeForGoodAll: 'both',
  },
  // A heading of the list: a project's or a group's. Making and ordering groups is Advanced
  // mode's; a group made before can still be renamed and removed.
  heading: {
    fold: 'both',
    newHere: 'both',
    newGroup: 'advanced',
    openProject: 'advanced',
    openTickets: 'mac',
    changeIcon: 'both',
    rename: 'both',
    moveUp: 'advanced',
    moveDown: 'advanced',
    remove: 'both',
    // A team's heading, whoever made the team.
    openTeam: 'both',
    newInTeam: 'both',
    renameTeam: 'both',
    endTeam: 'both',
    messageTeam: 'both',
    pauseTeam: 'both',
    goOnTeam: 'both',
    teamOfGroup: 'advanced',
  },
  // A team's page. A session can make a team by itself, so whoever meets one can write to it, hold it
  // and stop all of it, whatever the mode.
  team: {
    newInTeam: 'both',
    messageTeam: 'both',
    pauseTeam: 'both',
    goOnTeam: 'both',
    stopTeam: 'both',
    archiveTeam: 'both',
    renameTeam: 'both',
    changeIcon: 'both',
    endTeam: 'both',
  },
  // A member's card there. Who leads it is arranging the team, as on the list.
  member: {
    open: 'both',
    sessionPage: 'both',
    giveTask: 'both',
    messageMember: 'both',
    makeLead: 'advanced',
    leaveTeam: 'both',
  },
  // A session's own page.
  page: {
    rename: 'both',
    copyResume: 'both',
    copyLink: 'both',
    openPr: 'both',
    openEditor: 'both',
    openTerminal: 'both',
    openFiles: 'both',
    changeIcon: 'both',
    remind: 'advanced',
    // Its page, Routines, is Advanced mode's.
    makeRoutine: 'advanced',
    carryOn: 'both',
    makeLong: 'both',
    backToNormal: 'both',
    pauseLong: 'both',
    goOnLong: 'both',
    continueHere: 'both',
    archive: 'both',
    bringBack: 'both',
  },
  todo: {
    session: 'both',
    terminal: 'both',
    link: 'both',
    close: 'both',
    drop: 'both',
    reopen: 'both',
    change: 'both',
    default: 'both',
    later: 'both',
    back: 'both',
    select: 'both',
    history: 'both',
    copyText: 'both',
    copyDraft: 'both',
  },
  inbox: {
    run: 'both',
    resume: 'both',
    accept: 'both',
    decline: 'both',
    wake: 'both',
    carryOn: 'both',
    allow: 'both',
    // A team a session made: opened, or ended again.
    endTeam: 'both',
    openTeam: 'both',
    // A restart of the session daemon that a session asked for, called off.
    cancelRestart: 'both',
    open: 'both',
    go: 'both',
    read: 'both',
    dismiss: 'both',
    restore: 'both',
    copy: 'both',
    quiet: 'both',
    mute: 'both',
    muteSession: 'both',
  },
  // The Inbox's own menu, in its bar. Everything, where unread sessions are listed, is Advanced's.
  inboxPage: {
    readAll: 'both',
    dismissRead: 'both',
    unreadSessions: 'advanced',
    kinds: 'both',
    about: 'both',
  },
  // A reminder's or an event's row: the Calendar's agenda, To do, a session's page.
  reminder: { done: 'both', snooze: 'both', open: 'both', edit: 'both', cancel: 'both' },
  // A Composio app's row, in Settings' Composio group, which is Advanced mode's.
  composioApp: { reconnect: 'advanced', scope: 'advanced', mode: 'advanced', remove: 'advanced' },
  // A message of the chat.
  message: {
    branchHere: 'both',
    rewindHere: 'both',
    // Claude Code's own menu, in the terminal: Advanced mode's.
    restoreFiles: 'advanced',
    copyText: 'both',
  },
  // A prepared prompt's menu and a saved prompt's, at the chat's box: basic chat.
  prepared: {
    sendNow: 'both',
    edit: 'both',
    save: 'both',
    moveUp: 'both',
    moveDown: 'both',
    delete: 'both',
  },
  saved: { edit: 'both', moveProject: 'both', moveEverywhere: 'both', delete: 'both' },
};

export type MenuName = keyof typeof MENUS;

/**
 * The menus of the pages the simple mode hides, by their page: they follow it, so a hidden page
 * opened by its address keeps its whole menu.
 */
export const PAGE_MENUS = {
  card: '/everything',
  skill: '/skills/{-$id}',
  routine: '/routines',
  vaultEntry: '/vault',
  improvement: '/improvements',
  change: '/improvements',
  memory: '/master/memory',
  earlier: '/master/earlier',
  ticket: '/p/$id/tickets',
} as const satisfies Record<string, PagePath>;

/**
 * The keys, by screen: a screen's keys answer only while it shows, so those of a hidden page do
 * nothing unless the page is opened by its address. The ? overlay lists a hidden screen's keys
 * only while it is open.
 */
export const KEY_SCOPES: Table<ShortcutScope> = {
  everywhere: 'both',
  board: 'advanced',
  tickets: 'advanced',
  session: 'both',
  terminals: 'both',
  map: 'both',
  skills: 'advanced',
  inbox: 'both',
  todo: 'both',
  panel: 'both',
  calendar: 'advanced',
  routines: 'advanced',
  improvements: 'advanced',
  vault: 'vault',
  settings: 'both',
  player: 'both',
  lightbox: 'both',
};

/** The Settings page's own sections, which are not groups of the registry. */
export type SettingsSection = 'slot' | 'providers' | 'chat-hooks' | 'remote' | 'computers';

/**
 * The Settings page's groups. The simple mode keeps what a newcomer needs: the mode itself, how
 * the app looks, how sessions start and notify (browser notifications are in Sessions), what the
 * Inbox raises, and the chat view's hooks, without which a reply does not come line by line.
 */
export const SETTINGS_GROUPS: Table<SettingGroupId | SettingsSection> = {
  mode: 'both',
  appearance: 'both',
  sessions: 'both',
  notifications: 'both',
  inbox: 'both',
  'chat-hooks': 'both',
  // Remote access: how anyone sets a phone up, so in both modes; on a device only This device.
  remote: 'both',
  // Linked computers: found where the server's own words send a person, in either mode.
  computers: 'both',
  vault: 'vault',
  terminal: 'advanced',
  layout: 'advanced',
  board: 'advanced',
  retention: 'advanced',
  helper: 'advanced',
  master: 'advanced',
  compaction: 'advanced',
  usage: 'advanced',
  permissions: 'advanced',
  scheduling: 'advanced',
  composio: 'advanced',
  improvements: 'advanced',
  slot: 'advanced',
  // When this machine is loaded, what waits, and how many sessions run.
  load: 'advanced',
  providers: 'advanced',
  // Whoever added the app looks here for its keys.
  desktop: 'both',
};

/**
 * The settings of a long group that the simple mode shows at a desk: what a newcomer looks for. Its
 * others stand behind More in Advanced mode, which names their sections. A search finds each of
 * them, one changed from its default stays on the page, and a phone or a paired device, which may
 * have no way to Advanced mode, shows them all. A group with no entry shows whole.
 */
export const SIMPLE_SETTINGS: Readonly<
  Partial<Record<SettingGroupId, readonly (keyof AppSettings)[]>>
> = {
  sessions: ['sessionDefaultView', 'sessionSleepAfterHours', 'keepMacAwake'],
};

/** Whether a setting of a group that shows stands on the page here, nothing being searched. */
export function settingShows(group: string, key: string, ctx: ModeContext): boolean {
  if (ctx.mode === 'advanced' || ctx.device === true) return true;
  const kept: readonly string[] | undefined = SIMPLE_SETTINGS[group as SettingGroupId];
  return kept === undefined || kept.includes(key);
}

/** Whether a palette entry shows: `project:<id>` by its prefix. */
export function paletteShows(id: string, ctx: ModeContext): boolean {
  const colon = id.indexOf(':');
  const key = colon >= 0 ? id.slice(0, colon + 1) : id;
  return shows((PALETTE as Readonly<Record<string, Belongs>>)[key], ctx);
}

/** A menu's entries that show, submenus' too; a submenu left empty goes. */
export function menuIn<E extends { id: string; sub?: readonly E[] }>(
  entries: readonly E[],
  menu: MenuName,
  ctx: ModeContext,
): E[] {
  if (ctx.mode === 'advanced' && !ctx.paired) return [...entries];
  const table = MENUS[menu] as Readonly<Record<string, Belongs>>;
  return entries.flatMap((e) => {
    if (!shows(table[e.id], ctx)) return [];
    if (!e.sub) return [e];
    const sub = e.sub.filter((s) => shows(table[s.id], ctx));
    return sub.length > 0 ? [{ ...e, sub }] : [];
  });
}

/** Whether a key answers and is listed: its own answer, else its screen's. */
export const keyShows = (id: ShortcutId, scope: ShortcutScope, ctx: ModeContext): boolean =>
  shows(KEYS[id] ?? KEY_SCOPES[scope], ctx);

/** Whether a group of the Settings page shows. */
export const settingsGroupShows = (id: string, ctx: ModeContext): boolean =>
  shows((SETTINGS_GROUPS as Readonly<Record<string, Belongs>>)[id], ctx);
