// The rule of docs/web.md, "Where an action lives", checked by code: every action a row's key
// does is in that row's menu, every key a menu shows is in the key map, and the ? overlay and the
// palette call an action by the name its menu gives it. A new key fails here until it has a menu
// entry, or a line below saying where it lives instead.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { HostedSession, TodoItem } from '@shared/types';
import type { BoardEntry } from './board';
import { type CardAction, cardMenu } from './board-menu';
import { COMPOSIO_PALETTE } from './composio';
import {
  actionLabel,
  appButtons,
  COMPOSIO_CONNECT_PALETTE,
  composioAppMenu,
} from './composio-apps';
import { CONNECTIONS_PALETTE, CONNECTIONS_WORDS } from './connections';
import { EVERYTHING, IMPROVE_ACTIONS, ONLY_ON_MAC, SWITCHER } from './glossary';
import { CHAT } from './glossary-chat';
import { AUDIT, DECIDE, IMPROVE } from './glossary-improvements';
import { ROW_MENU } from './glossary-menus';
import { PANEL } from './glossary-panel';
import { NEW_ROUTINE, ROUTINE_ACTIONS, ROUTINES_PAGE } from './glossary-routines';
import { AFTER_SLEEP, CAN, PHONE_FIT, TERMINAL } from './glossary-terminal';
import { CONNECTIONS } from './glossary-tickets';
import { DEFAULTS, DROP, MARK_ANSWERED, MARK_DONE, OPEN_WHERE, REOPEN } from './glossary-todo';
import {
  ADD_MAILBOX,
  ENTRY_ACTIONS,
  EXPORT_VAULT,
  IMPORT_ENTRIES,
  LOCK_VAULT,
  NEW_ENTRY,
  VAULT_PAGE,
} from './glossary-vault';
import { VOICE } from './glossary-voice';
import { canApply, changeMenu, improvementMenu, offersApply } from './improvements';
import { inboxMenu } from './inbox-menu';
import { KEYMAP, type ShortcutId, type ShortcutScope } from './keymap';
import { parseSettingsSearch } from './route-search';
import { detailButtons, routineMenu } from './routines';
import { bindingKeys, type MenuEntry } from './row-menu';
import { sessionCan } from './session-can';
import {
  barMenu,
  choiceMenu,
  flatEntries,
  headingMenu,
  pageMenu,
  type SessionMenuContext,
  sessionMenu,
} from './session-menu';
import { viewEntries } from './session-views';
import { matchesText } from './settings-page';
import { findShortcuts, SHORTCUT_GROUPS } from './shortcuts';
import { ticketMenu } from './ticket-menu';
import {
  closedToast,
  reopenedToast,
  todoMain,
  todoMenu,
  todoPaletteEntries,
  todoViewOf,
} from './todo-menu';
import { entryButtons, entryMenu } from './vault';

/** The screens whose rows have menus. */
const ROW_SCOPES: readonly ShortcutScope[] = [
  'terminals',
  'board',
  'inbox',
  'todo',
  'skills',
  'improvements',
  'vault',
  'tickets',
];

/** Keys of those screens that act on no single row, and where a person finds them instead. */
const NOT_IN_MENUS: Partial<Record<ShortcutId, string>> = {
  'terminals.next': 'moves the choice: a click on a row',
  'terminals.prev': 'moves the choice: a click on a row',
  'terminals.search': 'the filter field over the list',
  'terminals.new': 'the New session button over the list',
  'terminals.leave': 'a click outside the terminal',
  'terminals.paste': 'the browser’s Paste',
  'terminals.copy': 'the browser’s Copy',
  'terminals.setAside': 'the + beside the chat’s box (on a phone, a sheet)',
  'terminals.answer': 'the main button of the card that waits in the chat, which shows the key',
  'terminals.prevPrompt': 'moves through the open chat: its scroll',
  'terminals.nextPrompt': 'moves through the open chat: its scroll',
  'terminals.savedPrompts': 'the + beside the chat’s box (on a phone, a sheet)',
  'board.next': 'moves the focus: the cards themselves',
  'board.prev': 'moves the focus: the cards themselves',
  'board.down': 'moves the focus: the cards themselves',
  'board.up': 'moves the focus: the cards themselves',
  'board.left': 'moves the focus: the cards themselves',
  'board.right': 'moves the focus: the cards themselves',
  'board.nextSection': 'moves the focus: the section headings',
  'board.prevSection': 'moves the focus: the section headings',
  'board.toggleSection': 'a section heading, clicked',
  'board.search': 'the Find a session field',
  'board.group': 'the Tickets and Sessions switch in the toolbar',
  'skills.next': 'moves the focus: the rows themselves',
  'skills.prev': 'moves the focus: the rows themselves',
  'skills.search': 'the filter field over the list',
  'skills.toggleGroup': 'a group heading, clicked',
  'inbox.next': 'moves the focus: the rows themselves',
  'inbox.prev': 'moves the focus: the rows themselves',
  'inbox.dismissRead': 'the Dismiss read button in the header',
  'inbox.readAll': 'the Mark all read button in the header',
  'inbox.unread': 'the views in the header',
  'inbox.view': 'the views in the header',
  'inbox.search': 'the Search button in the header',
  'inbox.filters': 'the Filters button in the header',
  'inbox.menu': 'opens the menu itself: the row’s “more” button',
  'inbox.undo': 'Undo in the toast',
  'todo.next': 'moves the current line: a click on a line',
  'todo.prev': 'moves the current line: a click on a line',
  'todo.choose': 'the options of the question shown, which are buttons',
  'todo.undo': 'Undo in the toast',
  'todo.view': 'the views over the list',
  'todo.find': 'the search button in the bar',
  'todo.filters': 'the Filters button in the bar',
  'todo.menu': 'the line’s "more" button',
  'todo.leave': 'a click on the line',
  'improvements.next': 'moves the focus: the rows themselves',
  'improvements.prev': 'moves the focus: the rows themselves',
  'vault.new': 'the New entry button in the header',
  'vault.newMailbox': 'the Add mailbox button in the header',
  'vault.lock': 'the Lock the vault button in the header',
  'vault.import': 'the Import entries button in the header',
  'vault.export': 'Export the vault in the header’s more menu',
  'tickets.move': 'moves the focus: the cards themselves',
  'tickets.filter': 'the Filter the tickets field',
};

