import { describe, expect, test } from 'bun:test';
import type { SkillSummary, TodoItem } from '@shared/types';
import type { BoardEntry } from './board';
import { cardMenu } from './board-menu';
import { REFUSAL, SKILLS } from './glossary-skills';
import type { ActName } from './inbox-acts';
import { inboxMenu } from './inbox-menu';
import { focusAfter, grouped, keyHint, type MenuEntry } from './row-menu';
import { skillMenu } from './skill-menu';
import { todoMenu, whereLink, whereWords } from './todo-menu';

const ids = (entries: readonly MenuEntry[]) => entries.map((e) => e.id);
const find = (entries: readonly MenuEntry[], id: string) => entries.find((e) => e.id === id);

/** A card as the board's menu reads it; only what the menu looks at is filled in. */
const card = (over: Record<string, unknown> = {}): BoardEntry =>
  ({
    kind: 'session',
    key: 's:c1',
    status: 'idle',
    archived: false,
    pinned: false,
    unread: false,
    session: { id: 'c1', cwd: '/Users/me/Work/shop', projectId: 'p1' },
    ...over,
  }) as unknown as BoardEntry;

describe('a board card’s menu', () => {
  test('a session Vitrine runs: open it here, in a tab or in Sessions; pin, archive, copy', () => {
    const menu = cardMenu(card(), { hostedId: 'h1' });
    expect(ids(menu)).toEqual([
      'open',
      'openTab',
      'openInSessions',
      'project',
      'pin',
      'archive',
      'copyId',
      'copyResume',
      'copyPath',
    ]);
    expect(keyHint(find(menu, 'pin') ?? { keys: [] })).toBe('P');
    expect(keyHint(find(menu, 'archive') ?? { keys: [] })).toBe('H');
    expect(keyHint(find(menu, 'open') ?? { keys: [] })).toBe('↵');
  });

  test('waiting and unread: Answer and Mark as read; not run here: no Open in Sessions', () => {
    const menu = cardMenu(card({ status: 'waiting', unread: true }), { hostedId: null });
    expect(ids(menu)).toContain('answer');
    expect(ids(menu)).toContain('markRead');
    expect(ids(menu)).not.toContain('openInSessions');
  });

  test('archived and pinned: Bring back and Unpin, under the names their keys have', () => {
    const menu = cardMenu(card({ archived: true, pinned: true }), { hostedId: null });
    expect(find(menu, 'archive')?.label).toBe('Bring back');
    expect(find(menu, 'archive')?.name).toBe('Archive');
    expect(find(menu, 'pin')?.label).toBe('Unpin');
  });

  test('a ticket: its key to copy, no session’s id or folder', () => {
    const menu = cardMenu(card({ kind: 'ticket', ticket: 'PRJ-1', sessions: [] }), {
      hostedId: null,
    });
    expect(ids(menu)).toEqual(['open', 'openTab', 'pin', 'archive', 'copyKey']);
  });
});

