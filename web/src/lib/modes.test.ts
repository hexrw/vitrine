// The mode table (modes.ts) has an answer for everything the app offers, and says what the simple
// mode shows. A new route, palette entry, key, menu, menu entry or Settings group fails here until
// the table says whether the simple mode shows it.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { SETTING_GROUPS, SETTINGS } from '@shared/settings-registry';
import { SIDEBAR_ITEMS } from '@shared/sidebar-items';
import type { HostedSession, TeamMember } from '@shared/types';
import { messageMenu } from './branch';
import { COMPOSIO_PALETTE } from './composio';
import { COMPOSIO_CONNECT_PALETTE, composioAppMenu } from './composio-apps';
import { CONNECTIONS_PALETTE } from './connections';
import { COMPUTERS_PALETTE } from './glossary-computers';
import { SESSION_DAEMON_PALETTE } from './glossary-daemon';
import { REMOTE_PALETTE } from './glossary-remote';
import { KEEP_MAC_AWAKE_PALETTE } from './glossary-settings';
import { ACTS } from './inbox-acts';
import { type InboxAction, inboxMenu, inboxPageMenu } from './inbox-menu';
import { KEYMAP, SCOPES } from './keymap';
import { lessonMenu, stepMenu } from './long';
import {
  COLUMN,
  columnShows,
  KEY_SCOPES,
  KEYS,
  keyAnswers,
  keyShows,
  MENUS,
  type MenuName,
  type ModeContext,
  macPage,
  menuIn,
  modeContext,
  modeOf,
  ownChoice,
  PAGE_MENUS,
  PAGES,
  PALETTE,
  pageShows,
  paletteShows,
  parseOwnMode,
  partShows,
  SETTINGS_GROUPS,
  SIMPLE_SETTINGS,
  settingShows,
  settingsGroupShows,
  shows,
  startIn,
} from './modes';
import { isPhoneLayout, moreEntries } from './phone';
import { preparedMenu } from './prepared-prompts';
import { reminderMenu } from './reminder-menu';
import type { MenuEntry } from './row-menu';
import { savedMenu } from './saved-prompts';
import { sessionCan } from './session-can';
import {
  barMenu,
  choiceMenu,
  headingMenu,
  pageMenu,
  type SessionMenuContext,
  sessionMenu,
} from './session-menu';
import type { TeamChoices } from './team';
import { memberMenu, teamPageMenu } from './team-page';
import { todoMenu } from './todo-menu';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const SIMPLE: ModeContext = { mode: 'simple', vault: false };
const SIMPLE_VAULT: ModeContext = { mode: 'simple', vault: true };
const ADVANCED: ModeContext = { mode: 'advanced', vault: false };

/** Every route's path, as router.tsx declares it. */
const ROUTES = [...read('../router.tsx').matchAll(/\bpath: '([^']+)'/g)].map((m) => m[1] ?? '');

/**
 * Every palette entry's id as command-palette.tsx writes it: `id: '…'`, a tuple's first word,
 * `id: \`x:…\``, and the ids it takes from a lib constant.
 */
