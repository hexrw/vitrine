import { describe, expect, test } from 'bun:test';
import type { HostedAutoAccept, HostedSession } from '@shared/types';
import { grouped, keyHint, MENU_GROUPS, type MenuEntry } from './row-menu';
import { barMenu, choiceMenu, type SessionMenuContext, sessionMenu } from './session-menu';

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
  project: { id: 'p1', name: 'shop', forge: null, forgeHost: null, repoPath: null },
  ...over,
});

const ctx = (over: Partial<SessionMenuContext> = {}): SessionMenuContext => ({
  daemon: true,
  open: false,
  chosen: false,
  unseen: false,
  ...over,
});

const ids = (entries: readonly MenuEntry[]) => entries.map((e) => e.id);
const entry = (entries: readonly MenuEntry[], id: string) => entries.find((e) => e.id === id);

describe('a row’s menu, by state', () => {
  test('running and idle: open and view, stop and Keep awake, organise, copy, Remove last', () => {
    const menu = sessionMenu(hosted(), ctx());
    expect(ids(menu)).toEqual([
      'open',
      'showTerminal',
      'openTab',
      'full',
      'activity',
      'sessionPage',
      'project',
      'stop',
      'compact',
      'keepAwake',
      'rename',
      'newHere',
      'choose',
      'done',
      'copyReply',
      'copyPieces',
      'copyId',
      'copyResume',
      'copyPath',
      'remove',
    ]);
    expect(grouped(menu).map((g) => g[0]?.group)).toEqual([
      'open',
      'state',
      'organise',
      'copy',
      'danger',
    ]);
  });

  test('working: as idle, with Interrupt after Stop; the open one types in it instead of opening', () => {
    const busy = ids(sessionMenu(hosted({ status: 'busy' }), ctx()));
    expect(busy.filter((id) => id !== 'interrupt')).toEqual(ids(sessionMenu(hosted(), ctx())));
    expect(busy.slice(busy.indexOf('stop'), busy.indexOf('stop') + 2)).toEqual([
      'stop',
      'interrupt',
    ]);
    const open = sessionMenu(hosted({ status: 'busy' }), ctx({ open: true }));
    expect(ids(open).slice(0, 4)).toEqual(['focus', 'showTerminal', 'find', 'openTab']);
  });

  test('waiting on the owner: Answer comes right after the ways to open it', () => {
    const menu = sessionMenu(hosted({ status: 'waiting', waitingFor: 'permission prompt' }), ctx());
    expect(grouped(menu)[1]?.map((e) => e.id)).toEqual(['answer']);
    expect(entry(menu, 'answer')?.note).toBeTruthy();
  });

  test('answers waiting: Send answers now, disabled with the reason when they cannot go now', () => {
    const s = hosted({ answersWaiting: 2 });
    expect(entry(sessionMenu(s, ctx()), 'sendAnswers')?.disabled).toBeNull();
    expect(entry(sessionMenu(s, ctx({ sendNow: 'Not here' })), 'sendAnswers')?.disabled).toBe(
      'Not here',
    );
    expect(entry(sessionMenu(hosted(), ctx()), 'sendAnswers')).toBeUndefined();
  });

  test('sleeping or exited: Wake instead of Stop; without the daemon it says why', () => {
    for (const state of ['sleeping', 'exited'] as const) {
      const menu = sessionMenu(hosted({ state, status: null, pid: null }), ctx());
      expect(entry(menu, 'wake')?.disabled).toBeNull();
      expect(entry(menu, 'stop')).toBeUndefined();
      expect(entry(menu, 'copyReply')?.disabled).toBeNull();
    }
    const off = sessionMenu(hosted({ state: 'sleeping', status: null }), ctx({ daemon: false }));
    expect(entry(off, 'wake')?.disabled).toBe('The session daemon is not running');
  });

  test('running elsewhere: Wake disabled, saying to close it there first', () => {
    const menu = sessionMenu(
      hosted({ state: 'sleeping', status: null, liveElsewhere: true }),
      ctx(),
    );
    expect(entry(menu, 'wake')?.disabled).toBe('Running elsewhere: close it there first');
  });

  test('archived: Bring back instead of Done; no Wake and no Keep awake', () => {
    const menu = sessionMenu(hosted({ state: 'sleeping', status: null, archivedAt: 5 }), ctx());
    expect(ids(menu)).toContain('bringBack');
    for (const gone of ['done', 'wake', 'stop', 'keepAwake']) expect(ids(menu)).not.toContain(gone);
  });

  test('Done says that it archives, Remove what it deletes and what stays: never taken for each other', () => {
    const menu = sessionMenu(hosted(), ctx());
    expect(entry(menu, 'done')).toMatchObject({
      label: 'Done',
      note: 'Archives it: out of the list, nothing deleted. Bring back undoes it',
    });
    expect(entry(menu, 'remove')).toMatchObject({
      label: 'Remove',
      group: 'danger',
      note: 'Deletes its terminal and record; Claude’s transcript stays. No undo',
    });
    const many = choiceMenu([hosted({ id: 'a' }), hosted({ id: 'b' })], { daemon: true });
    expect(many.find((e) => e.id === 'doneAll')?.note).toBe(
      'Archives them: out of the list, nothing deleted. Bring back undoes it',
    );
  });

  test('never run here: no full window; copying a reply says why it cannot yet', () => {
    const menu = sessionMenu(hosted({ state: 'sleeping', status: null, startedAt: null }), ctx());
    expect(ids(menu)).not.toContain('full');
    expect(entry(menu, 'copyReply')?.disabled).toBe('It never ran here: nothing to copy yet');
  });

  test('no Claude session yet: no session page, and no resume command to copy', () => {
    const menu = sessionMenu(hosted({ claudeSessionId: null, project: null }), ctx());
    expect(ids(menu)).not.toContain('sessionPage');
    expect(ids(menu)).not.toContain('project');
    expect(entry(menu, 'copyResume')?.disabled).toBe('Its Claude session is not known yet');
  });

  test('interrupted by a restart: Continue; unseen: Mark as read; chosen: Leave out', () => {
    const menu = sessionMenu(
      hosted({ restartResumedAt: 1, cutBusy: true }),
      ctx({ unseen: true, chosen: true }),
    );
    expect(ids(menu)).toContain('continue');
    expect(ids(menu)).toContain('markRead');
    expect(entry(menu, 'choose')?.label).toBe('Leave out of the choice');
  });

  test('the open session’s switches say how they stand', () => {
    const menu = sessionMenu(
      hosted({ keepAwake: true }),
      ctx({ open: true, activityOpen: true, full: true }),
    );
    expect(entry(menu, 'activity')?.checked).toBe(true);
    expect(entry(menu, 'keepAwake')?.checked).toBe(true);
    expect(entry(menu, 'full')?.label).toBe('Leave full window');
  });

  test('the list: hidden or shown again from every menu, with L, where the page has it beside', () => {
    const shown = sessionMenu(hosted(), ctx({ open: true, list: 'shown' }));
    expect(ids(shown).slice(0, 7)).toEqual([
      'focus',
      'showTerminal',
      'find',
      'openTab',
      'full',
      'list',
      'activity',
    ]);
    expect(entry(shown, 'list')).toMatchObject({
      label: 'Hide the list',
      name: 'List',
      shortcut: 'terminals.list',
    });
    const hidden = sessionMenu(hosted(), ctx({ open: true, list: 'hidden' }));
    expect(entry(hidden, 'list')?.label).toBe('Show the list');
    // Another row's menu hides it as it opens that session; a phone has no list beside.
    expect(entry(sessionMenu(hosted(), ctx({ list: 'shown' })), 'list')?.label).toBe(
      'Hide the list',
    );
    expect(entry(sessionMenu(hosted(), ctx()), 'list')).toBeUndefined();
    expect(
      ids(barMenu(hosted(), { ...ctx({ list: 'hidden' }), selection: false, asShown: false })),
    ).toContain('list');
  });
});