describe('an Inbox row’s menu', () => {
  const about = { type: 'session' as const, id: 'c1', label: 'Notes', path: '/s/c1' };

  test('unread, about something still there: read here, open it, mark read, dismiss, mute last', () => {
    const menu = inboxMenu(
      { kind: 'note', readAt: null, about },
      { open: false, path: '/s/c1', kind: 'Note' },
    );
    expect(ids(menu)).toEqual(['open', 'go', 'read', 'dismiss', 'copy', 'mute']);
    // The line names the session already; anything else is named here.
    expect(find(menu, 'go')?.label).toBe('Open the session');
    const routine = {
      type: 'routine' as const,
      id: 'r1',
      label: 'Daily review',
      path: '/routines',
    };
    expect(
      find(
        inboxMenu(
          { kind: 'note', readAt: null, about: routine },
          { open: false, path: '/routines', kind: 'Note' },
        ),
        'go',
      )?.label,
    ).toBe('Open Daily review');
    expect(find(menu, 'read')?.label).toBe('Mark read');
    expect(
      grouped(menu)
        .at(-1)
        ?.map((e) => e.id),
    ).toEqual(['mute']);
  });

  test('what can be done about it comes first, by its page’s words; the key is the main one’s, never Accept', () => {
    const offered = (...acts: ActName[]) =>
      inboxMenu(
        { kind: 'note', readAt: null, about, acts: acts.map((act) => ({ act, id: 'r1' })) },
        { open: false, path: '/s/c1', kind: 'Note' },
      ).filter((e) => e.group === 'answer');
    const said = (...acts: ActName[]) => offered(...acts).map((e) => [e.label, e.shortcut]);
    expect(said('run')).toEqual([['Run now', 'inbox.act']]);
    expect(said('resume')).toEqual([['Resume', 'inbox.act']]);
    expect(said('wake')).toEqual([['Wake now with its note', 'inbox.act']]);
    expect(said('carryOn')).toEqual([['Carry on', 'inbox.act']]);
    expect(said('accept', 'decline')).toEqual([
      ['Accept…', undefined],
      ['Decline', undefined],
    ]);
    // Settled, or a kind that never has any.
    expect(offered()).toEqual([]);
  });

  test('a dismissed one is brought back, by the key that dismisses; nothing else is done to it', () => {
    const menu = inboxMenu(
      { kind: 'note', readAt: 5, dismissedAt: 5, about, acts: [{ act: 'run', id: 'r1' }] },
      { open: false, path: '/s/c1', kind: 'Note', quiet: false },
    );
    expect(ids(menu)).toEqual(['open', 'go', 'restore', 'copy', 'quiet', 'mute']);
    expect(find(menu, 'restore')).toMatchObject({ label: 'Bring back', shortcut: 'inbox.dismiss' });
  });

  test('its session is muted, or counted again; not offered on one about no session', () => {
    const entry = (sessionMuted?: boolean) =>
      find(
        inboxMenu(
          { kind: 'note', readAt: null, about },
          { open: false, path: null, kind: 'Note', sessionMuted },
        ),
        'muteSession',
      )?.label;
    expect(entry(false)).toBe('Mute this session');
    expect(entry(true)).toBe('Count this session again');
    expect(entry()).toBeUndefined();
  });

  test('a kind is kept quiet, or counted again; not offered where the server knows none', () => {
    const quiet = (on?: boolean) =>
      find(
        inboxMenu(
          { kind: 'note', readAt: null, about },
          { open: false, path: null, kind: 'Note', quiet: on },
        ),
        'quiet',
      )?.label;
    expect(quiet(false)).toBe('Keep “Note” quiet');
    expect(quiet(true)).toBe('Count “Note” again');
    expect(quiet()).toBeUndefined();
  });

  test('remote access’s own notices cannot be muted or made quiet', () => {
    const n = { kind: 'remote-access', readAt: null, about };
    const menu = inboxMenu(n, {
      open: false,
      path: '/s/c1',
      kind: 'Remote access',
      quiet: false,
    });
    expect(ids(menu)).toEqual(['open', 'go', 'read', 'dismiss', 'copy']);
  });

  test('on a paired device remote access’s own notices cannot be dismissed; others can', () => {
    const offered = (kind: string, away: boolean) =>
      ids(
        inboxMenu({ kind, readAt: null, about }, { open: false, path: null, kind: 'Kind', away }),
      ).includes('dismiss');
    expect(offered('remote-access', true)).toBe(false);
    expect(offered('remote-access', false)).toBe(true);
    expect(offered('note', true)).toBe(true);
  });

  test('read and open, about something gone: Mark unread, Close it, no way there', () => {
    const menu = inboxMenu(
      { kind: 'note', readAt: 5, about },
      { open: true, path: null, kind: 'Note' },
    );
    expect(ids(menu)).not.toContain('go');
    expect(find(menu, 'read')?.label).toBe('Mark unread');
    expect(find(menu, 'open')?.label).toBe('Close it');
  });
});

const todo = (record: Record<string, unknown>, hostedId: string | null = null): TodoItem =>
  ({
    record: { id: 'a1', kind: 'action', state: 'open', text: 'Post it', draft: null, ...record },
    session: { id: 'c1', hostedId },
  }) as unknown as TodoItem;

