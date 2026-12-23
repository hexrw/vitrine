import { describe, expect, test } from 'bun:test';
import type { SkillSource, SkillSummary } from '@shared/types';
import {
  commandInsert,
  defaultActive,
  fileInsert,
  fileQuery,
  filterCommands,
  insertToken,
  menuCommands,
  menuFor,
  menuPick,
  sdkCommands,
  sessionCommands,
  tokenAt,
} from './composer';
import { SDK_COMMANDS, type SlashCommand } from './slash-commands';

describe('what is being typed at the caret', () => {
  test('a slash command only at the very start, a file after @ anywhere a word starts', () => {
    expect(tokenAt('/com', 4)).toEqual({ kind: 'command', start: 0, end: 4, query: 'com' });
    expect(tokenAt('/', 1)).toEqual({ kind: 'command', start: 0, end: 1, query: '' });
    // Its arguments are typed: no menu.
    expect(tokenAt('/compact keep', 13)).toBeNull();
    expect(tokenAt('see /com', 8)).toBeNull();
    expect(tokenAt('look at @src/ca', 15)).toEqual({
      kind: 'file',
      start: 8,
      end: 15,
      query: 'src/ca',
    });
    expect(tokenAt('@', 1)).toEqual({ kind: 'file', start: 0, end: 1, query: '' });
    // The word goes on after the caret: it is replaced whole.
    expect(tokenAt('@src/cart.ts and', 5)).toEqual({
      kind: 'file',
      start: 0,
      end: 12,
      query: 'src/',
    });
    // An address, or an @ inside a word, is no file.
    expect(tokenAt('mail me@example.com', 19)).toBeNull();
    expect(tokenAt('done @ last', 11)).toBeNull();
  });
});

describe('a file after @', () => {
  test('listed from the session’s folder, or the path typed from / or ~/', () => {
    expect(fileQuery('/Users/me/shop', 'src/ca')).toEqual({
      path: '/Users/me/shop/src/ca',
      dir: 'src/',
    });
    expect(fileQuery('/Users/me/shop', '')).toEqual({ path: '/Users/me/shop/', dir: '' });
    expect(fileQuery('/Users/me/shop/', 'README')).toEqual({
      path: '/Users/me/shop/README',
      dir: '',
    });
    expect(fileQuery('/Users/me/shop', '~/notes/t')).toEqual({
      path: '~/notes/t',
      dir: '~/notes/',
    });
    expect(fileQuery('/Users/me/shop', '/etc/ho')).toEqual({ path: '/etc/ho', dir: '/etc/' });
    expect(fileQuery(null, 'src')).toBeNull();
  });

  test('chosen: a file ends with a space, a folder goes on; a space in a name is quoted', () => {
    const typed = 'look at @src/ca please';
    const token = tokenAt(typed, 15);
    if (!token) throw new Error('no token');
    expect(insertToken(typed, token, fileInsert('src/', { name: 'cart.ts', file: true }))).toEqual({
      text: 'look at @src/cart.ts please',
      caret: 21,
    });
    expect(
      insertToken('@sr', tokenAt('@sr', 3) ?? token, fileInsert('', { name: 'src', file: false })),
    ).toEqual({
      text: '@src/',
      caret: 5,
    });
    expect(fileInsert('docs/', { name: 'my notes.md', file: true })).toEqual({
      text: '@"docs/my notes.md"',
      space: true,
    });
  });
});

const cmd = (name: string, description = ''): SlashCommand => ({ name, description });

