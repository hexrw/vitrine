import { describe, expect, test } from 'bun:test';
import { cleanBoardSearch, parseBoardSearch, toFilters } from './search';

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
        layout: 'list',
        group: 'tickets',
      }),
    ).toEqual({
      q: 'footer',
      project: 'recipebox',
      evidence: true,
      hidden: true,
      layout: 'list',
      group: 'tickets',
    });
  });

  test('accepts numbers where text is expected, since the URL parser turns "123" into 123', () => {
    expect(parseBoardSearch({ q: 1090, project: 42 })).toEqual({ q: '1090', project: '42' });
  });

  test('drops defaults and anything it does not know', () => {
    expect(
      parseBoardSearch({
        q: '',
        project: '',
        evidence: false,
        hidden: 'yes',
        layout: 'board',
        group: 'sessions',
        other: 1,
      }),
    ).toEqual({});
  });
});

describe('cleanBoardSearch', () => {
  test('removes values that are back at their default', () => {
    expect(
      cleanBoardSearch({ q: '', project: 'x', evidence: false, layout: 'list', group: undefined }),
    ).toEqual({ project: 'x', layout: 'list' });
  });
});

describe('toFilters', () => {
  test('turns the search into board filters', () => {
    expect(toFilters({ q: 'a', project: 'p', evidence: true })).toEqual({
      query: 'a',
      project: 'p',
      evidenceOnly: true,
      showHidden: false,
    });
  });
});