const hosted = (over: Partial<HostedSession> = {}): HostedSession => ({
  id: 'h1',
  title: 'Notes',
  cwd: '/Users/me/Work/shop',
  claudeSessionId: 'c1',
  backing: 'terminal',
  state: 'running',
  position: 0,
  origin: 'new',
  originRef: null,
  pid: 1,
  exitCode: null,
  cols: 80,
  rows: 24,
  createdAt: 1,
  updatedAt: 1,
  startedAt: 1,
  exitedAt: null,
  lastAttachedAt: null,
  status: 'idle',
  waitingFor: null,
  viewers: 0,
  project: null,
  ...over,
});

const ctx = (over: Partial<SessionMenuContext> = {}): SessionMenuContext => ({
  daemon: true,
  open: false,
  chosen: false,
  unseen: true,
  ...over,
});

/** A card as the board's menu reads it; only what the menu looks at is filled in. */
const card = (over: Record<string, unknown> = {}): BoardEntry =>
  ({
    kind: 'session',
    key: 's:c1',
    status: 'waiting',
    archived: false,
    pinned: false,
    unread: true,
    session: { id: 'c1', cwd: '/Users/me/Work/shop', projectId: 'p1' },
    ...over,
  }) as unknown as BoardEntry;

/** Every entry each screen's menus can show, submenus' entries too, over a row's states. */
function menusOf(scope: ShortcutScope): MenuEntry[] {
  return shownIn(scope).flatMap((e) => (e.sub ? [e, ...e.sub] : [e]));
}

function shownIn(scope: ShortcutScope): MenuEntry[] {
  switch (scope) {
    case 'terminals':
      return [
        ...sessionMenu(hosted(), ctx()),
        ...sessionMenu(hosted(), ctx({ open: true, list: 'shown' })),
        ...sessionMenu(hosted({ status: 'busy' }), ctx({ open: true, view: 'terminal' })),
        // Through the Agent SDK: its terminal's entries disabled with why (lib/session-kind.ts).
        ...sessionMenu(hosted({ backing: 'chat' }), ctx({ open: true, view: 'chat' })),
        ...sessionMenu(hosted({ state: 'sleeping', status: null }), ctx()),
        ...sessionMenu(hosted({ state: 'sleeping', archivedAt: 1 }), ctx()),
        ...sessionMenu(
          hosted(),
          ctx({
            groups: { shown: true, to: [{ id: 'g1', name: 'Release' }], inGroup: true, off: null },
          }),
        ),
        // A wake-up pending: Wake now and Cancel join the menu (docs/scheduling.md).
        ...sessionMenu(
          hosted({
            state: 'sleeping',
            wakeUps: [
              {
                id: 'w-3f2a9c1d',
                at: 2,
                note: 'Check the deploy',
                as: 'same',
                by: 'rule',
                state: 'active',
                why: null,
                chain: 1,
                setAt: 1,
                setBy: 'session',
                sleeps: true,
              },
            ],
          }),
          ctx(),
        ),
        // What it asked for itself: its Cancel (docs/sessions.md, "A session ends itself").
        ...sessionMenu(
          hosted({ selfControl: { id: 's1', action: 'archive', why: 'Shipped', at: 1 } }),
          ctx(),
        ),
        ...barMenu(hosted(), { ...ctx({ open: true }), selection: true, asShown: false }),
        ...choiceMenu([hosted(), hosted({ id: 'h2', archivedAt: 1 })], { daemon: true }),
        ...headingMenu({
          kind: 'project',
          label: 'shop',
          collapsed: false,
          project: true,
          groups: true,
        }),
        ...headingMenu({ kind: 'group', collapsed: true, first: true, last: false }),
      ];
    case 'board':
      return [
        ...cardMenu(card(), { hostedId: 'h1' }),
        ...cardMenu(card({ kind: 'ticket', ticket: 'PRJ-1', sessions: [] }), { hostedId: null }),
      ] satisfies MenuEntry<CardAction>[];
    case 'inbox':
      return inboxMenu(
        {
          kind: 'routine-missed',
          readAt: null,
          about: { type: 'routine', id: 'r1', label: 'Daily review', path: '/routines?runs=r1' },
          acts: [{ act: 'run', id: 'r1' }],
        },
        {
          open: false,
          path: '/routines?runs=r1',
          kind: 'Routine missed its time',
          quiet: false,
          sessionMuted: false,
        },
      );
    case 'todo':
      return [
        { kind: 'action', where: 'https://example.com/pull/7', draft: 'Thanks' },
        { kind: 'question', defaultAction: 'keep it' },
      ].flatMap((record) =>
        (['h1', null] as const).flatMap((hostedId) =>
          todoMenu(
            {
              record: { id: 'a1', state: 'open', text: 'Post it', ...record },
              session: { hostedId },
            } as unknown as TodoItem,
            { view: 'open', selected: false, history: false, busy: false },
          ),
        ),
      );
    case 'improvements':
      return [
        ...improvementMenu({ state: 'new', sessionId: 'c1', duplicateOf: 'sg-1' }, { open: false }),
        ...improvementMenu({ state: 'proposed', sessionId: null }, { open: true }),
        ...improvementMenu({ state: 'withdrawn', sessionId: null }, { open: false }),
        ...changeMenu({ state: 'proposed', decidedAt: null, approvedText: null, sessionId: 'c1' }),
        ...changeMenu(
          { state: 'approved', decidedAt: 1, approvedText: 'x', sessionId: null },
          { on: true, how: 'file' },
        ),
      ];
    case 'vault':
      return entryMenu({ vaultId: 'g', username: 'me', hasPassword: true, totp: TOTP }, [
        { id: 'g', label: 'Global' },
      ]);
    case 'tickets':
      return [
        ...ticketMenu({ ...TICKET, workItemId: 'w1' }),
        ...ticketMenu({ ...TICKET, workItemId: null }),
      ];
    default:
      return [];
  }
}

