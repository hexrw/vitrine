import { describe, expect, test } from 'bun:test';
import {
  bindingsFor,
  findShortcuts,
  keyLabel,
  listedHere,
  SHORTCUT_GROUPS,
  shortcutFor,
} from './shortcuts';

describe('the catalogue', () => {
  test('groups shortcuts by screen', () => {
    expect(SHORTCUT_GROUPS.map((g) => g.scope)).toEqual([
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
    ]);
  });

  test('gives no key two meanings on one screen', () => {
    for (const group of SHORTCUT_GROUPS) {
      const keys = group.shortcuts.flatMap((s) => s.keys);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe('bindingsFor', () => {
  test('To do: g i from anywhere; on its page the keys of a list with its detail', () => {
    const page = bindingsFor(['everywhere', 'todo']);
    expect(page.get('g i')).toBe('goTodo');
    for (const [key, id] of [
      ['j', 'todo.next'],
      ['k', 'todo.prev'],
      ['Enter', 'todo.open'],
      ['e', 'todo.close'],
      ['d', 'todo.drop'],
      ['l', 'todo.later'],
      ['y', 'todo.default'],
      ['o', 'todo.session'],
      ['x', 'todo.select'],
      ['z', 'todo.undo'],
      ['v', 'todo.view'],
      ['/', 'todo.find'],
      ['f', 'todo.filters'],
      ['.', 'todo.menu'],
    ] as const) {
      expect([key, page.get(key)]).toEqual([key, id]);
    }
    // The page answers the digits itself; elsewhere / searches everything.
    expect(page.get('1')).toBeUndefined();
    expect(bindingsFor(['everywhere']).get('/')).toBe('search');
  });

  test('Routines: g r from anywhere; on its page c makes a new one', () => {
    const page = bindingsFor(['everywhere', 'routines']);
    expect(page.get('g r')).toBe('goRoutines');
    expect(page.get('c')).toBe('routines.new');
    expect(bindingsFor(['everywhere']).get('c')).toBeUndefined();
  });

  test('Improvements: g v from anywhere; on its page j and k move, w withdraws', () => {
    const page = bindingsFor(['everywhere', 'improvements']);
    expect(page.get('g v')).toBe('goImprovements');
    expect(page.get('j')).toBe('improvements.next');
    expect(page.get('k')).toBe('improvements.prev');
    expect(page.get('w')).toBe('improvements.withdraw');
    expect(page.get('a')).toBe('improvements.approve');
    expect(page.get('e')).toBe('improvements.edit');
    expect(page.get('r')).toBe('improvements.reject');
    expect(page.get('l')).toBe('improvements.later');
    expect(shortcutFor('everywhere', 'g v')).toBe('goImprovements');
  });

  test('the Vault: g e from anywhere; on its page c makes a new entry, l locks it', () => {
    const page = bindingsFor(['everywhere', 'vault']);
    expect(page.get('g e')).toBe('goVault');
    expect(page.get('c')).toBe('vault.new');
    expect(page.get('l')).toBe('vault.lock');
    expect(bindingsFor(['everywhere']).get('l')).toBeUndefined();
  });

  test('the Calendar: g l from anywhere; on its page t today, p and n the period, a m w d the views, c new', () => {
    const page = bindingsFor(['everywhere', 'calendar']);
    expect(page.get('g l')).toBe('goCalendar');
    expect(page.get('t')).toBe('calendar.today');
    expect(page.get('p')).toBe('calendar.prev');
    expect(page.get(']')).toBe('calendar.next');
    expect(page.get('a')).toBe('calendar.agenda');
    expect(page.get('m')).toBe('calendar.month');
    expect(page.get('w')).toBe('calendar.week');
    expect(page.get('d')).toBe('calendar.day');
    expect(page.get('c')).toBe('calendar.new');
    // The grid's own keys: the arrows move the focus, Enter opens.
    expect(page.has('ArrowLeft')).toBe(false);
    expect(page.has('Enter')).toBe(false);
  });

  test('the Inbox: g n from anywhere; on its page j and k move, Enter and o open, r reads, e dismisses, z undoes, c clears the read, m mutes, v and u the views, f the filters, . the menu', () => {
    const page = bindingsFor(['everywhere', 'inbox']);
    expect(page.get('g n')).toBe('goInbox');
    expect(page.get('j')).toBe('inbox.next');
    expect(page.get('k')).toBe('inbox.prev');
    expect(page.get('ArrowDown')).toBe('inbox.next');
    expect(page.get('ArrowUp')).toBe('inbox.prev');
    expect(page.get('r')).toBe('inbox.read');
    expect(page.get('e')).toBe('inbox.dismiss');
    expect(page.get('c')).toBe('inbox.dismissRead');
    expect(page.get('a')).toBe('inbox.readAll');
    expect(page.get('m')).toBe('inbox.mute');
    expect(page.get('o')).toBe('inbox.go');
    expect(page.get('u')).toBe('inbox.unread');
    expect(page.get('v')).toBe('inbox.view');
    expect(page.get('f')).toBe('inbox.filters');
    // Before the search page's own.
    expect(page.get('/')).toBe('inbox.search');
    expect(page.get('.')).toBe('inbox.menu');
    expect(page.get('z')).toBe('inbox.undo');
    expect(page.get('y')).toBe('inbox.act');
    expect(page.get('q')).toBe('inbox.quiet');
    expect(page.get('s')).toBe('inbox.muteSession');
    // The current line's, wherever the focus is; a control with the focus keeps its own.
    expect(page.get('Enter')).toBe('inbox.open');
  });

  test('r renames: on the session page and on Sessions, where the Inbox’s r reads', () => {
    expect(bindingsFor(['everywhere', 'session']).get('r')).toBe('session.rename');
    expect(bindingsFor(['everywhere', 'terminals']).get('r')).toBe('terminals.rename');
    expect(findShortcuts('rename').map((f) => f.shortcut.id)).toEqual([
      'session.rename',
      'terminals.rename',
    ]);
  });

  test('lists the keys the app listens for on a screen, sequences included', () => {
    const board = bindingsFor(['everywhere', 'board']);
    expect(board.get('g b')).toBe('goBoard');
    expect(board.get('?')).toBe('help');
    expect(board.get('ArrowLeft')).toBe('board.left');
    expect(board.get('h')).toBe('board.hide');
    expect(board.get('p')).toBe('board.pin');
    expect(board.get('g s')).toBe('goSettings');
    expect(board.get('g x')).toBe('goTrash');
  });

  test('the board reads in order with j and k, moves through the grid with the arrows, and between sections with [ and ]', () => {
    const board = bindingsFor(['everywhere', 'board']);
    expect(board.get('j')).toBe('board.next');
    expect(board.get('k')).toBe('board.prev');
    expect(board.get('ArrowDown')).toBe('board.down');
    expect(board.get('ArrowUp')).toBe('board.up');
    expect(board.get(']')).toBe('board.nextSection');
    expect(board.get('[')).toBe('board.prevSection');
    expect(board.get('o')).toBe('board.toggleSection');
  });

  test('every page reaches the day view, projects, usage and search', () => {
    const anywhere = bindingsFor(['everywhere']);
    expect(anywhere.get('g d')).toBe('goDays');
    expect(anywhere.get('g p')).toBe('goProjects');
    expect(anywhere.get('g y')).toBe('goUsage');
    expect(anywhere.get('/')).toBe('search');
    expect(anywhere.get('g a')).toBe('goData');
    expect(anywhere.get('g o')).toBe('goStorage');
    // On the board, / still finds a session on the board itself.
    expect(bindingsFor(['everywhere', 'board']).get('/')).toBe('board.search');
  });

  test('w, . and f work on every page, where the letter is not the page’s own', () => {
    for (const scope of ['board', 'session', 'settings', 'skills'] as const) {
      const page = bindingsFor(['everywhere', scope]);
      expect(page.get('w')).toBe('nextNeeds');
      expect(page.get('.')).toBe('lineMenu');
      expect(page.get('f')).toBe('filters');
    }
    // The lists with a detail answer both themselves: the line's menu, the filters of their bar.
    for (const scope of ['inbox', 'todo'] as const) {
      const page = bindingsFor(['everywhere', scope]);
      expect(page.get('w')).toBe('nextNeeds');
      expect(page.get('.')).toBe(`${scope}.menu`);
      expect(page.get('f')).toBe(`${scope}.filters`);
    }
    expect(bindingsFor(['everywhere', 'routines']).get('.')).toBe('routines.menu');
    expect(bindingsFor(['everywhere', 'terminals']).get('f')).toBe('terminals.full');
    expect(bindingsFor(['everywhere', 'calendar']).get('w')).toBe('calendar.week');
    expect(bindingsFor(['everywhere', 'improvements']).get('w')).toBe('improvements.withdraw');
    // The filters' key is listed on a page only while it has filters.
    const filters = SHORTCUT_GROUPS.find((g) => g.scope === 'everywhere')?.shortcuts.find(
      (s) => s.id === 'filters',
    );
    expect(filters?.shownWith).toBe('main [data-page-filters]');
  });

  test('the session page moves between rows and opens them', () => {
    const session = bindingsFor(['session']);
    expect(session.get('j')).toBe('session.nextRow');
    expect(session.get(']')).toBe('session.nextRow');
    expect(session.get('o')).toBe('session.toggleRow');
    expect(session.get('x')).toBe('session.expandAll');
    expect(session.get('l')).toBe('session.nextItem');
  });

  test('x is listed on the session page only while Expand all is there (the Evidence view)', () => {
    const shortcuts = SHORTCUT_GROUPS.find((g) => g.scope === 'session')?.shortcuts ?? [];
    const x = shortcuts.find((s) => s.id === 'session.expandAll');
    const j = shortcuts.find((s) => s.id === 'session.nextRow');
    if (!x || !j) throw new Error('missing');
    expect(x.shownWith).toBe('[data-expand-all]');
    const asked: string[] = [];
    const absent = (selector: string) => {
      asked.push(selector);
      return false;
    };
    expect(listedHere(x, true, absent)).toBe(false);
    expect(asked).toEqual(['[data-expand-all]']);
    expect(listedHere(x, true, () => true)).toBe(true);
    // Off its page it is listed as every other key is; keys with no control are always listed.
    expect(listedHere(x, false, absent)).toBe(true);
    expect(listedHere(j, true, absent)).toBe(true);
  });

  test('the three views: v opens the Overview from Sessions, t the chat or terminal from it', () => {
    expect(bindingsFor(['everywhere', 'terminals']).get('v')).toBe('terminals.overview');
    expect(bindingsFor(['everywhere', 'terminals']).get('t')).toBe('terminals.view');
    expect(bindingsFor(['everywhere', 'session']).get('t')).toBe('session.chat');
    // The session page's v still shows a row as a strip or as the grid.
    expect(bindingsFor(['everywhere', 'session']).get('v')).toBe('session.view');
  });
});

describe('the skills page', () => {
  test('moves through the skills, filters them and folds a group; g k leads there from anywhere', () => {
    const page = bindingsFor(['everywhere', 'skills']);
    expect(page.get('j')).toBe('skills.next');
    expect(page.get('k')).toBe('skills.prev');
    expect(page.get('/')).toBe('skills.search');
    expect(page.get('o')).toBe('skills.toggleGroup');
    expect(page.get('g k')).toBe('goSkills');
    expect(bindingsFor(['everywhere']).get('g k')).toBe('goSkills');
  });
});

describe('the sessions page', () => {
  test('moves between sessions, types into one, starts one and fills the window', () => {
    const page = bindingsFor(['everywhere', 'terminals']);
    expect(page.get('j')).toBe('terminals.next');
    expect(page.get('k')).toBe('terminals.prev');
    expect(page.get('Enter')).toBe('terminals.focus');
    expect(page.get('n')).toBe('terminals.new');
    expect(page.get('f')).toBe('terminals.full');
    expect(bindingsFor(['everywhere']).get('g c')).toBe('goTerminals');
  });

  test('jumps to what needs you, filters the list and folds a group', () => {
    const page = bindingsFor(['everywhere', 'terminals']);
    expect(page.get('w')).toBe('nextNeeds');
    expect(page.get('/')).toBe('terminals.search');
    expect(page.get('o')).toBe('terminals.toggleGroup');
  });

  test('[ and ] move between the prompts of the chat', () => {
    const page = bindingsFor(['everywhere', 'terminals']);
    expect(page.get('[')).toBe('terminals.prevPrompt');
    expect(page.get(']')).toBe('terminals.nextPrompt');
  });

  test('the way out of the message box and the way back into it are listed', () => {
    const everywhere = SHORTCUT_GROUPS.find((g) => g.scope === 'everywhere');
    const leave = everywhere?.shortcuts.find((s) => s.id === 'leaveBox');
    expect(leave?.keys).toEqual(['Escape']);
    expect(leave?.label).toStartWith('Leave the message box');
    // The box answers it: no page's listener takes Esc.
    expect(bindingsFor(['everywhere', 'terminals']).has('Escape')).toBe(false);
    expect(bindingsFor(['everywhere', 'terminals']).get('i')).toBe('terminals.focus');
  });

  test('the way out of a terminal is listed, and handled by the terminal itself', () => {
    const group = SHORTCUT_GROUPS.find((g) => g.scope === 'terminals');
    expect(group?.shortcuts.find((s) => s.id === 'terminals.leave')?.keys).toEqual(['Control+\\']);
    expect(bindingsFor(['terminals']).has('Control+\\')).toBe(false);
    expect(keyLabel('Control', true)).toBe('⌃');
    expect(keyLabel('Control', false)).toBe('Ctrl');
  });

  test("copies Claude's last reply and opens the Copy panel; the copy keys around the terminal are listed", () => {
    const page = bindingsFor(['everywhere', 'terminals']);
    expect(page.get('y')).toBe('terminals.copyReply');
    expect(page.get('c')).toBe('terminals.copyPieces');
    expect(page.get('g c')).toBe('goTerminals');
    const group = SHORTCUT_GROUPS.find((g) => g.scope === 'terminals');
    const keys = (id: string) => group?.shortcuts.find((s) => s.id === id)?.keys;
    expect(keys('terminals.copy')).toEqual(['Mod+c']);
    expect(keys('terminals.copyShown')).toEqual(['Mod+Shift+c']);
    expect(keys('terminals.copyReply')).toEqual(['y', 'Mod+Shift+l']);
    expect(bindingsFor(['terminals']).has('Mod+Shift+c')).toBe(false);
    expect(keyLabel('Shift', true)).toBe('⇧');
    expect(keyLabel('Shift', false)).toBe('Shift');
  });
});

describe('shortcutFor', () => {
  test('finds what a key does on a screen', () => {
    expect(shortcutFor('player', 'k')).toBe('player.toggle');
    expect(shortcutFor('player', 'Space')).toBe('player.toggle');
    expect(shortcutFor('player', '>')).toBe('player.faster');
    expect(shortcutFor('session', 'u')).toBe('session.back');
    expect(shortcutFor('session', 'z')).toBeNull();
  });
});

describe('keyLabel', () => {
  test('shows keys the way a keyboard prints them', () => {
    expect(keyLabel('ArrowUp')).toBe('↑');
    expect(keyLabel('Backspace')).toBe('⌫');
    expect(keyLabel('Escape')).toBe('Esc');
    expect(keyLabel('Space')).toBe('Space');
    expect(keyLabel('j')).toBe('J');
    expect(keyLabel('?')).toBe('?');
    expect(keyLabel('Mod', true)).toBe('⌘');
    expect(keyLabel('Mod', false)).toBe('Ctrl');
  });
});

describe('findShortcuts', () => {
  test('finds shortcuts by what they do or where they work', () => {
    const zoom = findShortcuts('zoom').map((s) => s.shortcut.id);
    expect(zoom).toContain('lightbox.zoomIn');
    expect(zoom).toContain('lightbox.zoomOut');
    expect(findShortcuts('frame').map((s) => s.shortcut.id)).toEqual([
      'player.prevFrame',
      'player.nextFrame',
    ]);
  });

  test('needs a word to look for', () => {
    expect(findShortcuts(' ')).toEqual([]);
  });
});
