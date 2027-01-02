// Every keyboard shortcut in the app, by screen, in words: what the ? overlay lists and the
// palette finds. The keys themselves are in keymap.ts.

import { MAP_PAGE, PALETTE_NAME } from './glossary';
import { PANEL } from './glossary-panel';
import { TICKET_BOARD } from './glossary-ticket-board';
import { KEYMAP, type KeyBinding, SCOPES, type ShortcutId, type ShortcutScope } from './keymap';

export { bindingsFor, type ShortcutId, type ShortcutScope, shortcutFor } from './keymap';

export interface Shortcut extends KeyBinding {
  label: string;
}

export interface ShortcutGroup {
  scope: ShortcutScope;
  title: string;
  /** When the group applies, if not obvious from its title. */
  note?: string;
  shortcuts: readonly Shortcut[];
}

const GROUP: Record<ShortcutScope, { title: string; note?: string }> = {
  everywhere: { title: 'Everywhere' },
  board: { title: 'Board' },
  tickets: { title: TICKET_BOARD.title, note: 'On the board of a project’s tickets.' },
  session: { title: 'Session page', note: 'Inside a strip, ← and → move between its exhibits.' },
  terminals: {
    title: 'Sessions',
    note: 'While a terminal has focus every key goes to Claude Code, until Ctrl+\\ hands the keys back to the page. The exceptions: on a Mac the ⌘ keys but ⌘←, ⌘→ and ⌘⌫; elsewhere Ctrl+C with a selection and Ctrl+Shift+C, L, X and V. When Claude Code takes the mouse (its fullscreen view), hold Shift, or ⌥ on a Mac, while dragging to select in the terminal.',
  },
  map: {
    title: MAP_PAGE,
    note: 'A wheel and a pinch zoom; two fingers and a drag move the map. A drag on the session in focus, or on a region’s name, moves that.',
  },
  skills: { title: 'Skills' },
  inbox: { title: 'Inbox' },
  todo: {
    title: 'To do',
    note: 'While you write in a field, the keys write. No key answers a permission or a plan.',
  },
  panel: { title: PANEL.title },
  calendar: {
    title: 'Calendar',
    note: 'Page Up and Page Down move by the period; Home and End to the week’s ends.',
  },
  routines: { title: 'Routines' },
  improvements: { title: 'Improvements' },
  vault: { title: 'Vault' },
  settings: { title: 'Settings' },
  player: {
    title: 'Video player',
    note: 'While the player has focus. Esc hands the keys back to the page.',
  },
  lightbox: { title: 'Screenshot viewer' },
};

