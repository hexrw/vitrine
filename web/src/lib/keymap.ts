// Which keys the app's shortcuts answer, by screen: what the app-wide listener needs, without
// the words the ? overlay and the palette show (those are in shortcuts.ts).

export type ShortcutScope =
  | 'everywhere'
  | 'board'
  | 'tickets'
  | 'session'
  | 'terminals'
  | 'map'
  | 'skills'
  | 'inbox'
  | 'todo'
  | 'panel'
  | 'calendar'
  | 'routines'
  | 'improvements'
  | 'vault'
  | 'settings'
  | 'player'
  | 'lightbox';

export type ShortcutId =
  | 'help'
  | 'palette'
  | 'helper'
  | 'sidebar'
  | 'switcher'
  | 'speak'
  | 'leaveBox'
  | 'goBoard'
  | 'goUnread'
  | 'goSettings'
  | 'goTrash'
  | 'goDays'
  | 'goProjects'
  | 'goUsage'
  | 'goData'
  | 'goStorage'
  | 'goTerminals'
  | 'goTodo'
  | 'goSkills'
  | 'goInbox'
  | 'goMaster'
  | 'goCalendar'
  | 'goRoutines'
  | 'goMap'
  | 'goImprovements'
  | 'goVault'
  | 'search'
  | 'nextNeeds'
  | 'lineMenu'
  | 'filters'
  | 'board.next'
  | 'board.prev'
  | 'board.down'
  | 'board.up'
  | 'board.left'
  | 'board.right'
  | 'board.nextSection'
  | 'board.prevSection'
  | 'board.toggleSection'
  | 'board.open'
  | 'board.search'
  | 'board.group'
  | 'board.hide'
  | 'board.pin'
  | 'tickets.move'
  | 'tickets.open'
  | 'tickets.start'
  | 'tickets.filter'
  | 'session.nextRow'
  | 'session.prevRow'
  | 'session.toggleRow'
  | 'session.expandAll'
  | 'session.view'
  | 'session.chat'
  | 'session.nextItem'
  | 'session.prevItem'
  | 'session.open'
  | 'session.edit'
  | 'session.pin'
  | 'session.rename'
  | 'session.back'
  | 'terminals.next'
  | 'terminals.prev'
  | 'terminals.search'
  | 'terminals.toggleGroup'
  | 'terminals.focus'
  | 'terminals.new'
  | 'terminals.full'
  | 'terminals.list'
  | 'terminals.find'
  | 'terminals.leave'
  | 'terminals.paste'
  | 'terminals.copy'
  | 'terminals.copyShown'
  | 'terminals.copyReply'
  | 'terminals.copyPieces'
  | 'terminals.activity'
  | 'terminals.view'
  | 'terminals.overview'
  | 'terminals.interrupt'
  | 'terminals.setAside'
  | 'terminals.savedPrompts'
  | 'terminals.answer'
  | 'terminals.choose'
  | 'terminals.done'
  | 'terminals.rename'
  | 'terminals.prevPrompt'
  | 'terminals.nextPrompt'
  | 'skills.next'
  | 'skills.prev'
  | 'skills.search'
  | 'skills.toggleGroup'
  | 'panel.answer'
  | 'panel.skip'
  | 'panel.open'
  | 'panel.hide'
  | 'inbox.next'
  | 'inbox.prev'
  | 'inbox.open'
  | 'inbox.go'
  | 'inbox.act'
  | 'inbox.read'
  | 'inbox.dismiss'
  | 'inbox.dismissRead'
  | 'inbox.readAll'
  | 'inbox.quiet'
  | 'inbox.mute'
  | 'inbox.muteSession'
  | 'inbox.unread'
  | 'inbox.view'
  | 'inbox.search'
  | 'inbox.filters'
  | 'inbox.menu'
  | 'inbox.undo'
  | 'todo.next'
  | 'todo.prev'
  | 'todo.open'
  | 'todo.choose'
  | 'todo.close'
  | 'todo.drop'
  | 'todo.later'
  | 'todo.default'
  | 'todo.copy'
  | 'todo.session'
  | 'todo.select'
  | 'todo.undo'
  | 'todo.view'
  | 'todo.find'
  | 'todo.filters'
  | 'todo.menu'
  | 'todo.leave'
  | 'map.move'
  | 'map.put'
  | 'map.putRegion'
  | 'map.enter'
  | 'map.write'
  | 'map.choose'
  | 'map.screens'
  | 'map.search'
  | 'map.in'
  | 'map.out'
  | 'map.all'
  | 'map.full'
  | 'map.menu'
  | 'map.back'
  | 'calendar.today'
  | 'calendar.prev'
  | 'calendar.next'
  | 'calendar.agenda'
  | 'calendar.month'
  | 'calendar.week'
  | 'calendar.day'
  | 'calendar.new'
  | 'calendar.move'
  | 'calendar.open'
  | 'routines.new'
  | 'routines.next'
  | 'routines.prev'
  | 'routines.open'
  | 'routines.session'
  | 'routines.dismiss'
  | 'routines.search'
  | 'routines.menu'
  | 'routines.undo'
  | 'vault.new'
  | 'vault.newMailbox'
  | 'vault.lock'
  | 'vault.import'
  | 'vault.export'
  | 'improvements.next'
  | 'improvements.prev'
  | 'improvements.open'
  | 'improvements.withdraw'
  | 'improvements.delete'
  | 'improvements.approve'
  | 'improvements.edit'
  | 'improvements.reject'
  | 'improvements.later'
  | 'improvements.apply'
  | 'settings.nextGroup'
  | 'settings.prevGroup'
  | 'player.toggle'
  | 'player.back5'
  | 'player.forward5'
  | 'player.back1'
  | 'player.forward1'
  | 'player.prevFrame'
  | 'player.nextFrame'
  | 'player.slower'
  | 'player.faster'
  | 'player.chapter'
  | 'player.start'
  | 'player.end'
  | 'player.fullscreen'
  | 'player.pip'
  | 'player.leave'
  | 'lightbox.step'
  | 'lightbox.panDown'
  | 'lightbox.zoomIn'
  | 'lightbox.zoomOut'
  | 'lightbox.fit'
  | 'lightbox.actual'
  | 'lightbox.toggle'
  | 'lightbox.pointer'
  | 'lightbox.close';