describe('a To do row’s menu', () => {
  test('an open action: its session, Mark done and Drop, Later, Select, History, copy', () => {
    const menu = todoMenu(todo({ draft: 'Hello' }, 'h1'), {
      view: 'open',
      selected: false,
      history: false,
      busy: false,
    });
    expect(ids(menu)).toEqual([
      'session',
      'terminal',
      'close',
      'drop',
      'later',
      'select',
      'history',
      'copyText',
      'copyDraft',
    ]);
    expect(find(menu, 'close')?.label).toBe('Mark done');
  });

  test('a question is Mark answered; while saving, closing says why it waits', () => {
    const menu = todoMenu(todo({ kind: 'question' }), {
      view: 'open',
      selected: true,
      history: true,
      busy: true,
    });
    expect(find(menu, 'close')?.label).toBe('Mark answered');
    expect(find(menu, 'close')?.disabled).toBeTruthy();
    expect(find(menu, 'select')?.label).toBe('Deselect');
    expect(find(menu, 'history')?.checked).toBe(true);
  });

  test('closed: Reopen only', () => {
    const menu = todoMenu(todo({ state: 'done' }), {
      view: 'closed',
      selected: false,
      history: false,
      busy: false,
    });
    expect(ids(menu)).toEqual(['session', 'reopen', 'history', 'copyText']);
  });

  test('a web address to do it at: Open the link, after the ways to its session', () => {
    const menu = todoMenu(todo({ where: ' https://example.com/pull/7 ' }, 'h1'), {
      view: 'open',
      selected: false,
      history: false,
      busy: false,
    });
    expect(ids(menu).slice(0, 3)).toEqual(['session', 'terminal', 'link']);
  });

  test('on its session’s page: no way to that page, no Select; no History where none shows', () => {
    const menu = todoMenu(todo({}), {
      view: 'open',
      selected: false,
      history: null,
      busy: false,
      place: 'session',
    });
    expect(ids(menu)).toEqual(['close', 'drop', 'later', 'copyText']);
  });
});

describe('Open the link, by who reads it', () => {
  const phone = { remote: true, origin: 'https://mac.example.ts.net', port: 4747 };
  const mac = { remote: false, origin: 'http://localhost:4747', port: 4747 };
  const offers = (where: string, viewer: typeof phone) =>
    ids(
      todoMenu(todo({ where }, 'h1'), {
        view: 'open',
        selected: false,
        history: false,
        busy: false,
        viewer,
      }),
    ).includes('link');
  test('a dev server’s address on the Mac is not offered on a paired device', () => {
    expect(offers('http://localhost:3000/cart', phone)).toBe(false);
    expect(offers('http://localhost:3000/cart', mac)).toBe(true);
    expect(offers('http://localhost:4747/s/abc', phone)).toBe(true);
    expect(offers('https://example.com/pull/7', phone)).toBe(true);
  });
});

describe('an action item’s where as a link', () => {
  test('a web address alone, trimmed; words or several things are not one', () => {
    expect(whereLink(' https://example.com/pull/7 ')).toBe('https://example.com/pull/7');
    expect(whereLink('http://localhost:4000/x')).toBe('http://localhost:4000/x');
    expect(whereLink('the team channel')).toBeNull();
    expect(whereLink('https://example.com see there')).toBeNull();
    expect(whereLink(null)).toBeNull();
    expect(whereLink(undefined)).toBeNull();
  });

  test('a link reads as what it opens', () => {
    expect(whereWords('https://github.com/example/shop/pull/7')).toBe('example/shop #7');
    expect(whereWords('https://github.com/example/shop/pull/7/files#diff-1')).toBe(
      'example/shop #7',
    );
    expect(whereWords('https://github.com/example/shop/issues/12')).toBe('example/shop #12');
    expect(whereWords('https://gitlab.example.com/team/web/api/-/merge_requests/9')).toBe(
      'team/web/api !9',
    );
    expect(whereWords('https://example.atlassian.net/browse/PRJ-123')).toBe('PRJ-123');
    expect(whereWords('http://localhost:4000/checkout/')).toBe('localhost:4000/checkout');
    expect(whereWords('https://example.com/shop/pull/12')).toBe('example.com/shop/pull/12');
  });
});

const skill = (over: Partial<SkillSummary> = {}): SkillSummary =>
  ({
    id: 's1',
    name: 'review',
    invocation: '/review',
    path: '/x',
    switchable: 'skill',
    ...over,
  }) as unknown as SkillSummary;

