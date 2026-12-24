import { describe, expect, test } from 'bun:test';
import {
  boardFiltersOn,
  cleanBoardSearch,
  defaultViewWord,
  parseBoardSearch,
  parseDefaultView,
  toFilters,
} from './search';

describe('parseBoardSearch', () => {
  test('is empty for the default view', () => {
    expect(parseBoardSearch({})).toEqual({});
  });

  test('reads every control', () => {
    expect(
      parseBoardSearch({
        q: 'footer',
        project: 'recipebox',
        evidence: true,
        hidden: true,
        unread: 'true',
        layout: 'list',
        group: 'sessions',
      }),
    ).toEqual({
      q: 'footer',
      project: 'recipebox',
      evidence: true,
      hidden: true,
      unread: true,
      layout: 'list',
      group: 'sessions',
    });
  });

  test('accepts numbers where text is expected, since the URL parser turns "123" into 123', () => {
    expect(parseBoardSearch({ q: 1090, project: 42 })).toEqual({ q: '1090', project: '42' });
  });

  test('drops empty values and anything it does not know', () => {
    expect(
      parseBoardSearch({
        q: '',
        project: '',
        evidence: false,
        hidden: 'yes',
        layout: 'grid',
        group: 'people',
        other: 1,
      }),
    ).toEqual({});
  });

  test('reads the three layouts: the board, its columns and the list', () => {
    expect(parseBoardSearch({ layout: 'board' })).toEqual({ layout: 'board' });
    expect(parseBoardSearch({ layout: 'columns' })).toEqual({ layout: 'columns' });
    expect(parseBoardSearch({ layout: 'list' })).toEqual({ layout: 'list' });
  });

  test("keeps an explicit layout and grouping, since the default view is the owner's choice", () => {
    expect(parseBoardSearch({ layout: 'board', group: 'tickets' })).toEqual({
      layout: 'board',
      group: 'tickets',
    });
  });
});

describe('cleanBoardSearch', () => {
  test('removes values that are back at their default', () => {
    expect(
      cleanBoardSearch({ q: '', project: 'x', evidence: false, layout: 'list', group: undefined }),
    ).toEqual({ project: 'x', layout: 'list' });
    expect(cleanBoardSearch({ group: 'tickets', layout: 'board', unread: true })).toEqual({
      unread: true,
    });
  });

  test("measures the default against the owner's default view", () => {
    const listBySession = { layout: 'list', group: 'sessions' } as const;
    expect(cleanBoardSearch({ layout: 'list', group: 'sessions' }, listBySession)).toEqual({});
    expect(cleanBoardSearch({ layout: 'board', group: 'tickets' }, listBySession)).toEqual({
      layout: 'board',
      group: 'tickets',
    });
  });
});

describe('the default view', () => {
  test('reads the stored word, and anything unknown as the board by ticket', () => {
    expect(parseDefaultView('board')).toEqual({ layout: 'board', group: 'tickets' });
    expect(parseDefaultView('list-sessions')).toEqual({ layout: 'list', group: 'sessions' });
    expect(parseDefaultView('projects')).toEqual({ layout: 'board', group: 'tickets' });
    expect(parseDefaultView('columns')).toEqual({ layout: 'columns', group: 'tickets' });
    expect(parseDefaultView('columns-sessions')).toEqual({ layout: 'columns', group: 'sessions' });
  });

  test('writes the word back', () => {
    expect(defaultViewWord({ layout: 'board', group: 'tickets' })).toBe('board');
    expect(defaultViewWord({ layout: 'list', group: 'sessions' })).toBe('list-sessions');
    expect(defaultViewWord({ layout: 'columns', group: 'tickets' })).toBe('columns');
  });
});

describe('boardFiltersOn', () => {
  test('counts each filter once; the search, the layout and the grouping are none', () => {
    expect(boardFiltersOn({})).toBe(0);
    expect(boardFiltersOn({ q: 'footer', layout: 'list', group: 'tickets' })).toBe(0);
    expect(boardFiltersOn({ project: '' })).toBe(0);
    expect(boardFiltersOn({ project: 'shop', unread: true })).toBe(2);
    expect(boardFiltersOn({ evidence: true, check: true, hidden: true })).toBe(3);
  });
});

describe('toFilters', () => {
  test('turns the search into board filters', () => {
    expect(toFilters({ q: 'a', project: 'p', evidence: true })).toEqual({
      query: 'a',
      project: 'p',
      evidenceOnly: true,
      showHidden: false,
      archivedOnly: false,
      unreadOnly: false,
      checkOnly: false,
    });
    expect(toFilters(parseBoardSearch({ check: 'true' })).checkOnly).toBe(true);
    // ?hidden, the board's address from before archiving, is the Archived view.
    expect(toFilters(parseBoardSearch({ hidden: 'true' })).archivedOnly).toBe(true);
  });
});
