import { describe, expect, test } from 'bun:test';
import { guideLink, parseGuideSearch, partOf } from './guide';

describe('a link in a guide page', () => {
  const from = 'sessions/branch-a-session';

  test('another page, by its path from this one’s folder, with its part', () => {
    expect(guideLink(from, 'start-a-session.md')).toEqual({ page: 'sessions/start-a-session' });
    expect(guideLink(from, './start-a-session.md')).toEqual({ page: 'sessions/start-a-session' });
    expect(guideLink(from, '../todo/the-inbox.md#dismiss')).toEqual({
      page: 'todo/the-inbox',
      part: 'dismiss',
    });
    expect(guideLink('start', 'sessions/start-a-session.md')).toEqual({
      page: 'sessions/start-a-session',
    });
  });

  test('a part of this page', () => {
    expect(guideLink(from, '#what-it-costs')).toEqual({ page: from, part: 'what-it-costs' });
  });

  test('nothing else: a web address, a file that is no page, a path out of the guide', () => {
    for (const href of [
      'https://example.com/a.md',
      'mailto:me@example.com',
      '/etc/notes.md',
      '../picture.png',
      '../../README.md',
      '#',
      '',
    ]) {
      expect(guideLink(from, href)).toBeNull();
    }
  });
});

test('a heading as a link names it', () => {
  expect(partOf('Threads: a session and its branches')).toBe('threads-a-session-and-its-branches');
  expect(partOf(' If it does not work ')).toBe('if-it-does-not-work');
  expect(partOf('Claude’s login & keys')).toBe('claudes-login--keys');
});

test('the address: a page by its id, its part, the words; junk is dropped', () => {
  expect(parseGuideSearch({ page: 'remote/pair-a-device', part: 'steps', q: 'pair' })).toEqual({
    page: 'remote/pair-a-device',
    part: 'steps',
    q: 'pair',
  });
  expect(parseGuideSearch({ q: 2 })).toEqual({ q: '2' });
  expect(parseGuideSearch({ page: '../secret', part: 'x', q: '  ' })).toEqual({});
});