const TICKET = {
  key: '#31',
  url: 'https://github.com/example/shop/issues/31',
  source: 'github',
  session: null,
  kind: null,
} as const;
const TOTP = { algorithm: 'SHA1', digits: 6, period: 30 } as const;

const label = (id: ShortcutId) =>
  SHORTCUT_GROUPS.flatMap((g) => g.shortcuts).find((s) => s.id === id)?.label ?? '';

describe('every row action is offered where a person looks', () => {
  for (const scope of ROW_SCOPES) {
    test(`${scope}: each key is in a row's menu, or says where it lives instead`, () => {
      const inMenus = new Set(menusOf(scope).flatMap((e) => (e.shortcut ? [e.shortcut] : [])));
      const missing = KEYMAP[scope]
        .map((b) => b.id)
        .filter((id) => !inMenus.has(id) && NOT_IN_MENUS[id] === undefined);
      expect(missing).toEqual([]);
      const both = KEYMAP[scope]
        .map((b) => b.id)
        .filter((id) => inMenus.has(id) && NOT_IN_MENUS[id]);
      expect(both).toEqual([]);
    });
  }

  test('nothing is excused that no longer has a key', () => {
    const keyed = new Set(Object.values(KEYMAP).flatMap((bindings) => bindings.map((b) => b.id)));
    expect(Object.keys(NOT_IN_MENUS).filter((id) => !keyed.has(id as ShortcutId))).toEqual([]);
  });
});

describe('one name for an action in its menu, the ? overlay and the palette', () => {
  // The session page's menu too: its Rename is the page's R.
  const keyed = [
    ...ROW_SCOPES.flatMap(menusOf),
    ...pageMenu({ archived: false, prUrl: null }, { rename: true, resume: true }),
  ].filter((e) => e.shortcut);

  test('every key a menu shows is in the key map', () => {
    for (const entry of keyed) {
      if (entry.shortcut) expect(bindingKeys(entry.shortcut).length).toBeGreaterThan(0);
    }
  });

  test('the overlay calls it by the menu’s name', () => {
    const differ = keyed
      .filter((e) => e.shortcut)
      .filter((e) => {
        const name = (e.name ?? e.label).toLowerCase();
        return !label(e.shortcut as ShortcutId)
          .toLowerCase()
          .startsWith(name);
      })
      .map((e) => `${e.shortcut}: “${label(e.shortcut as ShortcutId)}” for “${e.name ?? e.label}”`);
    expect(differ).toEqual([]);
  });

  test('typing the menu’s name in the palette finds the key', () => {
    for (const entry of keyed) {
      const found = findShortcuts(entry.name ?? entry.label).map((f) => f.shortcut.id);
      expect(found).toContain(entry.shortcut as ShortcutId);
    }
  });
});

describe('submenus', () => {
  test('a submenu holds entries only, one level deep, and its entries say their whole name', () => {
    const entries = shownIn('terminals').filter((e) => e.sub);
    expect([...new Set(entries.map((e) => e.id))].sort()).toEqual([
      'copy',
      'moveToGroup',
      'openElsewhere',
      'setMode',
      'setModel',
    ]);
    for (const parent of entries) {
      for (const sub of parent.sub ?? []) {
        expect(sub.sub).toBeUndefined();
        // A keyed one is named as its key is (the overlay, the palette).
        if (sub.shortcut) expect(sub.name).toBeTruthy();
      }
    }
  });
});

describe('Change icon… beside Rename, wherever a session or a project has a menu', () => {
  test('a row’s menu in every state, the bar’s and the palette’s: right after Rename', () => {
    const bar = barMenu(hosted(), { ...ctx({ open: true }), selection: true, asShown: false });
    const menus = [
      sessionMenu(hosted(), ctx()),
      sessionMenu(hosted({ status: 'busy' }), ctx({ open: true, view: 'terminal' })),
      sessionMenu(hosted({ state: 'sleeping', status: null }), ctx()),
      sessionMenu(hosted({ state: 'sleeping', archivedAt: 1 }), ctx()),
      bar,
      // The palette lists the open session's entries, submenus' flattened.
      flatEntries(bar),
    ];
    for (const menu of menus) {
      const at = menu.findIndex((e) => e.id === 'rename');
      expect(at).toBeGreaterThan(-1);
      expect(menu[at + 1]).toMatchObject({ id: 'changeIcon', label: 'Change icon…' });
    }
  });

  test('a known project’s heading has it, under the same name; a folder’s, which keeps none, not', () => {
    const project = (known: boolean) =>
      headingMenu({
        kind: 'project',
        label: 'shop',
        collapsed: false,
        project: known,
        groups: true,
      });
    expect(project(true).find((e) => e.id === 'changeIcon')?.label).toBe('Change icon…');
    expect(project(false).some((e) => e.id === 'changeIcon')).toBe(false);
  });
});

describe('Composio in the palette', () => {
  test('opens Settings searched to its group, under the group’s name', () => {
    expect(parseSettingsSearch(COMPOSIO_PALETTE.search)).toEqual(COMPOSIO_PALETTE.search);
    expect(COMPOSIO_PALETTE.search.q).toBe(COMPOSIO_PALETTE.label);
    expect(COMPOSIO_PALETTE.words).toContain('gmail');
  });
});

describe('Composio apps where a person looks', () => {
  const states = ['pending', 'active', 'failed', 'expired', 'gone', 'removing'] as const;

  test('every button a row shows is in its menu, under the same name', () => {
    for (const state of states) {
      const app = { id: 'a1', own: true, state };
      const menu = composioAppMenu(app);
      for (const action of appButtons(app)) {
        expect(menu.find((e) => e.id === action)?.label).toBe(actionLabel(action, app));
      }
    }
  });

  test('the menu always offers Remove, and Reconnect says why it waits on a removal', () => {
    for (const state of states) {
      const menu = composioAppMenu({ id: 'a1', own: true, state });
      expect(menu.at(-1)).toMatchObject({ id: 'remove', group: 'danger' });
    }
    const removing = composioAppMenu({ id: 'a1', own: true, state: 'removing' });
    expect(removing.find((e) => e.id === 'reconnect')?.disabled).toBeTruthy();
    expect(removing.at(-1)?.label).toBe('Remove again');
  });

  test('an account Vitrine has no row for offers nothing', () => {
    expect(composioAppMenu({ id: null, own: true, state: 'active' })).toEqual([]);
    expect(composioAppMenu({ id: 'a1', own: false, state: 'active' })).toEqual([]);
    expect(appButtons({ id: null, own: false, state: 'active' })).toEqual([]);
  });

  test('the palette’s Connect an app opens Settings searched to Composio, its dialog open', () => {
    expect(parseSettingsSearch(COMPOSIO_CONNECT_PALETTE.search)).toEqual(
      COMPOSIO_CONNECT_PALETTE.search,
    );
    expect(COMPOSIO_CONNECT_PALETTE.search.q).toBe(COMPOSIO_PALETTE.label);
    expect(COMPOSIO_CONNECT_PALETTE.words).toContain('gmail');
  });
});

