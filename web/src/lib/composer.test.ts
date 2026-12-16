import { describe, expect, test } from 'bun:test';
import type { SkillSource, SkillSummary } from '@shared/types';
import {
  commandInsert,
  fileInsert,
  fileQuery,
  filterCommands,
  insertToken,
  sessionCommands,
  tokenAt,
} from './composer';
import type { SlashCommand } from './slash-commands';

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