describe('the / menu', () => {
  test('filtered as typed: names that start with it, then names and descriptions that hold it', () => {
    const list = [
      cmd('compact', 'Free up context'),
      cmd('context', 'Show context usage'),
      cmd('clear'),
      cmd('review-pr', 'compare a branch'),
    ];
    expect(filterCommands(list, '').map((c) => c.name)).toEqual([
      'compact',
      'context',
      'clear',
      'review-pr',
    ]);
    expect(filterCommands(list, 'co').map((c) => c.name)).toEqual(['compact', 'context']);
    expect(filterCommands(list, 'COMPA').map((c) => c.name)).toEqual(['compact', 'review-pr']);
    expect(filterCommands(list, 'usage').map((c) => c.name)).toEqual(['context']);
    expect(filterCommands(list, 'zzz')).toEqual([]);
  });

  test('chosen: the command and a space, its arguments to follow', () => {
    const token = tokenAt('/com', 4);
    if (!token) throw new Error('no token');
    expect(insertToken('/com', token, commandInsert(cmd('compact')))).toEqual({
      text: '/compact ',
      caret: 9,
    });
  });

  test('the session’s skills: those that load in its folder, on and in the menu; one named as a built-in gives way', () => {
    const source = (key: string, kind: SkillSource['kind'], path: string): SkillSource =>
      ({ key, kind, name: null, path }) as SkillSource;
    const skill = (over: Partial<SkillSummary>): SkillSummary =>
      ({
        id: over.name,
        invocation: over.name,
        description: null,
        fallback: null,
        user: true,
        off: false,
        problems: [],
        ...over,
      }) as SkillSummary;
    const sources = [
      source('personal', 'personal', '/Users/me/.claude/skills'),
      source('project:p1', 'project', '/Users/me/shop'),
      source('project:p2', 'project', '/Users/me/other'),
      source('plugin:x@m', 'plugin', '/Users/me/.claude/plugins/x'),
    ];
    const skills = [
      skill({ name: 'notes', source: 'personal', description: 'Take notes' }),
      skill({ name: 'ship', source: 'project:p1', fallback: 'Ship the shop' }),
      skill({ name: 'elsewhere', source: 'project:p2' }),
      skill({ name: 'hidden', source: 'personal', user: false }),
      skill({ name: 'gone', source: 'personal', off: true }),
      skill({ name: 'lint', invocation: 'x:lint', source: 'plugin:x@m' }),
      skill({ name: 'compact', source: 'personal', description: 'My own compact' }),
    ];
    const listed = sessionCommands(skills, sources, '/Users/me/shop/web', [
      cmd('compact', 'Built in'),
      cmd('clear'),
    ]);
    expect(listed.map((c) => [c.name, c.description])).toEqual([
      ['compact', 'Built in'],
      ['clear', ''],
      ['notes', 'Take notes'],
      ['ship', 'Ship the shop'],
      ['x:lint', ''],
    ]);
  });
});

describe('what Enter and Tab take from the menu', () => {
  const ALL = ['compact', 'clear', 'context', 'help', 'hooks', 'review', 'security-review'];
  const at = (text: string) => {
    const token = tokenAt(text, text.length);
    if (!token) throw new Error('no token');
    return menuFor(token);
  };

  test('never an entry worked out for older text: the key waits for the menu of the text as it is', () => {
    // /help typed fast: the menu drawn is still the one for "/" (its first entry /compact).
    expect(
      menuPick({
        key: 'Enter',
        now: at('/help'),
        menu: { for: at('/'), names: ALL },
        active: 0,
        typed: 'help',
        moved: false,
      }),
    ).toBe('wait');
    expect(
      menuPick({
        key: 'Tab',
        now: at('look at @src/ca'),
        menu: { for: at('look at @src/'), names: ['cart.ts', 'catalog.ts', 'app.ts'] },
        active: 2,
        typed: null,
        moved: true,
      }),
    ).toBe('wait');
    // Still being read for this word.
    expect(
      menuPick({
        key: 'Enter',
        now: at('@REA'),
        menu: { for: at('@REA'), names: null },
        active: 0,
        typed: null,
        moved: false,
      }),
    ).toBe('wait');
  });

  test('a whole name typed wins Enter over a highlight not moved by hand; the arrows moved since the last key win; Tab takes the highlighted one', () => {
    const menu = { for: at('/review'), names: ['review', 'security-review'] };
    const enter = (active: number, moved: boolean) =>
      menuPick({ key: 'Enter', now: at('/review'), menu, active, typed: 'review', moved });
    // Highlighted otherwise, never by the person: the typed command.
    expect(enter(1, false)).toEqual({ take: 0 });
    // Moved there with the arrows since the last key typed: the entry moved to.
    expect(enter(1, true)).toEqual({ take: 1 });
    expect(
      menuPick({ key: 'Tab', now: at('/review'), menu, active: 1, typed: 'review', moved: false }),
    ).toEqual({ take: 1 });
    // Case aside.
    expect(
      menuPick({
        key: 'Enter',
        now: at('/Review'),
        menu: { ...menu, for: at('/Review') },
        active: 1,
        typed: 'Review',
        moved: false,
      }),
    ).toEqual({ take: 0 });
    // Not whole: the highlighted one.
    const co = { for: at('/co'), names: ['compact', 'context'] };
    expect(
      menuPick({ key: 'Enter', now: at('/co'), menu: co, active: 1, typed: 'co', moved: false }),
    ).toEqual({ take: 1 });
    // The @ menu alike: a file's whole name after the path's last /.
    const files = { for: at('@src/cart'), names: ['cart.ts', 'cart'] };
    expect(
      menuPick({
        key: 'Enter',
        now: at('@src/cart'),
        menu: files,
        active: 0,
        typed: 'cart',
        moved: false,
      }),
    ).toEqual({ take: 1 });
    expect(
      menuPick({
        key: 'Enter',
        now: at('@src/cart'),
        menu: files,
        active: 0,
        typed: 'cart',
        moved: true,
      }),
    ).toEqual({ take: 0 });
  });

  test('nothing offered: Enter sends what is typed (null)', () => {
    expect(
      menuPick({
        key: 'Enter',
        now: at('/mine'),
        menu: { for: at('/mine'), names: [] },
        active: 0,
        typed: 'mine',
        moved: false,
      }),
    ).toBeNull();
  });

  test('highlighted first: the command named exactly as typed, else the first entry', () => {
    expect(defaultActive(['hooks', 'help'], 'help')).toBe(1);
    expect(defaultActive(['hooks', 'help'], 'HELP')).toBe(1);
    expect(defaultActive(['hooks', 'help'], 'h')).toBe(0);
    expect(defaultActive(['hooks', 'help'], null)).toBe(0);
  });
});