describe('the needs-you panel: its buttons, its keys and the palette under one name', () => {
  const panel = SHORTCUT_GROUPS.find((g) => g.scope === 'panel');
  const labelled = (id: ShortcutId) => panel?.shortcuts.find((s) => s.id === id)?.label ?? '';

  test('Skip and Open are said first by their keys, and the palette finds them', () => {
    expect(labelled('panel.skip').startsWith(PANEL.skip)).toBe(true);
    expect(labelled('panel.open').startsWith(PANEL.open)).toBe(true);
    expect(panel?.title).toBe(PANEL.title);
    expect(findShortcuts(PANEL.title).map((f) => f.shortcut.id)).toContain('panel.skip');
  });

  test('its card answers the chat’s own key, and a refusal has none', () => {
    expect(bindingKeys('panel.answer')).toEqual(bindingKeys('terminals.answer'));
    expect(KEYMAP.panel.map((b) => b.id)).toEqual([
      'panel.answer',
      'panel.skip',
      'panel.open',
      'panel.hide',
    ]);
    expect(KEYMAP.panel.some((b) => /deny/i.test(labelled(b.id)))).toBe(false);
  });

  test('To do leads to it and the palette does too, both to one address', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    expect(read('../features/todo/todo-bar.tsx')).toMatch(
      /<Link\s+to="\/panel"(?:(?!<\/Link>)[\s\S])*PANEL\.from/,
    );
    expect(read('../features/palette/command-palette.tsx')).toMatch(
      /label: PANEL\.title,[\s\S]{0,250}to: '\/panel'/,
    );
  });
});

describe('Settings’ Connections in the palette', () => {
  const entries = Object.values(CONNECTIONS_PALETTE);

  test('one opens the row under its title, one its Add buttons under the name the buttons share', () => {
    expect(CONNECTIONS_PALETTE.open.label).toBe(CONNECTIONS.title);
    expect(CONNECTIONS_PALETTE.add.label).toBe(CONNECTIONS.addOne);
    for (const name of Object.values(CONNECTIONS.add)) expect(name.startsWith('Add ')).toBe(true);
  });

  test('the address each opens survives the route and its search finds the row', () => {
    for (const entry of entries) {
      expect(parseSettingsSearch(entry.search)).toEqual(entry.search);
      expect(matchesText(`${CONNECTIONS.about} ${CONNECTIONS_WORDS}`, entry.search.q)).toBe(true);
    }
    expect(parseSettingsSearch(CONNECTIONS_PALETTE.add.search).open).toBe('connection');
    expect(parseSettingsSearch(CONNECTIONS_PALETTE.open.search).open).toBeUndefined();
  });

  test('found by the providers’ names; no key of their own', () => {
    for (const entry of entries) {
      for (const word of ['GitHub', 'GitLab', 'Jira', 'token']) {
        expect(`${entry.label} ${entry.words}`.toLowerCase()).toContain(word.toLowerCase());
      }
    }
    const ids = Object.values(KEYMAP).flatMap((scope) => scope.map((b) => b.id));
    expect(ids.filter((id) => id.toLowerCase().includes('connection'))).toEqual([]);
  });
});

describe('Routines: a routine’s buttons are in its menu, under one name', () => {
  const states = ['active', 'paused', 'proposed'] as const;

  test('every button its detail shows is in its menu, with the same words', () => {
    for (const state of states) {
      const entries = routineMenu({ state, when: { kind: 'demand' }, nextAt: null });
      for (const { action } of detailButtons({ state, pausedWhy: null })) {
        expect(entries.find((e) => e.id === action)?.label).toBe(ROUTINE_ACTIONS[action]);
      }
    }
  });

  test('the page’s button, its key and the palette call it New routine; g r goes to the page', () => {
    expect(label('routines.new').startsWith(NEW_ROUTINE)).toBe(true);
    expect(findShortcuts(NEW_ROUTINE).map((f) => f.shortcut.id)).toContain('routines.new');
    expect(findShortcuts(ROUTINES_PAGE).map((f) => f.shortcut.id)).toContain('goRoutines');
    expect(bindingKeys('goRoutines')).toEqual(['g r']);
  });
});

describe('Everything, where the board lives', () => {
  test('the ? overlay finds it by the name the column and the palette show; g b still goes there', () => {
    expect(findShortcuts(EVERYTHING).map((f) => f.shortcut.id)).toContain('goBoard');
    expect(label('goBoard').startsWith(`Go to ${EVERYTHING}`)).toBe(true);
    expect(bindingKeys('goBoard')).toEqual(['g b']);
  });
});