const LABEL: Record<ShortcutId, string> = {
  help: 'Show these shortcuts',
  palette: PALETTE_NAME,
  helper: 'Ask the helper: find a session, open a page, change a setting',
  sidebar: 'Show or hide the sidebar',
  speak: 'Speak: say the text for the box instead of typing it; again stops listening',
  leaveBox:
    'Leave the message box: with nothing written in it, the keys go back to the page (while Claude works, Esc interrupts)',
  switcher:
    'Switch session: the Sessions list in a popover from the header, to find a session and open it',
  goBoard: 'Go to Everything, the full history of what sessions produced',
  goUnread: 'Go to the unread sessions',
  goSettings: 'Go to the settings',
  goTrash: 'Go to the trash',
  goDays: 'Go to the day view',
  goProjects: 'Go to the projects',
  goUsage: 'Go to the usage',
  goData: 'Go to the data browser',
  goStorage: 'Go to storage and backup',
  goTerminals: 'Go to Sessions, the sessions running in Vitrine',
  goTodo: 'Go to To do, what sessions need you to do outside the chat',
  goSkills: 'Go to Skills, the skills Claude Code loads in your sessions',
  goInbox: 'Go to the Inbox, what happened that is worth knowing',
  goMaster: 'Go to the Master, one chat that knows and manages every session',
  goCalendar: 'Go to the Calendar: reminders, events and wake-ups by day, week and month',
  goMap: 'Go to the Map, all sessions at once and how they relate',
  goRoutines: 'Go to Routines, saved tasks that run on a schedule',
  goImprovements: 'Go to Improvements, what sessions suggest the sessions after them be told',
  goVault: 'Go to the Vault, logins and 2FA secrets in one encrypted file',
  search: 'Search everything (on the board and on Sessions: find a session)',
  nextNeeds:
    'Next session that needs you: one that asks now (a question, a permission or the trust dialog)',
  lineMenu: 'Open the menu of the line in focus; in a session, the session’s menu',
  filters: 'Open the page’s filters',
  'board.next': 'Next card, row by row and on into the next section',
  'board.prev': 'Previous card',
  'board.down': 'Card below, on into the section below',
  'board.up': 'Card above',
  'board.left': 'Card to the left',
  'board.right': 'Card to the right',
  'board.nextSection': 'Next section (in Columns, the next column)',
  'board.prevSection': 'Previous section',
  'board.toggleSection':
    'Open or close the section; a partly open one shows the rest (in Columns, unfold or fold the column)',
  'board.open': 'Open the card',
  'board.search': 'Find a session',
  'board.group': 'Group by ticket, or by session again',
  'board.hide': 'Archive the session, or bring it back',
  'board.pin': 'Pin to the top, or unpin',
  'tickets.move': 'The ticket beside, above or below',
  'tickets.open': 'Open the ticket: its page in Vitrine, or the tracker’s while no session had it',
  'tickets.start': 'Start: New session filled in with the ticket; nothing starts by itself',
  'tickets.filter': 'Filter the tickets',
  'session.nextRow': 'Next row',
  'session.prevRow': 'Previous row',
  'session.toggleRow': 'Expand or collapse the row',
  'session.expandAll': 'Expand every row, or collapse them all',
  'session.view': 'Show the row as a strip or as the full grid',
  'session.nextItem': 'Next exhibit in the open rows',
  'session.prevItem': 'Previous exhibit in the open rows',
  'session.open': 'Open the exhibit, or play the video',
  'session.edit': 'Edit the placard',
  'session.pin': 'Pin the session, or unpin it',
  'session.rename': 'Rename the session; an empty name brings back the automatic title',
  'session.chat':
    'Chat or terminal: the session’s other views, on the Sessions page, the one you showed last',
  'session.back': 'Back to the board',
  'terminals.next': 'Next session in the list, on into the next group',
  'terminals.prev': 'Previous session in the list',
  'terminals.search': 'Filter the sessions',
  'terminals.toggleGroup': 'Collapse or expand the group of the chosen session',
  'terminals.focus': 'Type in the session: the chat’s box, or the terminal',
  'terminals.new': 'Start a new session',
  'terminals.full':
    'Full window: the terminal alone, or the page again (with no session open, what the list shows)',
  'terminals.find':
    'Find in the conversation: the whole transcript, read back from its end (⌘F inside the chat)',
  'terminals.list':
    'Sidebar: hide the sidebar and its list of sessions for the chat’s and terminal’s room, or show it (as ⌘B)',
  'terminals.leave': 'Leave the terminal: the keys go back to the page',
  'terminals.paste': 'Paste into the terminal (Ctrl+Shift+V off a Mac)',
  'terminals.copy':
    'Copy the selection clean: what Claude wrote, without quote bars, markers or the line breaks of wrapping',
  'terminals.copyShown': 'Copy selection as shown, as the screen draws it',
  'terminals.copyReply': "Copy last reply: Claude's last reply, as Markdown",
  'terminals.copyPieces': 'Copy from a reply: a quote, code block, table or list',
  'terminals.activity': "Activity: show or hide the session's tool calls and its browser",
  'terminals.view':
    'Chat or terminal: switch the view of the session (the same session). The terminal takes the keys: Ctrl+\\ before the next T',
  'terminals.overview':
    'Open the session page: its Overview, what the session did, its proof and its story',
  'terminals.interrupt':
    'Interrupt Claude: Esc in the chat’s box while Claude works, as in the terminal',
  'terminals.setAside':
    'Set aside this prompt: keep what the chat’s box holds in its prepared prompts, to send later',
  'terminals.savedPrompts': 'Saved prompts: put one into the chat’s box, at the caret',
  'terminals.answer':
    'Allow once, Send answers or Approve: the main button of the card that waits in the chat, also from the message box with nothing written',
  'terminals.choose':
    'Choose the open session too, or leave it out (Cmd or Ctrl and Shift click choose rows)',
  'terminals.done':
    'Done: archive the chosen sessions, or the open one, after a look at what they leave open',
  'terminals.rename':
    'Rename the session whose row has the focus, else the open one; an empty name brings back the automatic title',
  'terminals.prevPrompt': 'Previous prompt in the chat: what you sent before the one in view',
  'terminals.nextPrompt': 'Next prompt in the chat, on to its end',
  'skills.next': 'Next skill in the list, on into the next group',
  'skills.prev': 'Previous skill in the list',
  'skills.search': 'Filter the skills',
  'skills.toggleGroup': 'Collapse or expand the group of the chosen skill',
  'panel.answer':
    'Allow once, Send answers or Approve: the main button of the card shown, from half a second after it comes',
  'panel.skip': 'Skip: put the one shown behind the others; nothing is sent',
  'panel.open': 'Open the session that asks',
  'panel.hide': 'Put the panel away, in the desktop app',
  'inbox.next': 'Next notification',
  'inbox.prev': 'Previous notification',
  'inbox.open': 'Read it here: its text shows and it is marked read',
  'inbox.go': 'Open what it is about, marking it read',
  'inbox.act': 'Do it now: run, resume, wake or carry on, as its button says',
  'inbox.read': 'Mark read, or unread again',
  'inbox.dismiss': 'Dismiss it, or bring back a dismissed one',
  'inbox.dismissRead': 'Dismiss every read notification',
  'inbox.readAll': 'Mark every notification listed read',
  'inbox.quiet': 'Keep quiet: new ones of its kind arrive read, or count again',
  'inbox.mute': 'Mute its kind',
  'inbox.muteSession': 'Mute this session, or count it again',
  'inbox.unread': 'Show only unread, or everything',
  'inbox.view': 'The next view of the list',
  'inbox.search': 'Search the Inbox',
  'inbox.filters': 'Filters',
  'inbox.menu': 'Its menu',
  'inbox.undo': 'Undo the last change, while its message shows',
  'todo.next': 'Next line: its detail shows at once',
  'todo.prev': 'Previous line',
  'todo.open':
    'Open the link of an action item, else go to its text; on a question, into its answer box',
  'todo.choose': 'Choose that option of the question shown; nothing is sent',
  'todo.close': 'Mark done, or Mark answered; with several selected, all of them',
  'todo.drop': 'Drop: no longer needed; with several selected, all of them',
  'todo.later':
    'Later: put it off until a time you choose next (a reminder: Snooze); with several selected, all of them',
  'todo.default':
    'Go with its default: tell the session to do what it said it would; with several selected, their list first',
  'todo.copy': 'Copy the draft',
  'todo.session': 'Open the session behind it',
  'todo.select': 'Select it, or leave it out: the next key acts on all of them',
  'todo.undo': 'Undo what the toast says was just done, while it shows',
  'todo.view': 'The next view: Open, Later or Closed',
  'todo.find': 'Find in this list',
  'todo.filters': 'Filters: kinds, and how the list is grouped',
  'todo.menu': 'The line’s menu',
  'todo.leave':
    'From an answer or the field back to the list; in the list, clears what is found, then what is selected',
  'map.move': 'The nearest session that way',
  'map.put': 'Put the session in focus a place that way (or drag it)',
  'map.putRegion': 'Put its whole region that way, with any arrow (or drag its name)',
  'map.enter': 'Closer to the session in focus, then open it',
  'map.write': 'Write to the session in focus, or to all you chose',
  'map.choose': 'Choose the session in focus too, or leave it out (Shift and a click, or a drag)',
  'map.search': 'Search the map',
  'map.in': 'Zoom in',
  'map.out': 'Zoom out',
  'map.all': 'Fit: the whole map',
  'map.full': 'Zoom to 100%',
  'map.menu': 'The menu of the session in focus',
  'map.back': 'Back out: the search, the session, its region, the whole map',
  'calendar.today': 'Today',
  'calendar.prev': 'The previous month, week or day',
  'calendar.next': 'The next month, week or day',
  'calendar.agenda': 'The agenda',
  'calendar.month': 'The month',
  'calendar.week': 'The week (three days on a phone)',
  'calendar.day': 'The day',
  'calendar.new': 'A new entry on the day or at the time in focus',
  'calendar.move': 'Move the day, or the half hour in the week and the day',
  'improvements.next': 'Next suggestion',
  'improvements.prev': 'Previous suggestion',
  'improvements.open': 'Show details of the suggestion, or hide them',
  'improvements.withdraw': 'Withdraw the suggestion: a waiting one, never reviewed',
  'improvements.delete': 'Delete the suggestion: a withdrawn or rejected one, for good',
  'improvements.approve': 'Approve the change in focus, as drafted',
  'improvements.edit': 'Edit the change in focus; saving approves your text',
  'improvements.reject': 'Reject the change in focus, with a reason or a quick choice',
  'improvements.later': 'Later: leave the change in focus waiting and go on to the next',
  'improvements.apply': 'Apply the approved change in focus to its file (while applying is on)',
  'calendar.open': 'Open the entry, or a new one on the day or at the time in focus',
  'routines.next': 'Next routine',
  'routines.prev': 'Previous routine',
  'routines.open': 'Go to the routine’s details: its actions, its times, its runs',
  'routines.session': 'Open the session of its last run, or the one that proposed it',
  'routines.dismiss': 'Decline the proposal',
  'routines.search': 'Filter the routines; Esc clears, then leaves',
  'routines.menu': 'The routine’s menu',
  'routines.undo': 'Undo the last change that offers it',
  'routines.new': 'New routine: a session started with a prompt, or a command, on a schedule',
  'vault.new': 'New entry: a login, its password and its 2FA secret',
  'vault.newMailbox':
    'Add mailbox: an address whose mail Vitrine reads for sessions, read-only, codes and links included',
  'vault.lock': 'Lock the vault: it asks for the master password again',
  'vault.import':
    'Import entries: a CSV of Bitwarden, Vaultwarden or 1Password, or a file this vault exported',
  'vault.export': 'Export the vault: an encrypted file for another Vitrine, or a plain CSV',
  'settings.nextGroup': 'Next group of settings: its heading takes the focus',
  'settings.prevGroup': 'Previous group of settings',
  'player.toggle': 'Play or pause',
  'player.back5': 'Back 5 seconds',
  'player.forward5': 'Forward 5 seconds',
  'player.back1': 'Back 1 second',
  'player.forward1': 'Forward 1 second',
  'player.prevFrame': 'Previous frame (pauses)',
  'player.nextFrame': 'Next frame (pauses)',
  'player.slower': 'Slower',
  'player.faster': 'Faster',
  'player.chapter': 'Jump to that chapter; without chapters, to tenths of the way',
  'player.start': 'Back to the start',
  'player.end': 'To the end',
  'player.fullscreen': 'Full screen',
  'player.pip': 'Picture in picture',
  'player.leave': 'Leave the player',
  'lightbox.step': 'Previous or next screenshot; pans across once zoomed in',
  'lightbox.panDown': 'Pan up and down a long page or a zoomed picture',
  'lightbox.zoomIn': 'Zoom in',
  'lightbox.zoomOut': 'Zoom out',
  'lightbox.fit': 'Fit the whole picture; arrows step again',
  'lightbox.actual': 'Actual size (100%)',
  'lightbox.toggle': 'Fit, or 100% at that spot',
  'lightbox.pointer': 'Zoom at the pointer; drag or two fingers pan',
  'lightbox.close': 'Close',
};

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = SCOPES.map((scope) => ({
  scope,
  ...GROUP[scope],
  shortcuts: KEYMAP[scope].map((binding) => ({ ...binding, label: LABEL[binding.id] })),
}));