const PALETTE_SOURCE = read('../features/palette/command-palette.tsx');
const PALETTE_IDS = [
  ...[...PALETTE_SOURCE.matchAll(/\bid: '([^']+)'/g)].map((m) => m[1] ?? ''),
  ...[...PALETTE_SOURCE.matchAll(/\[\s*'([a-z-]+)',\s*`/g)].map((m) => m[1] ?? ''),
  ...[...PALETTE_SOURCE.matchAll(/\bid: `([a-z-]+:)\$\{/g)].map((m) => m[1] ?? ''),
  ...Object.values(CONNECTIONS_PALETTE).map((e) => e.id),
  COMPOSIO_PALETTE.id,
  COMPOSIO_CONNECT_PALETTE.id,
  ...Object.values(REMOTE_PALETTE).map((e) => e.id),
  KEEP_MAC_AWAKE_PALETTE.id,
  SESSION_DAEMON_PALETTE.id,
  ...Object.values(COMPUTERS_PALETTE).map((e) => e.id),
];

/** Every row or page menu the lib builds, by the name its builder has. */
const BUILDERS = readdirSync(new URL('.', import.meta.url))
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .flatMap((f) => [...read(`./${f}`).matchAll(/export function (\w+Menu)\(/g)].map((m) => m[1]));

/** Each builder's answer: a menu of the table, or the hidden page whose menu it is. */
const BUILT: Record<string, MenuName | keyof typeof PAGE_MENUS> = {
  sessionMenu: 'session',
  barMenu: 'session',
  // A member's card on its team's page.
  memberMenu: 'member',
  teamPageMenu: 'team',
  choiceMenu: 'choice',
  headingMenu: 'heading',
  pageMenu: 'page',
  todoMenu: 'todo',
  inboxMenu: 'inbox',
  inboxPageMenu: 'inboxPage',
  reminderMenu: 'reminder',
  cardMenu: 'card',
  skillMenu: 'skill',
  routineMenu: 'routine',
  entryMenu: 'vaultEntry',
  composioAppMenu: 'composioApp',
  preparedMenu: 'prepared',
  messageMenu: 'message',
  savedMenu: 'saved',
  lessonMenu: 'lesson',
  stepMenu: 'longStep',
  improvementMenu: 'improvement',
  changeMenu: 'change',
  memoryMenu: 'memory',
  earlierMenu: 'earlier',
  ticketMenu: 'ticket',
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

const withSubs = (entries: readonly MenuEntry[]) =>
  entries.flatMap((e) => (e.sub ? [e, ...e.sub] : [e])).map((e) => e.id);

/** A session in a team, with another to go to: every entry teams have. */
const TEAMS: TeamChoices = {
  to: [{ id: 't1', name: 'Checkout' }],
  in: 't2',
  inTeam: true,
  canLead: true,
};

/** Every entry each menu of the simple mode's pages can show, over a row's states. */
const MENU_ENTRIES: Record<MenuName, string[]> = {
  session: withSubs([
    ...sessionMenu(hosted(), ctx({ notices: 2 })),
    ...sessionMenu(hosted(), ctx({ open: true, list: 'shown' })),
    ...sessionMenu(hosted({ status: 'busy' }), ctx({ open: true, view: 'terminal' })),
    ...sessionMenu(hosted({ backing: 'chat' }), ctx({ open: true, view: 'chat' })),
    ...sessionMenu(hosted({ long: null }), ctx()),
    ...sessionMenu(hosted({ long: { mode: 'long' } }), ctx()),
    ...sessionMenu(hosted({ state: 'sleeping', status: null }), ctx()),
    ...sessionMenu(hosted({ state: 'sleeping', archivedAt: 1 }), ctx()),
    // A carry-on held after the Mac slept: Carry on.
    ...sessionMenu(
      hosted({
        state: 'sleeping',
        status: null,
        carryOn: {
          id: 'c1',
          state: 'held',
          why: 'cache-gone',
          stoppedAt: 1,
          at: null,
          by: null,
          cache: null,
          tokens: null,
          coldUsd: null,
        },
      }),
      ctx(),
    ),
    ...sessionMenu(
      hosted(),
      ctx({
        groups: { shown: true, to: [{ id: 'g1', name: 'Release' }], inGroup: true, off: null },
      }),
    ),
    ...sessionMenu(hosted(), ctx({ teams: TEAMS })),
    ...barMenu(hosted(), { ...ctx({ open: true }), selection: true, asShown: false }),
    // Fit to this phone: the open session's terminal on a paired device.
    ...sessionMenu(hosted(), ctx({ open: true, view: 'terminal', phoneFit: { fitted: false } })),
  ]),
  choice: withSubs([
    ...choiceMenu([hosted(), hosted({ id: 'h2', archivedAt: 1 })], { daemon: true }),
    ...choiceMenu([hosted({ state: 'sleeping', status: null })], { daemon: true }),
    ...choiceMenu([hosted(), hosted({ id: 'h2' })], { daemon: true, teams: TEAMS }),
  ]),
  heading: withSubs([
    ...headingMenu({
      kind: 'project',
      label: 'shop',
      collapsed: false,
      project: true,
      groups: true,
    }),
    ...headingMenu({ kind: 'group', collapsed: true, first: false, last: false, team: true }),
    ...headingMenu({ kind: 'team', collapsed: false, paused: null }),
    ...headingMenu({ kind: 'team', collapsed: false, paused: { at: 1, by: 'owner', why: null } }),
  ]),
  team: withSubs([
    ...teamPageMenu({ paused: null }, [hosted()]),
    ...teamPageMenu({ paused: { at: 1, by: 'owner', why: null } }, [hosted()]),
  ]),
  member: withSubs(
    memberMenu({ member: { role: 'member' } as TeamMember, session: hosted() }, true),
  ),
  page: withSubs([
    ...pageMenu(
      { archived: false, prUrl: 'https://github.com/example/shop/pull/1' },
      {
        rename: true,
        resume: true,
      },
    ),
    ...pageMenu({ archived: true, prUrl: null }, { rename: false, resume: false }),
    ...pageMenu({ archived: false, prUrl: null }, { rename: false, resume: false, carryOn: true }),
    // Continue in Vitrine: an ended session that is not in Vitrine.
    ...pageMenu(
      { archived: false, prUrl: null },
      {
        rename: false,
        resume: false,
        can: sessionCan({
          session: { status: 'ended', cwd: '/Users/me/Work/shop', host: null, archived: false },
        }),
      },
    ),
  ]),
  todo: (['open', 'closed'] as const).flatMap((view) =>
    withSubs(
      todoMenu(
        {
          record: { kind: 'action', draft: 'Hello', link: 'https://example.com' },
          session: { hostedId: 'h1' },
        } as unknown as Parameters<typeof todoMenu>[0],
        { view, selected: false, history: false, busy: false } as Parameters<typeof todoMenu>[1],
      ),
    ),
  ),
  reminder: withSubs(
    reminderMenu(
      {
        kind: 'reminder',
        state: 'due',
        repeat: null,
        links: { hostedId: 'h1', sessionId: 'c1', url: null },
      } as unknown as Parameters<typeof reminderMenu>[0],
      1,
    ),
  ),
  inbox: withSubs(
    inboxMenu(
      {
        kind: 'note',
        readAt: null,
        about: { type: 'session', id: 'c1', label: 'Notes', path: '/s/c1' },
        acts: (
          [
            'run',
            'resume',
            'accept',
            'decline',
            'wake',
            'carryOn',
            'endTeam',
            'cancelRestart',
          ] as const
        ).map((act) => ({ act, id: 'r1' })),
      },
      { open: false, path: '/s/c1', kind: 'Note', quiet: false, sessionMuted: false },
    ).concat(
      inboxMenu(
        { kind: 'note', readAt: 5, dismissedAt: 5, about: null },
        { open: false, path: null, kind: 'Note', quiet: false },
      ),
    ),
  ),
  inboxPage: withSubs(inboxPageMenu({ unread: 1, read: 1, sessions: 1 })),
  composioApp: withSubs(
    (['active', 'expired', 'removing'] as const).flatMap((state) =>
      composioAppMenu({ id: 'a1', own: true, state }),
    ),
  ),
  message: withSubs([
    ...messageMenu(
      {
        kind: 'text',
        id: '0c9d1f7e-1111-4000-8000-000000000001:0',
        pos: 0,
        sub: 0,
        at: 1,
        text: 'Rounded.',
        messageId: 'm1',
      },
      { daemon: true },
    ),
    ...messageMenu(
      {
        kind: 'prompt',
        id: '0c9d1f7e-1111-4000-8000-000000000002:0',
        pos: 10,
        sub: 0,
        at: 2,
        text: 'And the total',
        command: null,
        queued: false,
        images: 0,
      },
      { daemon: true, hosted: hosted() },
    ),
  ]),
  prepared: withSubs([
    ...preparedMenu({ index: 0, count: 2 }, { sendRefusal: null, saved: true }),
    ...preparedMenu({ index: 1, count: 2 }, { sendRefusal: 'Not now.', saved: false }),
  ]),
  longStep: withSubs([...stepMenu(1, 2), ...stepMenu(2, 2)]),
  lesson: withSubs(
    (['kept', 'candidate', 'dropped', 'merged'] as const).flatMap((state) => [
      ...lessonMenu({ state, pinned: false, suggested: false }),
      ...lessonMenu({ state, pinned: true }),
    ]),
  ),
  saved: withSubs([
    ...savedMenu({ scope: 'global' }, { project: 'p1' }),
    ...savedMenu({ scope: 'p1' }, { project: null }),
  ]),
};

describe('the table answers for everything the app offers', () => {
  test('every route, and nothing that is no route', () => {
    expect(ROUTES.length).toBeGreaterThan(20);
    expect([...new Set(ROUTES)].sort()).toEqual(Object.keys(PAGES).sort());
  });

  test('every page of the column and its other buttons', () => {
    for (const item of SIDEBAR_ITEMS) expect(COLUMN[item]).toBeDefined();
  });

  test('every palette entry, and nothing the palette no longer has', () => {
    expect(PALETTE_IDS.length).toBeGreaterThan(40);
    const unanswered = PALETTE_IDS.filter((id) => !(id in PALETTE));
    expect(unanswered).toEqual([]);
    const gone = Object.keys(PALETTE).filter((id) => !PALETTE_IDS.includes(id));
    expect(gone).toEqual([]);
  });

  test('every key: its own answer or its screen’s, and each that answers everywhere by name', () => {
    expect(Object.keys(KEY_SCOPES).sort()).toEqual([...SCOPES].sort());
    for (const scope of SCOPES) {
      for (const binding of KEYMAP[scope]) {
        expect(KEYS[binding.id] ?? KEY_SCOPES[scope]).toBeDefined();
        if (scope === 'everywhere')
          expect([binding.id, KEYS[binding.id]]).toEqual([binding.id, expect.any(String)]);
      }
    }
    const ids = new Set(SCOPES.flatMap((s) => KEYMAP[s].map((b) => b.id)));
    expect(Object.keys(KEYS).filter((id) => !ids.has(id as never))).toEqual([]);
  });

  test('every menu the lib builds is in the table, or follows the hidden page it belongs to', () => {
    expect(BUILDERS.length).toBeGreaterThan(10);
    for (const builder of BUILDERS) {
      const name = BUILT[builder ?? ''];
      expect([builder, name]).toEqual([builder, expect.any(String)]);
      expect(name !== undefined && (name in MENUS || name in PAGE_MENUS)).toBe(true);
    }
    // A hidden page's menu follows a page that the simple mode hides.
    for (const page of Object.values(PAGE_MENUS)) expect(pageShows(page, SIMPLE)).toBe(false);
  });

  test('every entry those menus show, over a row’s states', () => {
    for (const [menu, ids] of Object.entries(MENU_ENTRIES)) {
      const table = MENUS[menu as MenuName] as Readonly<Record<string, string>>;
      expect([menu, ids.filter((id) => !(id in table))]).toEqual([menu, []]);
    }
  });

  test('every group of the Settings page, its own sections too', () => {
    const laidOut = read('../features/settings/settings-page.tsx').match(
      /const LAID_OUT = \[([^\]]+)\]/,
    )?.[1];
    const own = [...(laidOut ?? '').matchAll(/'([a-z-]+)'/g)].map((m) => m[1] ?? '');
    expect(own.length).toBeGreaterThan(5);
    const ids = [...SETTING_GROUPS.map((g) => g.id), ...own];
    expect(ids.filter((id) => !(id in SETTINGS_GROUPS))).toEqual([]);
  });
});

describe('what the simple mode shows', () => {
  test('the column: Sessions, the Map, To do, the Inbox, Usage, Blocked, Search, the Guide, Settings and the foot’s buttons', () => {
    const shown = Object.keys(COLUMN).filter((p) => columnShows(p as keyof typeof COLUMN, SIMPLE));
    expect(shown.sort()).toEqual(
      [
        'inbox',
        'todo',
        'sessions',
        'map',
        'usage',
        'blocked',
        'guide',
        'settings',
        'search',
        'helper',
        'shortcuts',
        'theme',
        'mode',
      ].sort(),
    );
    expect(columnShows('vault', SIMPLE)).toBe(false);
    expect(columnShows('vault', SIMPLE_VAULT)).toBe(true);
    for (const p of Object.keys(COLUMN))
      expect(columnShows(p as keyof typeof COLUMN, ADVANCED)).toBe(true);
  });

  test('pages: the hidden ones are Everything, Day by day, Projects, Skills, Routines, Improvements, the Master page and the rest', () => {
    for (const path of [
      '/sessions/{-$id}',
      '/s/$id',
      '/map',
      '/todo',
      '/inbox',
      '/search',
      '/settings',
      '/usage',
      '/usage/limits',
    ])
      expect(pageShows(path, SIMPLE)).toBe(true);
    for (const path of [
      '/everything',
      '/days',
      '/projects',
      '/skills/{-$id}',
      '/routines',
      '/improvements',
      '/master',
      '/calendar',
    ])
      expect(pageShows(path, SIMPLE)).toBe(false);
    expect(pageShows('/vault', SIMPLE)).toBe(false);
    expect(pageShows('/vault', SIMPLE_VAULT)).toBe(true);
    // A path the table does not know (not found) is never hidden.
    expect(pageShows('/nowhere', SIMPLE)).toBe(true);
  });

  test('the palette: by id and by prefix', () => {
    expect(paletteShows('new-session', SIMPLE)).toBe(true);
    expect(paletteShows('board', SIMPLE)).toBe(false);
    expect(paletteShows('mode', SIMPLE)).toBe(true);
    expect(paletteShows('new-in:p1', SIMPLE)).toBe(true);
    // Carry on after the Mac slept: how a stopped session continues, in the simple mode too.
    expect(paletteShows('carry-on:h1', SIMPLE)).toBe(true);
    expect(paletteShows('project:p1', SIMPLE)).toBe(false);
    expect(paletteShows('project:p1', ADVANCED)).toBe(true);
    expect(paletteShows('vault-lock', SIMPLE_VAULT)).toBe(true);
    // The header's session switcher is basic: in the simple mode too.
    expect(paletteShows('switcher', SIMPLE)).toBe(true);
  });

  test('keys: the way to a hidden page does nothing; a shown screen’s keys answer, bar the Activity panel’s', () => {
    expect(keyShows('goBoard', 'everywhere', SIMPLE)).toBe(false);
    expect(keyShows('goTodo', 'everywhere', SIMPLE)).toBe(true);
    expect(keyShows('board.next', 'board', SIMPLE)).toBe(false);
    expect(keyShows('terminals.next', 'terminals', SIMPLE)).toBe(true);
    expect(keyShows('terminals.activity', 'terminals', SIMPLE)).toBe(false);
    expect(keyShows('goVault', 'everywhere', SIMPLE_VAULT)).toBe(true);
    expect(keyShows('goBoard', 'everywhere', ADVANCED)).toBe(true);
    expect(keyShows('switcher', 'everywhere', SIMPLE)).toBe(true);
    expect(keyAnswers('switcher', SIMPLE)).toBe(true);
    // Pressed: the way to a hidden page does nothing; a screen's own key answers while it shows.
    expect(keyAnswers('goBoard', SIMPLE)).toBe(false);
    expect(keyAnswers('goInbox', SIMPLE)).toBe(true);
    expect(keyAnswers('board.next', SIMPLE)).toBe(true);
    expect(keyAnswers('terminals.activity', SIMPLE)).toBe(false);
  });

  test('every act of a notice is in its menu in the simple mode, where the button is', () => {
    for (const act of Object.keys(ACTS))
      expect(`${act}: ${MENUS.inbox[act as InboxAction]}`).toBe(`${act}: both`);
  });
  test('menus: the Activity panel, the project, grouping, compaction and accepting by itself go; a submenu left empty goes too', () => {
    const entries = sessionMenu(
      hosted(),
      ctx({
        open: true,
        groups: { shown: true, to: [{ id: 'g1', name: 'Release' }], inGroup: true, off: null },
      }),
    );
    const simple = withSubs(menuIn(entries, 'session', SIMPLE));
    for (const id of [
      'activity',
      'project',
      'moveToGroup',
      'newGroup',
      'leaveGroup',
      'compact',
      'autoAccept',
      'ask',
    ])
      expect(simple).not.toContain(id);
    // Ask is Advanced mode's, and a phone's and a paired device's in the simple mode too.
    for (const [paired, phone] of [
      [true, false],
      [false, true],
    ] as const) {
      const there = withSubs(
        menuIn(entries, 'session', modeContext('simple', true, paired, phone)),
      );
      expect(there).toContain('ask');
      expect(there).not.toContain('compact');
    }
    expect(withSubs(menuIn(entries, 'session', modeContext('simple', true, false)))).not.toContain(
      'ask',
    );
    expect(simple).toContain('rename');
    expect(menuIn(entries, 'session', ADVANCED)).toEqual(entries);
    expect(MENUS.session.carryOn).toBe('both');
    expect(MENUS.page.carryOn).toBe('both');
    // Fit to this phone is a paired device's, in either mode.
    expect(MENUS.session.fitPhone).toBe('both');
    for (const e of menuIn(entries, 'session', SIMPLE))
      if (e.sub) expect(e.sub.length).toBeGreaterThan(0);
  });

  test('Settings, Sessions: what a newcomer looks for; the whole group in Advanced mode and on a device', () => {
    for (const [group, keys] of Object.entries(SIMPLE_SETTINGS)) {
      const own: string[] = SETTINGS.filter((s) => s.group === group).map((s) => s.key);
      expect(keys.filter((key) => !own.includes(key))).toEqual([]);
    }
    const shown = (ctx: ModeContext) =>
      SETTINGS.filter((s) => s.group === 'sessions' && settingShows('sessions', s.key, ctx)).map(
        (s) => s.label,
      );
    expect(shown(SIMPLE)).toEqual([
      'Open a session on',
      'Sleep when idle for',
      'Keep this Mac awake',
    ]);
    expect(shown({ ...SIMPLE, device: true })).toEqual(shown({ ...SIMPLE, mode: 'advanced' }));
    expect(shown({ ...SIMPLE, mode: 'advanced' })).toContain('Voice languages');
    // A group with no list of its own shows whole.
    expect(settingShows('appearance', 'theme', SIMPLE)).toBe(true);
  });

  test('Settings: the mode, Appearance, Sessions, Notifications, the Inbox, the chat’s hooks and the desktop app', () => {
    const shown = Object.keys(SETTINGS_GROUPS).filter((g) => settingsGroupShows(g, SIMPLE));
    expect(shown.sort()).toEqual(
      [
        'appearance',
        'chat-hooks',
        'computers',
        'desktop',
        'inbox',
        'mode',
        'notifications',
        'remote',
        'sessions',
      ].sort(),
    );
    expect(settingsGroupShows('vault', SIMPLE_VAULT)).toBe(true);
    expect(settingsGroupShows('anything-new', SIMPLE)).toBe(false);
    expect(settingsGroupShows('anything-new', ADVANCED)).toBe(true);
  });

  test('parts of shown pages: the Activity panel, the slot, the list’s grouping and ordering, herdr', () => {
    for (const part of ['activity', 'slot', 'listView', 'herdr'] as const) {
      expect(partShows(part, SIMPLE)).toBe(false);
      expect(partShows(part, ADVANCED)).toBe(true);
    }
    // The machine's load shows only while something is wrong: to everyone.
    expect(partShows('load', SIMPLE)).toBe(true);
  });

  test('teams: one a session made is met in both modes, making and arranging them is Advanced', () => {
    expect(pageShows('/team/$id', SIMPLE)).toBe(true);
    expect(paletteShows('team:t1', SIMPLE)).toBe(true);
    expect(paletteShows('message-team:t1', SIMPLE)).toBe(true);
    expect(paletteShows('new-team', SIMPLE)).toBe(false);
    // Holding one, what it may spend and waking what it writes to: whoever meets a team may.
    for (const part of ['teamLimits', 'teamWake'] as const)
      expect(partShows(part, SIMPLE)).toBe(true);
    const shown = (entries: readonly MenuEntry[], menu: MenuName) =>
      menuIn(entries, menu, SIMPLE).map((e) => e.id);
    const row = menuIn(sessionMenu(hosted(), ctx({ teams: TEAMS })), 'session', SIMPLE);
    expect(row.find((e) => e.id === 'team')?.sub?.map((e) => e.id)).toEqual(['leaveTeam']);
    expect(shown(headingMenu({ kind: 'team', collapsed: false }), 'heading')).toEqual([
      'fold',
      'openTeam',
      'newInTeam',
      'renameTeam',
      'endTeam',
    ]);
    for (const part of ['teamsFirst', 'teamArrange'] as const) {
      expect(partShows(part, SIMPLE)).toBe(false);
      expect(partShows(part, ADVANCED)).toBe(true);
    }
  });

  test('an unanswered thing shows in Advanced mode only', () => {
    expect(shows(undefined, SIMPLE)).toBe(false);
    expect(shows(undefined, ADVANCED)).toBe(true);
  });

  test('`/` never opens Everything in the simple mode', () => {
    expect(startIn('/everything', 'simple')).toBe('/sessions');
    expect(startIn('/everything', 'advanced')).toBe('/everything');
    expect(startIn('/todo', 'simple')).toBe('/todo');
  });
});

describe('which mode a screen is in', () => {
  test('by the install: a new one (no row, the default off) is simple; one the migration marked is advanced', () => {
    expect(modeOf({ setting: undefined, own: null, phone: false })).toBe('simple');
    expect(modeOf({ setting: false, own: null, phone: false })).toBe('simple');
    expect(modeOf({ setting: true, own: null, phone: false })).toBe('advanced');
  });

  test('a browser’s own choice wins over the install’s', () => {
    expect(modeOf({ setting: true, own: 'simple', phone: false })).toBe('simple');
    expect(modeOf({ setting: false, own: 'advanced', phone: false })).toBe('advanced');
  });

  test('a phone is always simple, whatever the setting or the browser says', () => {
    expect(modeOf({ setting: true, own: null, phone: true })).toBe('simple');
    expect(modeOf({ setting: true, own: 'advanced', phone: true })).toBe('simple');
  });

  test('the Mac’s mode never decides a paired computer’s: it starts simple, and keeps what was chosen there', () => {
    for (const setting of [true, false, undefined]) {
      const there = (own: 'simple' | 'advanced' | null) =>
        modeOf({ setting, own, phone: false, paired: true });
      expect(there(null)).toBe('simple');
      expect(there('advanced')).toBe('advanced');
      expect(there('simple')).toBe('simple');
    }
  });

  test('a paired computer’s switch is only its own choice, never tied to the Mac’s mode', () => {
    for (const setting of [true, false, undefined]) {
      // Kept even where the install says the same, so the Mac turning it off changes nothing there.
      expect(ownChoice(setting, true, true)).toBe('advanced');
      expect(ownChoice(setting, false, true)).toBeNull();
    }
    // The Mac's own reads its setting and its own browser's choice, as before.
    expect(modeOf({ setting: true, own: null, phone: false, paired: false })).toBe('advanced');
    expect(modeOf({ setting: false, own: null, phone: false, paired: false })).toBe('simple');
  });

  test('a quick switch keeps a choice for this browser, and drops it once it matches the install', () => {
    expect(ownChoice(false, true)).toBe('advanced');
    expect(ownChoice(undefined, true)).toBe('advanced');
    expect(ownChoice(true, false)).toBe('simple');
    expect(ownChoice(true, true)).toBeNull();
    expect(ownChoice(false, false)).toBeNull();
    expect(ownChoice(undefined, false)).toBeNull();
  });

  test('the browser’s stored choice: only the two words count', () => {
    expect(parseOwnMode('simple')).toBe('simple');
    expect(parseOwnMode('advanced')).toBe('advanced');
    expect(parseOwnMode('everything')).toBeNull();
    expect(parseOwnMode(null)).toBeNull();
  });
});

describe("a phone's bar and its More sheet", () => {
  const MODES = [
    { mode: 'simple', vault: false },
    { mode: 'simple', vault: true },
    { mode: 'advanced', vault: false },
  ] as const;
  test('More lists only pages the mode shows, by the column’s own answers', () => {
    for (const ctx of MODES) {
      for (const entry of moreEntries(ctx, { master: true, helper: true })) {
        if (entry.kind === 'page') {
          expect(columnShows(entry.page, ctx)).toBe(true);
          expect(pageShows(entry.path, ctx)).toBe(true);
        }
      }
    }
  });
  test('the Map is there in the simple mode, on a phone and at a desk', () => {
    const maps = (ctx: ModeContext) =>
      moreEntries(ctx, { master: false, helper: false }).filter(
        (e) => e.kind === 'page' && e.page === 'map',
      ).length;
    expect(maps(modeContext('simple', false, false, true))).toBe(1);
    expect(maps(modeContext('simple', false, false))).toBe(1);
  });
  test('a page, its entry in the palette and its key show together', () => {
    const map = [PAGES['/map'], COLUMN.map, PALETTE.map, KEYS.goMap, KEY_SCOPES.map];
    expect(new Set(map)).toEqual(new Set(['both']));
  });
  test('the bar’s own pages and Settings are shown in every mode', () => {
    for (const ctx of MODES) {
      for (const path of ['/sessions', '/todo', '/inbox', '/settings', '/search']) {
        expect(pageShows(path, ctx)).toBe(true);
      }
    }
  });
});

describe('on a paired device', () => {
  test('the vault, which opens only on the Mac, is in no list, on or off', () => {
    const ctx = modeContext('simple', true, true);
    expect(columnShows('vault', ctx)).toBe(false);
    expect(pageShows('/vault', ctx)).toBe(false);
    const listed = moreEntries(ctx, { master: true, helper: true });
    expect(listed.some((e) => e.kind === 'page' && e.page === 'vault')).toBe(false);
  });
  test('the desk’s layout on a paired laptop changes nothing of what it may do', () => {
    // The layout asks the screen and the pointer alone; the vault stays out of its column.
    expect(isPhoneLayout({ coarse: false, width: 1440, short: 900 })).toBe(false);
    const ctx = modeContext(modeOf({ setting: true, own: null, phone: true }), true, true);
    expect(ctx).toEqual({ mode: 'simple', vault: false, device: true, paired: true });
    expect(columnShows('vault', ctx)).toBe(false);
    expect(columnShows('board', ctx)).toBe(false);
  });
  test('a paired computer in Advanced mode has every page but the Mac’s own', () => {
    const ctx = modeContext('advanced', true, true);
    const macs = (Object.keys(PAGES) as (keyof typeof PAGES)[]).filter((p) => !pageShows(p, ctx));
    expect(macs).toEqual(['/vault', '/p/$id/tickets', '/data']);
    expect(macs.map(macPage)).toEqual([true, true, true]);
    expect([macPage('/projects'), macPage('/nowhere'), macPage(undefined)]).toEqual([
      false,
      false,
      false,
    ]);
    for (const page of ['board', 'projects', 'skills', 'improvements', 'storage'] as const)
      expect(columnShows(page, ctx)).toBe(true);
    expect([columnShows('data', ctx), columnShows('vault', ctx)]).toEqual([false, false]);
    const hidden = Object.keys(PALETTE).filter((id) => !paletteShows(id, ctx));
    expect(hidden.filter((id) => !id.startsWith('vault'))).toEqual([
      'data',
      'connection-add',
      'composio-connect',
      'master-check-in',
      'improve-apply-all',
      'improve-prune-now',
      'tickets:',
    ]);
    expect(keyAnswers('goData', ctx)).toBe(false);
    expect(keyAnswers('goVault', ctx)).toBe(false);
    expect(keyAnswers('goProjects', ctx)).toBe(true);
    expect(settingsGroupShows('vault', ctx)).toBe(false);
    expect(settingsGroupShows('master', ctx)).toBe(true);
  });
  test('at the Mac, Advanced mode shows them all, and the simple mode none of the Mac’s own but the vault', () => {
    const mac = modeContext('advanced', false, false);
    for (const path of Object.keys(PAGES)) expect(pageShows(path, mac)).toBe(true);
    for (const id of Object.keys(PALETTE)) expect(paletteShows(id, mac)).toBe(true);
    // A phone that is not paired (a server listening beyond this machine) is the Mac's rule.
    for (const ctx of [modeContext('simple', true, false), modeContext('simple', true, true)])
      expect(pageShows('/data', ctx)).toBe(false);
  });
  test('at the Mac the simple mode lists it while it is on', () => {
    expect(columnShows('vault', modeContext('simple', true, false))).toBe(true);
    expect(columnShows('vault', modeContext('simple', false, false))).toBe(false);
  });
});