describe('the Vault: a row’s buttons are in its menu, under one name', () => {
  test('every button a row shows is in its menu, with the same words, and enabled', () => {
    for (const e of [
      { vaultId: 'g', username: 'me', hasPassword: true, totp: TOTP },
      { vaultId: 'g', username: null, hasPassword: true, totp: null },
      { vaultId: 'g', username: 'me', hasPassword: false, totp: TOTP },
    ]) {
      const entries = entryMenu(e, [{ id: 'g', label: 'Global' }]);
      for (const action of entryButtons(e)) {
        const found = entries.find((m) => m.id === action);
        expect(found?.label).toBe(ENTRY_ACTIONS[action]);
        expect(found?.disabled ?? null).toBeNull();
      }
    }
  });

  test('the header’s buttons, their keys and the palette say New entry and Lock the vault; g e goes to the page', () => {
    expect(label('vault.new').startsWith(NEW_ENTRY)).toBe(true);
    expect(label('vault.lock').startsWith(LOCK_VAULT)).toBe(true);
    expect(label('vault.import').startsWith(IMPORT_ENTRIES)).toBe(true);
    expect(label('vault.export').startsWith(EXPORT_VAULT)).toBe(true);
    expect(findShortcuts(IMPORT_ENTRIES).map((f) => f.shortcut.id)).toContain('vault.import');
    expect(findShortcuts(NEW_ENTRY).map((f) => f.shortcut.id)).toContain('vault.new');
    expect(label('vault.newMailbox').startsWith(ADD_MAILBOX)).toBe(true);
    expect(findShortcuts(ADD_MAILBOX).map((f) => f.shortcut.id)).toContain('vault.newMailbox');
    expect(findShortcuts(VAULT_PAGE).map((f) => f.shortcut.id)).toContain('goVault');
    expect(bindingKeys('goVault')).toEqual(['g e']);
  });
});

describe('a suggestion’s row: the page and the session’s block offer the same menu', () => {
  test('Withdraw by its one name, enabled while it waits, and the details by Enter', () => {
    const page = improvementMenu({ state: 'new', sessionId: 'c1' }, { open: false });
    const block = improvementMenu(
      { state: 'new', sessionId: 'c1' },
      {
        open: false,
        onSessionPage: true,
      },
    );
    const withdraw = (entries: typeof page) => entries.find((e) => e.id === 'withdraw');
    expect(withdraw(page)).toEqual(withdraw(block));
    expect(withdraw(page)?.label).toBe(IMPROVE.withdraw);
    expect(withdraw(page)?.group).toBe('danger');
    expect(bindingKeys('improvements.withdraw')).toEqual(['w']);
    expect(page[0]?.shortcut).toBe('improvements.open');
    expect(findShortcuts(IMPROVE.withdraw).map((f) => f.shortcut.id)).toContain(
      'improvements.withdraw',
    );
  });

  test('Delete by its one name, d and the palette, for a withdrawn or rejected one on the page only', () => {
    const del = (entries: ReturnType<typeof improvementMenu>) =>
      entries.find((e) => e.id === 'delete');
    for (const state of ['withdrawn', 'rejected'] as const) {
      const entry = del(improvementMenu({ state, sessionId: 'c1' }, { open: false }));
      expect(entry).toMatchObject({
        label: IMPROVE.delete,
        group: 'danger',
        shortcut: 'improvements.delete',
      });
      expect(
        del(improvementMenu({ state, sessionId: 'c1' }, { open: false, onSessionPage: true })),
      ).toBeUndefined();
    }
    for (const state of ['new', 'parked', 'proposed', 'expired', 'merged'] as const)
      expect(del(improvementMenu({ state, sessionId: 'c1' }, { open: false }))).toBeUndefined();
    expect(bindingKeys('improvements.delete')).toEqual(['d']);
    expect(findShortcuts('Delete the suggestion').map((f) => f.shortcut.id)).toContain(
      'improvements.delete',
    );
  });
});

describe('a change card: its menu, its buttons, its keys and the palette under one name', () => {
  const waiting = changeMenu({
    state: 'proposed',
    decidedAt: null,
    approvedText: null,
    sessionId: 'c1',
  });
  const approvedEntry = {
    state: 'approved',
    decidedAt: 1,
    approvedText: 'Run one test file per command.',
    sessionId: null,
  } as const;
  const approved = changeMenu(approvedEntry);

  test('a waiting change: Approve, Edit, Reject and Later, each behind its key', () => {
    const keyed = waiting.filter((e) => e.shortcut).map((e) => [e.id, e.label, e.shortcut]);
    expect(keyed).toEqual([
      ['approve', DECIDE.approve, 'improvements.approve'],
      ['edit', DECIDE.edit, 'improvements.edit'],
      ['reject', DECIDE.reject, 'improvements.reject'],
      ['later', DECIDE.later, 'improvements.later'],
    ]);
    expect(bindingKeys('improvements.approve')).toEqual(['a']);
    expect(bindingKeys('improvements.edit')).toEqual(['e']);
    expect(bindingKeys('improvements.reject')).toEqual(['r']);
    expect(bindingKeys('improvements.later')).toEqual(['l']);
    expect(waiting.map((e) => e.id)).not.toContain('undo');
    expect(waiting.find((e) => e.id === 'copy')?.label).toBe(DECIDE.copyDraft);
  });

  test('a decided change: Undo and Copy the text, no decision twice', () => {
    expect(approved.map((e) => e.id)).toEqual(['undo', 'copy']);
    expect(approved.find((e) => e.id === 'copy')?.label).toBe(DECIDE.copy);
    const rejectedByReviewer = changeMenu({
      state: 'rejected',
      decidedAt: null,
      approvedText: null,
      sessionId: null,
    });
    expect(rejectedByReviewer.map((e) => e.id)).toEqual(['copy']);
  });

  test('an approved change while applying is on: Apply behind its key, Undo the apply once applied', () => {
    const facts = { on: true, how: 'file' } as const;
    const ready = changeMenu({ ...approvedEntry, state: 'approved' }, facts);
    expect(ready.map((e) => e.id)).toEqual(['apply', 'undo', 'copy']);
    expect(ready[0]).toMatchObject({ label: DECIDE.apply, shortcut: 'improvements.apply' });
    expect(bindingKeys('improvements.apply')).toEqual(['p']);
    // A repository's file: the same action starts the card's session.
    expect(changeMenu(approvedEntry, { on: true, how: 'card' })[0]?.label).toBe(
      DECIDE.startSession,
    );
    // Off, or a change only copied: no Apply.
    expect(changeMenu(approvedEntry, { on: false, how: 'file' }).map((e) => e.id)).toEqual([
      'undo',
      'copy',
    ]);
    expect(changeMenu(approvedEntry, { on: true, how: 'copy' }).map((e) => e.id)).not.toContain(
      'apply',
    );
    const applied = changeMenu(
      { ...approvedEntry, state: 'applied' },
      { on: true, how: 'file', applied: true },
    );
    expect(applied.map((e) => e.id)).toEqual(['undoApply', 'copy']);
    // On a paired device both say that only the Mac may, and the key does nothing.
    const away = { ...facts, away: true };
    const there = changeMenu({ ...approvedEntry, state: 'approved' }, away);
    expect(there.map((e) => [e.id, e.disabled ?? null])).toEqual([
      ['apply', ONLY_ON_MAC],
      ['undo', null],
      ['copy', null],
    ]);
    expect(offersApply({ state: 'approved' }, away)).toBe(true);
    expect(canApply({ state: 'approved' }, away)).toBe(false);
    expect(
      changeMenu({ ...approvedEntry, state: 'applied' }, { ...away, applied: true })[0],
    ).toMatchObject({ id: 'undoApply', disabled: ONLY_ON_MAC });
  });

  test('Review now, Approve the rest and Audit now: the page’s buttons and the palette use one name', () => {
    expect(DECIDE.reviewNow).toBe(IMPROVE_ACTIONS.reviewNow);
    expect(DECIDE.approveRest).toBe(IMPROVE_ACTIONS.approveRest);
    expect(AUDIT.now).toBe(IMPROVE_ACTIONS.auditNow);
  });
});

