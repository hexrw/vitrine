import { describe, expect, test } from 'bun:test';
import type { HostedSession } from '@shared/types';
import { grouped, keyHint, MENU_GROUPS, type MenuEntry } from './row-menu';
import { choiceMenu, type SessionMenuContext, sessionMenu } from './session-menu';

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

  test('working: the same as idle; the open one types in its terminal instead of opening', () => {
    expect(ids(sessionMenu(hosted({ status: 'busy' }), ctx()))).toEqual(
      ids(sessionMenu(hosted(), ctx())),
    );
    const open = sessionMenu(hosted({ status: 'busy' }), ctx({ open: true }));
    expect(ids(open).slice(0, 2)).toEqual(['focus', 'openTab']);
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