describe('everything the / menu reaches', () => {
  const builtIn = Array.from({ length: 56 }, (_, i) => cmd(`built-${i}`, `Built-in ${i}`));
  const skills = Array.from({ length: 244 }, (_, i) => cmd(`skill-${i}`, `A skill ${i}`));
  const isBuiltIn = new Set(builtIn.map((c) => c.name));

  test('/ alone: every skill of the session first, then every command of Claude Code, none cut', () => {
    const listed = menuCommands([...builtIn, ...skills], '', isBuiltIn);
    expect(listed).toHaveLength(300);
    expect(listed.slice(0, 244).every((c) => !isBuiltIn.has(c.name))).toBe(true);
    expect(listed.slice(244).map((c) => c.name)).toEqual(builtIn.map((c) => c.name));
  });

  test('filtered: the same two groups, each ranked as typed (names that start with it first)', () => {
    const list = [
      cmd('compact'),
      cmd('context'),
      cmd('review-pr'),
      cmd('commit'),
      cmd('my-context'),
    ];
    const names = menuCommands(list, 'co', new Set(['compact', 'context', 'review-pr'])).map(
      (c) => c.name,
    );
    expect(names).toEqual(['commit', 'my-context', 'compact', 'context']);
  });
});

describe('the / menu of a session through the Agent SDK', () => {
  const known: SlashCommand[] = [
    { name: 'compact', description: 'Free up context', hint: '[focus]' },
    { name: 'usage', description: 'Show usage', screen: true },
    { name: 'theme', description: 'Change the theme', screen: true },
    { name: 'tidy', description: 'A skill of the folder' },
  ];

  test('what the session said, described where it is known; nothing it did not say', () => {
    expect(sdkCommands(['tidy', 'usage', 'compact', 'deploy', 'tidy'], known)).toEqual([
      { name: 'tidy', description: 'A skill of the folder' },
      // There is no terminal for a screen of its own to open in.
      { name: 'usage', description: 'Show usage' },
      { name: 'compact', description: 'Free up context', hint: '[focus]' },
      { name: 'deploy', description: '' },
    ]);
  });

  test('nothing said yet: the few every such session takes', () => {
    expect(sdkCommands([], known).map((c) => c.name)).toEqual([...SDK_COMMANDS]);
    expect(SDK_COMMANDS).toEqual(['compact', 'clear', 'context']);
  });

  test('chosen, it is put in with a space for what it takes', () => {
    const [command] = sdkCommands([], known);
    if (!command) throw new Error('expected a command');
    expect(
      insertToken(
        '/com',
        { kind: 'command', start: 0, end: 4, query: 'com' },
        commandInsert(command),
      ),
    ).toEqual({
      text: '/compact ',
      caret: 9,
    });
  });
});