export interface KeyBinding {
  id: ShortcutId;
  /** Alternatives. A space separates the keys of a sequence ("g b"); a plus joins a chord ("Mod+k"). */
  keys: readonly string[];
  /** Listed, but handled by the browser or a component rather than the app-wide listener. */
  listed?: true;
  /**
   * The control the key acts through, when only some views of its page have it: on that page the ?
   * overlay lists the key only while an element matches this selector.
   */
  shownWith?: string;
}

export const SCOPES: readonly ShortcutScope[] = [
  'everywhere',
  'board',
  'tickets',
  'session',
  'terminals',
  'map',
  'skills',
  'inbox',
  'todo',
  'panel',
  'calendar',
  'routines',
  'improvements',
  'vault',
  'settings',
  'player',
  'lightbox',
];

export const KEYMAP: Record<ShortcutScope, readonly KeyBinding[]> = {
  everywhere: [
    { id: 'help', keys: ['?'] },
    { id: 'palette', keys: ['Mod+k'], listed: true },
    { id: 'helper', keys: ['Mod+j'], listed: true },
    { id: 'sidebar', keys: ['Mod+b'], listed: true },
    { id: 'switcher', keys: ['Mod+o'], listed: true },
    // Into the box with the focus, else the page's (features/voice/voice-boxes.ts answers it).
    { id: 'speak', keys: ['Mod+Shift+u'], listed: true },
    // In the empty message box of a chat or the Master page (the box answers it).
    { id: 'leaveBox', keys: ['Escape'], listed: true },
    { id: 'goBoard', keys: ['g b'] },
    { id: 'goUnread', keys: ['g u'] },
    { id: 'goSettings', keys: ['g s'] },
    { id: 'goTrash', keys: ['g x'] },
    { id: 'goDays', keys: ['g d'] },
    { id: 'goProjects', keys: ['g p'] },
    { id: 'goUsage', keys: ['g y'] },
    { id: 'goData', keys: ['g a'] },
    { id: 'goStorage', keys: ['g o'] },
    { id: 'goTerminals', keys: ['g c'] },
    { id: 'goTodo', keys: ['g i'] },
    { id: 'goSkills', keys: ['g k'] },
    { id: 'goInbox', keys: ['g n'] },
    { id: 'goMaster', keys: ['g m'] },
    { id: 'goCalendar', keys: ['g l'] },
    { id: 'goRoutines', keys: ['g r'] },
    { id: 'goMap', keys: ['g w'] },
    { id: 'goImprovements', keys: ['g v'] },
    { id: 'goVault', keys: ['g e'] },
    { id: 'search', keys: ['/'] },
    // On every page but those where the letter is the page's own (the Calendar's week, Withdraw).
    { id: 'nextNeeds', keys: ['w'] },
    { id: 'lineMenu', keys: ['.'] },
    // A page's one filters button; in a session f is full window.
    { id: 'filters', keys: ['f'], shownWith: 'main [data-page-filters]' },
  ],
  board: [
    { id: 'board.next', keys: ['j'] },
    { id: 'board.prev', keys: ['k'] },
    { id: 'board.down', keys: ['ArrowDown'] },
    { id: 'board.up', keys: ['ArrowUp'] },
    { id: 'board.left', keys: ['ArrowLeft'] },
    { id: 'board.right', keys: ['ArrowRight'] },
    { id: 'board.nextSection', keys: [']'] },
    { id: 'board.prevSection', keys: ['['] },
    { id: 'board.toggleSection', keys: ['o'] },
    { id: 'board.open', keys: ['Enter'], listed: true },
    { id: 'board.search', keys: ['/'] },
    { id: 'board.group', keys: ['g t'] },
    { id: 'board.hide', keys: ['h'] },
    { id: 'board.pin', keys: ['p'] },
  ],
  // A project's tickets (features/tickets/).
  tickets: [
    { id: 'tickets.move', keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] },
    // The title in focus is a link, which answers it.
    { id: 'tickets.open', keys: ['Enter'], listed: true },
    { id: 'tickets.start', keys: ['s'] },
    { id: 'tickets.filter', keys: ['/'] },
  ],
  session: [
    { id: 'session.nextRow', keys: ['j', ']'] },
    { id: 'session.prevRow', keys: ['k', '['] },
    { id: 'session.toggleRow', keys: ['o'] },
    { id: 'session.expandAll', keys: ['x'], shownWith: '[data-expand-all]' },
    { id: 'session.view', keys: ['v'] },
    { id: 'session.nextItem', keys: ['l'] },
    { id: 'session.prevItem', keys: ['h'] },
    { id: 'session.open', keys: ['Enter'] },
    { id: 'session.edit', keys: ['e'] },
    { id: 'session.pin', keys: ['p'] },
    { id: 'session.rename', keys: ['r'] },
    { id: 'session.chat', keys: ['t'] },
    { id: 'session.back', keys: ['u', 'Backspace'] },
  ],
  terminals: [
    { id: 'terminals.next', keys: ['j'] },
    { id: 'terminals.prev', keys: ['k'] },
    { id: 'terminals.search', keys: ['/'] },
    { id: 'terminals.toggleGroup', keys: ['o'] },
    { id: 'terminals.focus', keys: ['Enter', 'i'] },
    { id: 'terminals.new', keys: ['n'] },
    { id: 'terminals.full', keys: ['f'] },
    { id: 'terminals.list', keys: ['l'] },
    { id: 'terminals.find', keys: ['s'] },
    { id: 'terminals.leave', keys: ['Control+\\'], listed: true },
    { id: 'terminals.paste', keys: ['Mod+v'], listed: true },
    { id: 'terminals.copy', keys: ['Mod+c'], listed: true },
    { id: 'terminals.copyShown', keys: ['Mod+Shift+c'], listed: true },
    { id: 'terminals.copyReply', keys: ['y', 'Mod+Shift+l'] },
    { id: 'terminals.copyPieces', keys: ['c', 'Mod+Shift+x'] },
    { id: 'terminals.activity', keys: ['a'] },
    { id: 'terminals.view', keys: ['t'] },
    { id: 'terminals.overview', keys: ['v'] },
    // Esc in the chat's box while Claude works (the box answers it; in the terminal, Claude Code).
    { id: 'terminals.interrupt', keys: ['Escape'], listed: true },
    // In the chat's box (it answers them): set the prompt aside, open the saved prompts.
    { id: 'terminals.setAside', keys: ['Mod+Shift+Enter'], listed: true },
    { id: 'terminals.savedPrompts', keys: ['Mod+Shift+s'], listed: true },
    // The main button of the card that waits in the chat (features/chat/card-keys.tsx answers it).
    { id: 'terminals.answer', keys: ['Mod+Enter'], listed: true },
    { id: 'terminals.choose', keys: ['x'] },
    { id: 'terminals.done', keys: ['e'] },
    { id: 'terminals.rename', keys: ['r'] },
    // In the chat: from one of the person's own prompts to the one before or after it.
    { id: 'terminals.prevPrompt', keys: ['['] },
    { id: 'terminals.nextPrompt', keys: [']'] },
  ],
  map: [
    { id: 'map.move', keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] },
    // The page answers these itself (features/map/map-page.tsx): the app's keys leave Alt alone.
    {
      id: 'map.put',
      keys: ['Alt+ArrowLeft', 'Alt+ArrowRight', 'Alt+ArrowUp', 'Alt+ArrowDown'],
      listed: true,
    },
    { id: 'map.putRegion', keys: ['Alt+Shift+ArrowLeft'], listed: true },
    // The link in focus answers it.
    { id: 'map.enter', keys: ['Enter'], listed: true },
    { id: 'map.write', keys: ['i'] },
    { id: 'map.choose', keys: ['x'] },
    { id: 'map.screens', keys: ['a'] },
    { id: 'map.search', keys: ['/'] },
    { id: 'map.in', keys: ['+', '='] },
    { id: 'map.out', keys: ['-'] },
    { id: 'map.all', keys: ['0'] },
    { id: 'map.full', keys: ['1'] },
    { id: 'map.menu', keys: ['.'] },
    { id: 'map.back', keys: ['Escape'] },
  ],
  skills: [
    { id: 'skills.next', keys: ['j'] },
    { id: 'skills.prev', keys: ['k'] },
    { id: 'skills.search', keys: ['/'] },
    { id: 'skills.toggleGroup', keys: ['o'] },
  ],
  inbox: [
    { id: 'inbox.next', keys: ['j', 'ArrowDown'] },
    { id: 'inbox.prev', keys: ['k', 'ArrowUp'] },
    { id: 'inbox.open', keys: ['Enter'] },
    { id: 'inbox.go', keys: ['o'] },
    // The main thing to do about it; never a proposal's Accept.
    { id: 'inbox.act', keys: ['y'] },
    { id: 'inbox.read', keys: ['r'] },
    { id: 'inbox.dismiss', keys: ['e'] },
    { id: 'inbox.dismissRead', keys: ['c'] },
    { id: 'inbox.readAll', keys: ['a'] },
    { id: 'inbox.quiet', keys: ['q'] },
    { id: 'inbox.mute', keys: ['m'] },
    { id: 'inbox.muteSession', keys: ['s'] },
    { id: 'inbox.unread', keys: ['u'] },
    { id: 'inbox.view', keys: ['v'] },
    { id: 'inbox.search', keys: ['/'] },
    { id: 'inbox.filters', keys: ['f'] },
    { id: 'inbox.menu', keys: ['.'] },
    // While the toast that offers it shows.
    { id: 'inbox.undo', keys: ['z'] },
  ],
  todo: [
    { id: 'todo.next', keys: ['j'] },
    { id: 'todo.prev', keys: ['k'] },
    { id: 'todo.open', keys: ['Enter'] },
    // The page answers these two itself (features/todo/use-todo-keys.ts).
    { id: 'todo.choose', keys: ['1–9'], listed: true },
    { id: 'todo.close', keys: ['e'] },
    { id: 'todo.drop', keys: ['d'] },
    { id: 'todo.later', keys: ['l'] },
    { id: 'todo.default', keys: ['y'] },
    { id: 'todo.copy', keys: ['c'] },
    { id: 'todo.session', keys: ['o'] },
    { id: 'todo.select', keys: ['x'] },
    // While the toast that offers it shows.
    { id: 'todo.undo', keys: ['z'] },
    { id: 'todo.view', keys: ['v'] },
    { id: 'todo.find', keys: ['/'] },
    { id: 'todo.filters', keys: ['f'] },
    { id: 'todo.menu', keys: ['.'] },
    { id: 'todo.leave', keys: ['Escape'], listed: true },
  ],
  panel: [
    // The card's main button, as in the chat (features/chat/card-keys.tsx answers it).
    { id: 'panel.answer', keys: ['Mod+Enter'], listed: true },
    { id: 'panel.skip', keys: ['ArrowDown', 's'] },
    { id: 'panel.open', keys: ['o'] },
    // The page answers it itself, from an empty field too.
    { id: 'panel.hide', keys: ['Escape'], listed: true },
  ],
  calendar: [
    { id: 'calendar.today', keys: ['t'] },
    { id: 'calendar.prev', keys: ['p', '['] },
    { id: 'calendar.next', keys: ['n', ']'] },
    { id: 'calendar.agenda', keys: ['a'] },
    { id: 'calendar.month', keys: ['m'] },
    { id: 'calendar.week', keys: ['w'] },
    { id: 'calendar.day', keys: ['d'] },
    { id: 'calendar.new', keys: ['c'] },
    {
      id: 'calendar.move',
      keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'],
      listed: true,
    },
    { id: 'calendar.open', keys: ['Enter'], listed: true },
  ],
  // The keys of every list with a detail: move, open, its session, dismiss, filter, its menu.
  routines: [
    { id: 'routines.next', keys: ['j', 'ArrowDown'] },
    { id: 'routines.prev', keys: ['k', 'ArrowUp'] },
    { id: 'routines.open', keys: ['Enter'] },
    { id: 'routines.session', keys: ['o'] },
    { id: 'routines.dismiss', keys: ['e'] },
    { id: 'routines.search', keys: ['/'] },
    { id: 'routines.menu', keys: ['.'] },
    { id: 'routines.undo', keys: ['z'] },
    { id: 'routines.new', keys: ['c'] },
  ],
  vault: [
    { id: 'vault.new', keys: ['c'] },
    { id: 'vault.newMailbox', keys: ['m'] },
    { id: 'vault.lock', keys: ['l'] },
    { id: 'vault.import', keys: ['i'] },
    { id: 'vault.export', keys: ['x'] },
  ],
  improvements: [
    { id: 'improvements.next', keys: ['j'] },
    { id: 'improvements.prev', keys: ['k'] },
    { id: 'improvements.open', keys: ['Enter'], listed: true },
    { id: 'improvements.withdraw', keys: ['w'] },
    { id: 'improvements.delete', keys: ['d'] },
    { id: 'improvements.approve', keys: ['a'] },
    { id: 'improvements.edit', keys: ['e'] },
    { id: 'improvements.reject', keys: ['r'] },
    { id: 'improvements.later', keys: ['l'] },
    { id: 'improvements.apply', keys: ['p'] },
  ],
  settings: [
    { id: 'settings.nextGroup', keys: [']'] },
    { id: 'settings.prevGroup', keys: ['['] },
  ],
  player: [
    { id: 'player.toggle', keys: ['Space', 'k', 'Enter'] },
    { id: 'player.back5', keys: ['j'] },
    { id: 'player.forward5', keys: ['l'] },
    { id: 'player.back1', keys: ['ArrowLeft'] },
    { id: 'player.forward1', keys: ['ArrowRight'] },
    { id: 'player.prevFrame', keys: [','] },
    { id: 'player.nextFrame', keys: ['.'] },
    { id: 'player.slower', keys: ['<'] },
    { id: 'player.faster', keys: ['>'] },
    { id: 'player.chapter', keys: ['1–9'], listed: true },
    { id: 'player.start', keys: ['0', 'Home'] },
    { id: 'player.end', keys: ['End'] },
    { id: 'player.fullscreen', keys: ['f'] },
    { id: 'player.pip', keys: ['p'] },
    { id: 'player.leave', keys: ['Escape'] },
  ],
  lightbox: [
    { id: 'lightbox.step', keys: ['ArrowLeft', 'ArrowRight'] },
    { id: 'lightbox.panDown', keys: ['ArrowUp', 'ArrowDown'] },
    { id: 'lightbox.zoomIn', keys: ['+'] },
    { id: 'lightbox.zoomOut', keys: ['-'] },
    { id: 'lightbox.fit', keys: ['0'] },
    { id: 'lightbox.actual', keys: ['1'] },
    { id: 'lightbox.toggle', keys: ['Double-click'] },
    { id: 'lightbox.pointer', keys: ['Pinch', 'Wheel'] },
    { id: 'lightbox.close', keys: ['Escape'] },
  ],
};

/** The keys the app-wide listener answers on the given screens, and what each does. */
export function bindingsFor(scopes: readonly ShortcutScope[]): Map<string, ShortcutId> {
  const map = new Map<string, ShortcutId>();
  for (const scope of SCOPES) {
    if (!scopes.includes(scope)) continue;
    for (const binding of KEYMAP[scope]) {
      if (binding.listed) continue;
      for (const key of binding.keys) map.set(key, binding.id);
    }
  }
  return map;
}

/** What a single key does on one screen, if anything. */
export function shortcutFor(scope: ShortcutScope, key: string): ShortcutId | null {
  return KEYMAP[scope].find((s) => s.keys.includes(key))?.id ?? null;
}