describe('an action item or question: To do and its session’s page offer the same menu', () => {
  const item = (record: Record<string, unknown>): TodoItem =>
    ({
      record: {
        id: 'a1',
        kind: 'action',
        state: 'open',
        text: 'Post the release note',
        where: 'https://example.com/pull/7',
        draft: 'Thanks',
        ...record,
      },
      session: { id: 'c1', hostedId: 'h1' },
    }) as unknown as TodoItem;
  const both = (it: TodoItem) => {
    const base = { selected: false, history: false, busy: false, view: todoViewOf(it.record) };
    return {
      todo: todoMenu(it, { ...base, place: 'todo' }),
      session: todoMenu(it, { ...base, place: 'session' }),
    };
  };

  /** To do's entries show its keys, which no other page answers. */
  const keyless = (entries: readonly MenuEntry[]) =>
    entries.map(({ shortcut: _key, name: _name, ...entry }) => entry);

  test('the swipe on a phone does the menu’s own first change, by its name', () => {
    const now = 1_000;
    const ended = (it: TodoItem) =>
      ({ ...it, session: { ...it.session, hostedId: null, status: 'ended' } }) as TodoItem;
    for (const [it, main] of [
      [item({}), { id: 'close', label: MARK_DONE, undone: true }],
      [item({ kind: 'question' }), { id: 'close', label: MARK_ANSWERED, undone: true }],
      [ended(item({})), { id: 'drop', label: DROP, undone: true }],
      // A call waits for the answer: closing it is told at once, so the swipe only shows the button.
      [
        item({ kind: 'question', waitingUntil: now + 1 }),
        { id: 'close', label: MARK_ANSWERED, undone: false },
      ],
      [
        item({ kind: 'question', waitingUntil: now }),
        { id: 'close', label: MARK_ANSWERED, undone: true },
      ],
    ] as const) {
      expect(todoMain(it, now)).toEqual(main);
      const first = both(it).todo.find((e) => e.group === 'state');
      expect({ id: first?.id, label: first?.label }).toEqual({ id: main.id, label: main.label });
    }
    expect(todoMain(item({ state: 'done' }), now)).toBeNull();
  });

  test('the toast after closing: one, six, and six with one its session has heard', () => {
    const now = 1_000;
    const six = [1, 2, 3, 4, 5, 6].map((n) => item({ id: `a${n}`, text: `Item ${n}` }));
    const ids = six.map((i) => i.record.id);
    expect(closedToast([six[0] as TodoItem], ['a1'], 'done', now)).toEqual({
      words: 'Done: Item 1',
      note: undefined,
      undo: ['a1'],
    });
    expect(closedToast(six, ids, 'dropped', now)).toEqual({
      words: 'Dropped: 6 items',
      note: undefined,
      undo: ids,
    });
    const waits = item({ id: 'a6', kind: 'question', text: 'Which?', waitingUntil: now + 1 });
    const heard = closedToast([...six.slice(0, 5), waits], ids, 'done', now);
    expect(heard.note).toBe('1 was already heard by its session');
    expect(heard.undo).toEqual(ids.slice(0, 5));
    // Alone, nothing is left to take back, and it says why.
    const alone = closedToast([waits], ['a6'], 'done', now);
    expect(alone.undo).toEqual([]);
    expect(alone.note).toContain('cannot be taken back');
    // Only what the server closed counts: one had left the list before.
    expect(closedToast(six, ids.slice(1), 'done', now).undo).toEqual(ids.slice(1));
    expect(reopenedToast(six, ids)).toBe('Reopened: 6 items');
    expect(reopenedToast(six, ['a2'])).toBe('Reopened: Item 2');
  });

  test('the session’s page leaves out its own page and Select; every other entry is the same', () => {
    const { todo, session } = both(item({}));
    expect(session.map((e) => e.id)).toEqual(
      todo.filter((e) => e.id !== 'session' && e.id !== 'select').map((e) => e.id),
    );
    expect(session.every((e) => e.shortcut === undefined)).toBe(true);
    for (const entry of session) expect(keyless(todo)).toContainEqual(entry);
    expect(session.find((e) => e.id === 'close')?.label).toBe(MARK_DONE);
    expect(session.find((e) => e.id === 'link')?.label).toBe(OPEN_WHERE);
  });

  test('the Sessions page’s home pane leaves out Select alone: the way to its session stays', () => {
    const it = item({});
    const base = { selected: false, history: false, busy: false, view: todoViewOf(it.record) };
    const todo = todoMenu(it, { ...base, place: 'todo' });
    const home = todoMenu(it, { ...base, place: 'home' });
    expect(home.map((e) => e.id)).toEqual(todo.filter((e) => e.id !== 'select').map((e) => e.id));
    for (const entry of home) expect(keyless(todo)).toContainEqual(entry);
    expect(home.map((e) => e.id)).toContain('session');
  });

  test('an open item of a session that has ended: Drop before Mark done', () => {
    const ids = (it: TodoItem) =>
      todoMenu(it, { selected: false, history: false, busy: false, view: 'open' })
        .map((e) => e.id)
        .filter((id) => id === 'close' || id === 'drop');
    expect(ids(item({}))).toEqual(['close', 'drop']);
    const ended = {
      ...item({}),
      session: { id: 'c1', hostedId: null, status: 'ended', hostedState: null },
    } as unknown as TodoItem;
    expect(ids(ended)).toEqual(['drop', 'close']);
    const asleep = {
      ...item({}),
      session: { id: 'c1', hostedId: 'h1', status: 'ended', hostedState: 'sleeping' },
    } as unknown as TodoItem;
    expect(ids(asleep)).toEqual(['close', 'drop']);
  });

  test('Go with its default on an open question that has one, its words under it', () => {
    const entry = (it: TodoItem) => both(it).todo.find((e) => e.id === 'default');
    const asks = { kind: 'question', defaultAction: 'keep it' };
    expect(entry(item(asks))).toMatchObject({ label: DEFAULTS.go, note: 'keep it' });
    expect(entry(item({ ...asks, defaultAction: null }))).toBeUndefined();
    expect(entry(item({ ...asks, state: 'answered' }))).toBeUndefined();
  });

  test('Later on what can wait, Bring back on what was put off', () => {
    const ids = (it: TodoItem) => both(it).todo.map((e) => e.id);
    expect(ids(item({}))).toContain('later');
    expect(ids(item({}))).not.toContain('back');
    expect(ids({ ...item({}), laterUntil: 5 })).toContain('back');
    // A session stands still for this one, and a closed one is done with.
    const waits = item({ kind: 'question', waitingUntil: Date.now() + 60_000 });
    expect(ids(waits)).not.toContain('later');
    expect(ids(item({ state: 'done' }))).not.toContain('later');
  });

  test('Open the link only for a web address; closed, Reopen in both', () => {
    expect(both(item({ where: 'the team channel' })).session.map((e) => e.id)).not.toContain(
      'link',
    );
    const { todo, session } = both(item({ state: 'done' }));
    expect(session.find((e) => e.id === 'reopen')?.label).toBe(REOPEN);
    expect(todo.find((e) => e.id === 'reopen')).toEqual(session.find((e) => e.id === 'reopen'));
    expect(session.map((e) => e.id)).not.toContain('close');
  });

  test('the palette names each entry as the menu does, the item after it, History left out', () => {
    const it = item({});
    const menu = todoMenu(it, {
      view: 'open',
      selected: false,
      history: null,
      busy: false,
      place: 'session',
    });
    const palette = todoPaletteEntries([it], null);
    // Later's times are an entry each there.
    expect(palette.map((p) => p.entry)).toEqual(menu.flatMap((e) => e.sub ?? [e]));
    expect(menu.map((e) => e.id)).not.toContain('history');
    for (const p of palette) {
      const said = p.entry.id === 'later' ? `Later, ${p.entry.label}` : p.entry.label;
      expect(p.label).toBe(`${said}: Post the release note`);
    }
    // Busy: closing says why it waits, in the menu and the palette alike.
    expect(
      todoPaletteEntries([it], 'a1').find((p) => p.entry.id === 'close')?.entry.disabled,
    ).toBeTruthy();
  });
});

