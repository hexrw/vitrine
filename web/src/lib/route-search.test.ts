import { describe, expect, test } from 'bun:test';
import { parseSearchWith } from '@tanstack/react-router';
import {
  parseImprovementsSearch,
  parseMapSearch,
  parseRoutinesSearch,
  parseSettingsSearch,
  parseTerminalsSearch,
  parseTodoSearch,
} from './route-search';

// The router's own reading of an address's search, as the app's router uses it (the default).
const read = parseSearchWith(JSON.parse);

describe('the Routines page search', () => {
  const session = 'e2e00000-0000-4000-8000-00000000ca47';

  test('New routine, by itself or from a session; the session means nothing without it', () => {
    expect(parseRoutinesSearch(read('?new=true'))).toEqual({ new: true });
    expect(parseRoutinesSearch(read(`?new=true&from=${session}`))).toEqual({
      new: true,
      from: session,
    });
    expect(parseRoutinesSearch(read(`?from=${session}`))).toEqual({});
    expect(parseRoutinesSearch(read('?new=true&from=../etc'))).toEqual({ new: true });
  });
});

describe('the Sessions page search', () => {
  test('?new with or without a value opens the new session dialog', () => {
    for (const search of ['?new', '?new=', '?new=1', '?new=true']) {
      expect(parseTerminalsSearch(read(search))).toEqual({ new: true });
    }
  });

  test('anything else opens nothing', () => {
    for (const search of ['', '?new=0', '?new=false', '?new=no', '?other', '?pane=shell']) {
      expect(parseTerminalsSearch(read(search))).toEqual({});
    }
  });

  test('?pane shows the terminal or the chat of the open session', () => {
    expect(parseTerminalsSearch(read('?pane=terminal'))).toEqual({ pane: 'terminal' });
    expect(parseTerminalsSearch(read('?pane=chat&new=1'))).toEqual({ new: true, pane: 'chat' });
  });

  test('with ?new, what the dialog opens with; what does not fit is dropped', () => {
    const folder = encodeURIComponent('/Users/me/Work/shop/.claude/worktrees/prj-1');
    expect(
      parseTerminalsSearch(
        read(`?new=1&project=p-1&folder=${folder}&ticket=PRJ-1&title=Fix%20it&resume=abc-123-def`),
      ),
    ).toEqual({
      new: true,
      project: 'p-1',
      folder: '/Users/me/Work/shop/.claude/worktrees/prj-1',
      ticket: 'PRJ-1',
      title: 'Fix it',
      resume: 'abc-123-def',
    });
    expect(
      parseTerminalsSearch(
        read('?new&project=a%20b&folder=relative&ticket=words%20here&title=%20'),
      ),
    ).toEqual({ new: true });
    // Without ?new, nothing.
    expect(parseTerminalsSearch(read('?project=p-1&ticket=PRJ-1'))).toEqual({});
  });

  test('?new&team= opens it on a team; what is no id is dropped', () => {
    expect(parseTerminalsSearch(read('?new&team=t-1&project=p-1'))).toEqual({
      new: true,
      team: 't-1',
      project: 'p-1',
    });
    expect(parseTerminalsSearch(read('?new&team=a%20b'))).toEqual({ new: true });
    expect(parseTerminalsSearch(read('?team=t-1'))).toEqual({});
  });

  test('?new&from=github opens it on a repository to clone; another source is dropped', () => {
    expect(parseTerminalsSearch(read('?new&from=github'))).toEqual({ new: true, from: 'github' });
    expect(parseTerminalsSearch(read('?new&from=gitlab'))).toEqual({ new: true });
    expect(parseTerminalsSearch(read('?from=github'))).toEqual({});
  });
});