const auto = (over: Partial<HostedAutoAccept> = {}): HostedAutoAccept => ({
  switch: false,
  on: false,
  kinds: 'edits',
  scope: 'switched',
  count: 0,
  ...over,
});

describe('the chat view’s entries', () => {
  test('the other view of the pane, under the ways to open it, with T', () => {
    const chat = sessionMenu(hosted(), ctx({ view: 'chat' }));
    expect(entry(chat, 'showTerminal')).toMatchObject({
      label: 'Show the terminal',
      name: 'Chat or terminal',
      group: 'open',
    });
    expect(entry(chat, 'showChat')).toBeUndefined();
    const terminal = sessionMenu(hosted(), ctx({ view: 'terminal' }));
    expect(entry(terminal, 'showChat')?.label).toBe('Show the chat');
    expect(keyHint(entry(terminal, 'showChat') ?? { shortcut: undefined })).toBe('T');
  });

  test('Interrupt only while Claude works, with Esc; without the daemon it says why', () => {
    const busy = sessionMenu(hosted({ status: 'busy' }), ctx({ open: true }));
    expect(entry(busy, 'interrupt')).toMatchObject({ label: 'Interrupt', group: 'state' });
    expect(entry(busy, 'interrupt')?.disabled).toBeNull();
    expect(keyHint(entry(busy, 'interrupt') ?? { shortcut: undefined })).toBe('Esc');
    for (const s of [
      hosted(),
      hosted({ status: 'waiting', waitingFor: 'permission prompt' }),
      hosted({ state: 'sleeping', status: null }),
    ]) {
      expect(entry(sessionMenu(s, ctx()), 'interrupt')).toBeUndefined();
    }
    const off = sessionMenu(hosted({ status: 'busy' }), ctx({ daemon: false }));
    expect(entry(off, 'interrupt')?.disabled).toBe('The session daemon is not running');
  });

  test('Accept prompts by itself: right after Keep awake, a switch, or the way to its setting', () => {
    const at = (a: HostedAutoAccept) =>
      entry(sessionMenu(hosted({ autoAccept: a }), ctx()), 'autoAccept');
    const menu = ids(sessionMenu(hosted({ autoAccept: auto() }), ctx()));
    expect(menu[menu.indexOf('keepAwake') + 1]).toBe('autoAccept');
    expect(at(auto())).toMatchObject({
      label: 'Accept prompts by itself',
      group: 'state',
      checked: false,
      disabled: null,
    });
    expect(at(auto({ switch: true, on: true }))?.checked).toBe(true);
    // While the setting accepts nothing: no switch to store, the way to the setting, saying so.
    const off = at(auto({ kinds: 'nothing' }));
    expect(off).toMatchObject({
      label: 'Accept prompts by itself',
      note: 'Nothing is accepted yet: opens Settings, Permission prompts',
    });
    expect(off?.checked).toBeUndefined();
    expect(off?.disabled ?? null).toBeNull();
    expect(at(auto({ scope: 'hosted' }))).toMatchObject({
      checked: true,
      disabled: 'On for every session, in Settings',
    });
    // Absent from a server that does not send it, and on an archived session.
    expect(entry(sessionMenu(hosted(), ctx()), 'autoAccept')).toBeUndefined();
    const archived = hosted({ state: 'sleeping', status: null, archivedAt: 5, autoAccept: auto() });
    expect(entry(sessionMenu(archived, ctx()), 'autoAccept')).toBeUndefined();
  });

  test('the bar’s menu has them too', () => {
    const bar = barMenu(hosted({ status: 'busy', autoAccept: auto() }), {
      ...ctx({ open: true, view: 'terminal' }),
      selection: false,
      asShown: false,
    });
    for (const id of ['showChat', 'interrupt', 'autoAccept']) expect(ids(bar)).toContain(id);
  });
});