describe('the header’s session switcher', () => {
  test('its button, its key and the palette call it Switch session; ⌘O opens it from anywhere', () => {
    expect(label('switcher').startsWith(SWITCHER.name)).toBe(true);
    expect(findShortcuts(SWITCHER.name).map((f) => f.shortcut.id)).toContain('switcher');
    expect(bindingKeys('switcher')).toEqual(['Mod+o']);
    // Its own listener answers it (the app-wide one leaves ⌘ and Ctrl to the browser).
    expect(KEYMAP.everywhere.find((b) => b.id === 'switcher')?.listed).toBe(true);
  });

  test('no other key of any screen is ⌘O', () => {
    const others = Object.values(KEYMAP)
      .flat()
      .filter((b) => b.id !== 'switcher' && b.keys.some((k) => k.toLowerCase() === 'mod+o'));
    expect(others).toEqual([]);
  });
});

describe('speaking into a box', () => {
  test('its button, its key and the palette call it Speak; ⌘⇧U speaks into the box from anywhere', () => {
    expect(label('speak').startsWith(VOICE.speak)).toBe(true);
    expect(findShortcuts(VOICE.speak).map((f) => f.shortcut.id)).toContain('speak');
    expect(bindingKeys('speak')).toEqual(['Mod+Shift+u']);
    expect(KEYMAP.everywhere.find((b) => b.id === 'speak')?.listed).toBe(true);
  });

  test('no other key of any screen is ⌘⇧U', () => {
    const others = Object.values(KEYMAP)
      .flat()
      .filter((b) => b.id !== 'speak' && b.keys.some((k) => k.toLowerCase() === 'mod+shift+u'));
    expect(others).toEqual([]);
  });
});

describe("a phone's header menu: the views", () => {
  test('named as the switch names them, the one in view checked, in the open group', () => {
    const entries = viewEntries('chat', true);
    expect(entries.map((e) => e.label)).toEqual([CHAT.overview, CHAT.chat, CHAT.terminal]);
    expect(entries.filter((e) => e.checked).map((e) => e.id)).toEqual(['chat']);
    for (const e of entries) expect(e.group).toBe('open');
  });
  test('no Overview while the session’s Claude session is not known, unless it is in view', () => {
    expect(viewEntries('terminal', false).map((e) => e.id)).toEqual(['chat', 'terminal']);
    expect(viewEntries('overview', false).map((e) => e.id)).toEqual([
      'overview',
      'chat',
      'terminal',
    ]);
  });
});