describe('the To do page’s address', () => {
  test('keeps the closed view, a known kind and a grouping; drops the rest', () => {
    expect(parseTodoSearch({})).toEqual({});
    expect(parseTodoSearch({ view: 'closed', kind: 'comment', group: 'ticket' })).toEqual({
      view: 'closed',
      kind: 'comment',
      group: 'ticket',
    });
    expect(parseTodoSearch({ view: 'later' })).toEqual({ view: 'later' });
    // Newest first is a choice of its own on the open list, which starts grouped by session.
    expect(parseTodoSearch({ group: 'none' })).toEqual({ group: 'none' });
    expect(parseTodoSearch({ group: 'session' })).toEqual({ group: 'session' });
    expect(parseTodoSearch({ view: 'all', kind: 'phone', group: 'person', x: 1 })).toEqual({});
  });

  test('keeps the line whose detail shows, by its key', () => {
    expect(parseTodoSearch({ item: 'dialog-0a1b-2c' })).toEqual({ item: 'dialog-0a1b-2c' });
    expect(parseTodoSearch({ item: 'a b"]' })).toEqual({});
    expect(parseTodoSearch({ item: 7 })).toEqual({});
  });
});

describe('the Settings page’s address', () => {
  test('the words its search opens with, and nothing else', () => {
    expect(parseSettingsSearch({ q: 'Text size' })).toEqual({ q: 'Text size' });
    expect(parseSettingsSearch({ q: '  ' })).toEqual({});
    expect(parseSettingsSearch({ q: 3, other: 'x' })).toEqual({});
    expect(parseSettingsSearch({ q: 'x'.repeat(300) }).q?.length).toBe(100);
  });

  test('the group it shows: a group’s id; anything else is dropped', () => {
    expect(parseSettingsSearch({ group: 'chat-hooks' })).toEqual({ group: 'chat-hooks' });
    expect(parseSettingsSearch({ q: 'Text size', group: 'appearance' })).toEqual({
      q: 'Text size',
      group: 'appearance',
    });
    for (const group of ['', 'A b', '../x', 3, null])
      expect(parseSettingsSearch({ group })).toEqual({});
  });

  test('the saved action whose Run is open; nothing that is no id', () => {
    expect(parseSettingsSearch({ group: 'desktop', run: 'a1-B_2' })).toEqual({
      group: 'desktop',
      run: 'a1-B_2',
    });
    for (const run of ['', 'a b', '../x', 3]) expect(parseSettingsSearch({ run })).toEqual({});
  });

  test('the dialog it opens with: the herdr import (the palette’s entry), nothing else', () => {
    expect(parseSettingsSearch({ q: 'herdr', open: 'herdr' })).toEqual({
      q: 'herdr',
      open: 'herdr',
    });
    expect(parseSettingsSearch({ open: 'herdr' })).toEqual({ open: 'herdr' });
    expect(parseSettingsSearch({ q: 'herdr', open: 'other' })).toEqual({ q: 'herdr' });
  });
});

describe('the Improvements page’s address', () => {
  test('keeps its tab and a run id, and drops the rest', () => {
    expect(parseImprovementsSearch({ view: 'batches', batch: 'ir-0a1b2c3d' })).toEqual({
      view: 'batches',
      batch: 'ir-0a1b2c3d',
    });
    expect(parseImprovementsSearch({ view: 'reviewer', ask: 'review' })).toEqual({
      view: 'reviewer',
      ask: 'review',
    });
    expect(parseImprovementsSearch({ ask: 'delete' })).toEqual({});
    expect(parseImprovementsSearch({ view: 'new', batch: 'ir-xyz', other: 1 })).toEqual({});
  });
});

describe('the Map’s address', () => {
  test('keeps where one looks and who to go to, and drops what is neither', () => {
    expect(parseMapSearch({ at: '1400,-900,63', to: 's:0a1b-2c' })).toEqual({
      at: '1400,-900,63',
      to: 's:0a1b-2c',
    });
    expect(parseMapSearch({ to: 'c:mac-1/0a1b' })).toEqual({ to: 'c:mac-1/0a1b' });
    expect(parseMapSearch({ all: true, at: '0,0,50' })).toEqual({ all: true, at: '0,0,50' });
    expect(parseMapSearch({ all: false })).toEqual({});
    for (const at of ['', '1,2', '1,2,x', '99999999,0,50', 3]) {
      expect(parseMapSearch({ at })).toEqual({});
    }
    for (const to of ['', 'x:1', 's:', 's:<b>', null]) expect(parseMapSearch({ to })).toEqual({});
  });
});