describe('a skill row’s menu', () => {
  test('its switch, by what it turns; the name and path to copy', () => {
    expect(skillMenu(skill(), { plugin: null, switchable: true }).map((e) => e.label)).toEqual([
      'Open',
      'Open in a new tab',
      'Turn review off',
      'Copy the name',
      'Copy the path',
    ]);
    expect(
      find(skillMenu(skill({ off: true }), { plugin: 'kit', switchable: true }), 'switch')?.label,
    ).toBe('Turn the plugin kit on');
    expect(ids(skillMenu(skill(), { plugin: null, switchable: false }))).not.toContain('switch');
  });

  test('Copy to, Move to and Delete, as its page allows them, with the page’s reason when not', () => {
    const allowed = { copy: null, move: null, delete: null };
    const menu = skillMenu(skill(), { plugin: null, switchable: true, actions: allowed });
    expect(ids(menu)).toEqual([
      'open',
      'openTab',
      'switch',
      'copyTo',
      'moveTo',
      'copyName',
      'copyPath',
      'delete',
    ]);
    expect(grouped(menu).map((g) => g.map((e) => e.label))).toEqual([
      ['Open', 'Open in a new tab'],
      ['Turn review off'],
      ['Copy to…', 'Move to…'],
      ['Copy the name', 'Copy the path'],
      ['Delete…'],
    ]);
    expect(menu.filter((e) => e.disabled)).toEqual([]);
    // A plugin's skill is copied out, never moved or deleted; one Vitrine installs, none of them.
    const plugin = skillMenu(skill(), {
      plugin: 'kit',
      switchable: true,
      actions: { copy: null, move: 'plugin', delete: 'plugin' },
    });
    expect(find(plugin, 'copyTo')?.disabled).toBeFalsy();
    expect(find(plugin, 'moveTo')?.disabled).toBe(REFUSAL.plugin);
    expect(find(plugin, 'delete')?.disabled).toBe(REFUSAL.plugin);
    const vitrine = skillMenu(skill({ vitrine: true }), {
      plugin: null,
      switchable: true,
      actions: { copy: 'vitrine', move: 'vitrine', delete: 'vitrine' },
    });
    expect(['copyTo', 'moveTo', 'delete'].map((id) => find(vitrine, id)?.disabled)).toEqual([
      REFUSAL.vitrine,
      REFUSAL.vitrine,
      REFUSAL.vitrine,
    ]);
    // On a paired device nothing of it is changed: each says why, copying and opening stay.
    const away = skillMenu(skill(), {
      plugin: null,
      switchable: true,
      actions: allowed,
      away: true,
    });
    expect(away.filter((e) => e.disabled).map((e) => [e.id, e.disabled])).toEqual(
      ['switch', 'copyTo', 'moveTo', 'delete'].map((id) => [id, 'Only on the Mac.']),
    );
    // Until the page's answer is read, they show and wait; one that failed says why.
    const reading = skillMenu(skill(), { plugin: null, switchable: true, actions: null });
    expect(find(reading, 'moveTo')?.disabled).toBe(SKILLS.checkingActions);
    const failed = skillMenu(skill(), {
      plugin: null,
      switchable: true,
      actions: null,
      actionsError: 'no such skill',
    });
    expect(find(failed, 'delete')?.disabled).toBe('no such skill');
  });
});

describe('where the focus goes when rows leave a list', () => {
  const ids = ['a', 'b', 'c', 'd'];
  test('the next row; the one before when it was the last; none when none is left', () => {
    expect(focusAfter(ids, ['b'])).toBe('c');
    expect(focusAfter(ids, ['d'])).toBe('c');
    expect(focusAfter(['a'], ['a'])).toBeNull();
  });

  test('several at once: the first row after them that stays, else the last before them', () => {
    expect(focusAfter(ids, ['b', 'c'])).toBe('d');
    expect(focusAfter(ids, ['a', 'c'])).toBe('d');
    expect(focusAfter(ids, ['c', 'd'])).toBe('b');
    expect(focusAfter(ids, ['x'])).toBeNull();
  });
});