/**
 * Whether the ? overlay lists a shortcut: always, except that on its own page (`onPage`) one with
 * `shownWith` shows only while its control is there (`present`).
 */
export const listedHere = (
  shortcut: KeyBinding,
  onPage: boolean,
  present: (selector: string) => boolean,
): boolean => !onPage || shortcut.shownWith === undefined || present(shortcut.shownWith);

const LABELS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Backspace: '⌫',
  Escape: 'Esc',
};

/** A key that prints differently off a Mac. */
const MAC_LABELS: Record<string, [mac: string, other: string]> = {
  Shift: ['⇧', 'Shift'],
  Alt: ['⌥', 'Alt'],
};

/** A key as a keyboard prints it; Mod is ⌘ on a Mac and Ctrl elsewhere. */
export function keyLabel(key: string, mac = true): string {
  if (key === 'Mod') return mac ? '⌘' : 'Ctrl';
  if (key === 'Control') return mac ? '⌃' : 'Ctrl';
  const both = MAC_LABELS[key];
  if (both) return mac ? both[0] : both[1];
  return LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** Shortcuts whose description (or screen) holds every word of a query, for the palette. */
export function findShortcuts(query: string): { group: ShortcutGroup; shortcut: Shortcut }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return SHORTCUT_GROUPS.flatMap((group) =>
    group.shortcuts
      .filter((shortcut) => {
        const text = `${shortcut.label} ${group.title}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .map((shortcut) => ({ group, shortcut })),
  );
}