describe('Fit to this phone, where a person looks', () => {
  const fitIn = (over: Partial<SessionMenuContext>, s = hosted()) =>
    sessionMenu(s, ctx({ open: true, view: 'terminal', ...over })).find((e) => e.id === 'fitPhone');
  test('in the open session’s menu on a paired device, with its terminal in view and running', () => {
    expect(fitIn({ phoneFit: { fitted: false } })).toMatchObject({
      label: PHONE_FIT.fit,
      name: PHONE_FIT.fit,
      group: 'open',
    });
    // Fitted, the same entry gives the size back, under the same name.
    expect(fitIn({ phoneFit: { fitted: true } })).toMatchObject({
      label: PHONE_FIT.back,
      name: PHONE_FIT.fit,
    });
  });
  test('nowhere else: not a paired device, a row not open, the chat in view, a sleeping session', () => {
    expect(fitIn({ phoneFit: null })).toBeUndefined();
    expect(fitIn({ phoneFit: { fitted: false }, open: false })).toBeUndefined();
    expect(fitIn({ phoneFit: { fitted: false }, view: 'chat' })).toBeUndefined();
    expect(
      fitIn({ phoneFit: { fitted: false } }, hosted({ state: 'sleeping', status: null })),
    ).toBeUndefined();
  });
  test('the bar’s sheet and the palette list it, from the same menu', () => {
    const bar = barMenu(hosted(), {
      ...ctx({ open: true, view: 'terminal', phoneFit: { fitted: false } }),
      selection: false,
      asShown: false,
    });
    expect(bar.some((e) => e.id === 'fitPhone')).toBe(true);
  });
});

describe('Carry on after the Mac slept, where a person looks', () => {
  const carryOn = {
    id: 'c1',
    state: 'held' as const,
    why: 'cache-gone',
    stoppedAt: 1,
    at: null,
    by: null,
    cache: null,
    tokens: null,
    coldUsd: null,
  };

  test('the row’s menu, the session page’s and the palette call it by the button’s name', () => {
    const row = sessionMenu(hosted({ state: 'sleeping', status: null, carryOn }), {
      daemon: true,
      open: false,
      chosen: false,
      unseen: false,
    }).find((e) => e.id === 'carryOn');
    const page = pageMenu(
      { archived: false, prUrl: null },
      { rename: false, resume: false, carryOn: true },
    ).find((e) => e.id === 'carryOn');
    expect(row?.label).toBe(AFTER_SLEEP.carryOn);
    expect(page?.label).toBe(AFTER_SLEEP.carryOn);
    expect(AFTER_SLEEP.palette('Notes').startsWith(AFTER_SLEEP.paletteName)).toBe(true);
    expect(matchesText(AFTER_SLEEP.palette('Notes'), 'carry on')).toBe(true);
  });

  test('none offered without a held one', () => {
    const ctx = { daemon: true, open: false, chosen: false, unseen: false };
    expect(sessionMenu(hosted(), ctx).some((e) => e.id === 'carryOn')).toBe(false);
    expect(
      pageMenu({ archived: false, prUrl: null }, { rename: false, resume: false }).some(
        (e) => e.id === 'carryOn',
      ),
    ).toBe(false);
  });
});

describe('what is copied for the Mac, on a paired device', () => {
  const labels = (away: boolean) => {
    const ctx = { daemon: true, open: false, chosen: false, unseen: false, away };
    const row = sessionMenu(hosted(), ctx).flatMap((e) => e.sub ?? []);
    const page = pageMenu({ archived: false, prUrl: null }, { rename: false, resume: true, away });
    const board = cardMenu(card(), { hostedId: null, away });
    return [...row, ...page, ...board]
      .filter((e) => e.id === 'copyResume' || e.id === 'copyPath')
      .map((e) => e.label);
  };

  test('the resume command and the folder say that they are of use there', () => {
    expect(labels(false)).toContain(ROW_MENU.copyResume);
    expect(labels(false).filter((label) => label.includes('Mac'))).toEqual([]);
    const away = labels(true);
    expect(away).toHaveLength(labels(false).length);
    expect(away.filter((label) => !/on the Mac$/.test(label))).toEqual([]);
  });
});

describe('what only the Mac may do, on a paired device', () => {
  const at = (over: Partial<HostedSession>, away: boolean) =>
    sessionMenu(hosted(over), {
      daemon: true,
      open: false,
      chosen: false,
      unseen: false,
      sdkOn: true,
      away,
    })
      .flatMap((e) => (e.sub ? [e, ...e.sub] : [e]))
      .map((e) => e.id);
  const archived = { state: 'sleeping', status: null, archivedAt: 5 } as const;

  test('a session is not offered the other kind it can run in', () => {
    expect(at({}, false)).toContain('withoutTerminal');
    expect(at({}, true)).not.toContain('withoutTerminal');
    expect(at({ backing: 'chat' }, false)).toContain('inTerminal');
    expect(at({ backing: 'chat' }, true)).not.toContain('inTerminal');
  });

  test('Remove for good is left out, for one and for several; Remove terminal stays', () => {
    expect(at(archived, false)).toContain('removeForGood');
    expect(at(archived, true)).not.toContain('removeForGood');
    expect(at(archived, true)).toContain('remove');
    const many = (away: boolean) =>
      choiceMenu([hosted(archived), hosted({ ...archived, id: 'h2' })], { daemon: true, away }).map(
        (e) => e.id,
      );
    expect(many(false)).toContain('removeForGoodAll');
    expect(many(true)).not.toContain('removeForGoodAll');
  });
});

describe('Continue in Vitrine, for a session that is not in Vitrine', () => {
  const known = { cwd: '/Users/me/Work/shop', host: null, archived: false };
  const doors = (can: ReturnType<typeof sessionCan>) => [
    cardMenu(card(), { hostedId: null, can }).find((e) => e.id === 'continueHere'),
    pageMenu({ archived: false, prUrl: null }, { rename: false, resume: false, can }).find(
      (e) => e.id === 'continueHere',
    ),
  ];

  test('ended: in its card’s menu and its page’s, under one name', () => {
    for (const entry of doors(sessionCan({ session: { ...known, status: 'ended' } }))) {
      expect(entry).toMatchObject({ label: CAN.continueHere, disabled: null });
    }
  });

  test('still running elsewhere: shown in both, disabled, saying to close it there first', () => {
    for (const entry of doors(sessionCan({ session: { ...known, status: 'busy' } }))) {
      expect(entry?.disabled).toBe(TERMINAL.elsewhereRow);
    }
  });

  test('in Vitrine already: in neither', () => {
    const can = sessionCan({ hosted: { state: 'sleeping', archivedAt: null } });
    expect(doors(can)).toEqual([undefined, undefined]);
  });
});