describe('Compact', () => {
  test('offered while it runs, disabled with the reason while it works, waits or sleeps', () => {
    expect(entry(sessionMenu(hosted(), ctx()), 'compact')?.disabled).toBeNull();
    expect(entry(sessionMenu(hosted({ status: 'busy' }), ctx()), 'compact')?.disabled).toBe(
      'It is working: compact it once it is idle',
    );
    expect(entry(sessionMenu(hosted({ status: 'waiting' }), ctx()), 'compact')?.disabled).toBe(
      'It waits on you: answer it first',
    );
    expect(
      entry(sessionMenu(hosted({ state: 'sleeping', status: null }), ctx()), 'compact')?.disabled,
    ).toBe('It does not run: wake it first');
  });

  test('not offered where it makes no sense: archived, or never run here', () => {
    const archived = hosted({ state: 'sleeping', status: null, archivedAt: 5 });
    expect(ids(sessionMenu(archived, ctx()))).not.toContain('compact');
    const never = hosted({ state: 'sleeping', status: null, startedAt: null });
    expect(ids(sessionMenu(never, ctx()))).not.toContain('compact');
  });
});

describe('several rows chosen', () => {
  test('says how many each reaches; Done for the live ones, Bring back for the archived', () => {
    const menu = choiceMenu(
      [
        hosted({ id: 'a' }),
        hosted({ id: 'b', state: 'sleeping', status: null }),
        hosted({ id: 'c', state: 'sleeping', status: null, archivedAt: 3 }),
      ],
      { daemon: true },
    );
    expect(menu.map((e) => e.label)).toEqual([
      'Wake 1',
      'Stop 1',
      'Keep 2 awake',
      'Done with 2',
      'Bring back 1',
      'Leave out of the choice',
      'Clear the choice',
    ]);
  });
});

describe('key hints', () => {
  test('come from the key map, as a keyboard prints them', () => {
    const menu = sessionMenu(hosted(), ctx());
    const hint = (id: string, mac = true) => {
      const e = entry(menu, id);
      return e ? keyHint(e, mac) : null;
    };
    expect(hint('done')).toBe('E');
    expect(hint('choose')).toBe('X');
    expect(hint('full')).toBe('F');
    expect(hint('activity')).toBe('A');
    expect(hint('copyReply')).toBe('Y');
    expect(hint('copyPieces')).toBe('C');
    expect(hint('open')).toBe('↵');
    expect(hint('remove')).toBeNull();
    expect(keyHint({ shortcut: 'palette' }, true)).toBe('⌘K');
    expect(keyHint({ shortcut: 'palette' }, false)).toBe('Ctrl+K');
    expect(keyHint({ shortcut: 'goBoard' })).toBe('G B');
  });

  test('groups keep their order, destructive last', () => {
    expect(MENU_GROUPS.at(-1)).toBe('danger');
  });
});
