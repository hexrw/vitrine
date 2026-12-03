import { describe, expect, test } from 'bun:test';
import type { DataColumn, DataTable } from '@shared/types';
import {
  appLinkOf,
  cellCopyText,
  cellView,
  compareValues,
  EXAMPLE_QUERIES,
  filterParam,
  formatStamp,
  pageRange,
  parseDataSearch,
  parseFilter,
  relatedTitle,
  resultColumns,
  rowKeyOf,
  rowLabel,
  rowsSearch,
} from './data';

const column = (name: string, type = 'TEXT', primaryKey = 0): DataColumn => ({
  name,
  type,
  notNull: false,
  primaryKey,
  defaultValue: null,
  masked: false,
});

const table = (name: string, columns: DataColumn[], primaryKey: string[]): DataTable => ({
  name,
  rows: 0,
  columns,
  primaryKey,
  foreignKeys: [],
  referencedBy: [],
});

describe('cellView', () => {
  test('null and blobs say what they are', () => {
    expect(cellView(column('title'), null)).toEqual({ kind: 'null', text: 'NULL' });
    expect(cellView(column('data', 'BLOB'), { blob: 2048 })).toEqual({
      kind: 'blob',
      text: 'Blob, 2.0 KB',
    });
  });

  test('a masked column shows as redacted', () => {
    const secret = { ...column('api_token'), masked: true };
    expect(cellView(secret, '[redacted]').kind).toBe('masked');
  });

  test('epoch milliseconds in a time column read as a date', () => {
    const at = new Date(2026, 11, 3, 9, 5, 7).getTime();
    expect(cellView(column('created_at', 'INTEGER'), at)).toEqual({
      kind: 'time',
      text: '2026-12-03 09:05:07',
      ms: at,
    });
    expect(formatStamp(at)).toBe('2026-12-03 09:05:07');
  });

  test('small numbers in a time column stay numbers', () => {
    expect(cellView(column('created_at', 'INTEGER'), 0)).toEqual({ kind: 'number', text: '0' });
    expect(cellView(column('position', 'INTEGER'), 1796328984315).kind).toBe('number');
  });

  test('durations in milliseconds read as durations', () => {
    expect(cellView(column('work_ms', 'INTEGER'), 3_723_000)).toEqual({
      kind: 'number',
      text: '3723000',
      hint: '1 h 2 min',
    });
  });

  test('JSON reads as JSON, on one line in the grid', () => {
    const view = cellView(column('meta'), '{"url": "https://a.test", "n": [1, 2]}');
    expect(view.kind).toBe('json');
    expect(view.text).toBe('{"url":"https://a.test","n":[1,2]}');
    expect(cellView(column('note'), '[not json').kind).toBe('text');
  });

  test('long or multi-line text shows its start', () => {
    const long = 'word '.repeat(60);
    const view = cellView(column('body'), long);
    expect(view.kind).toBe('long');
    expect(view.text.length).toBeLessThanOrEqual(121);
    expect(view.text.endsWith('…')).toBe(true);
    expect(cellView(column('body'), 'first line\nsecond').text).toBe('first line …');
    expect(cellView(column('name'), 'short')).toEqual({ kind: 'text', text: 'short' });
  });
});

describe('cellCopyText', () => {
  test('copies the stored value as text', () => {
    expect(cellCopyText(null)).toBe('');
    expect(cellCopyText(42)).toBe('42');
    expect(cellCopyText('a\nb')).toBe('a\nb');
    expect(cellCopyText({ blob: 10 })).toBe('[blob, 10 bytes]');
  });
});

describe('filters', () => {
  test('round-trip through the server’s COLUMN:OP:VALUE form', () => {
    expect(parseFilter('kind:eq:image')).toEqual({ column: 'kind', op: 'eq', value: 'image' });
    expect(parseFilter('url:like:https://x.test:8080')).toEqual({
      column: 'url',
      op: 'like',
      value: 'https://x.test:8080',
    });
    expect(parseFilter('ended_at:null')).toEqual({ column: 'ended_at', op: 'null', value: '' });
    expect(filterParam({ column: 'ended_at', op: 'notnull', value: 'x' })).toBe('ended_at:notnull');
    expect(filterParam({ column: 'kind', op: 'ne', value: 'a:b' })).toBe('kind:ne:a:b');
  });

  test('refuses what the server would refuse', () => {
    expect(parseFilter('kind')).toBeNull();
    expect(parseFilter('kind:near:x')).toBeNull();
    expect(parseFilter(':eq:x')).toBeNull();
  });
});

describe('rowsSearch', () => {
  test('asks for one page, sorted and filtered', () => {
    expect(
      rowsSearch({
        page: 2,
        size: 50,
        sort: 'created_at',
        dir: 'desc',
        q: 'cart',
        filters: [
          { column: 'kind', op: 'eq', value: 'image' },
          { column: 'title', op: 'notnull', value: '' },
        ],
      }),
    ).toBe(
      'limit=50&offset=100&sort=created_at&dir=desc&q=cart&filter=kind%3Aeq%3Aimage&filter=title%3Anotnull',
    );
    expect(rowsSearch({ page: 0, size: 25, sort: null, dir: 'asc', q: '', filters: [] })).toBe(
      'limit=25&offset=0',
    );
  });
});

describe('pageRange', () => {
  test('says which rows show of how many', () => {
    expect(pageRange(0, 50, 1284)).toBe('1–50 of 1,284');
    expect(pageRange(1250, 50, 1284)).toBe('1,251–1,284 of 1,284');
    expect(pageRange(0, 50, 0)).toBe('No rows');
  });
});

describe('rowKeyOf', () => {
  test('is the primary key as the row endpoint takes it', () => {
    const sessions = table('sessions', [column('id', 'TEXT', 1), column('name')], ['id']);
    expect(rowKeyOf(sessions, { id: 'abc', name: 'x' })).toEqual({ id: 'abc' });
    const links = table(
      'session_work_items',
      [column('session_id', 'TEXT', 1), column('work_item_id', 'TEXT', 2)],
      ['session_id', 'work_item_id'],
    );
    expect(rowKeyOf(links, { session_id: 's', work_item_id: 'w' })).toEqual({
      session_id: 's',
      work_item_id: 'w',
    });
  });

  test('falls back to the rowid, and gives up without one', () => {
    const plain = table('log', [column('line')], []);
    expect(rowKeyOf(plain, { rowid: 7, line: 'x' })).toEqual({ rowid: '7' });
    expect(rowKeyOf(plain, { line: 'x' })).toBeNull();
    const sessions = table('sessions', [column('id', 'TEXT', 1)], ['id']);
    expect(rowKeyOf(sessions, { id: null })).toBeNull();
  });
});

describe('appLinkOf', () => {
  test('leads a row to its own page in the app', () => {
    expect(appLinkOf('sessions', { id: 's1' })).toEqual({ kind: 'session', id: 's1' });
    expect(appLinkOf('items', { id: 9, session_id: 's1' })).toEqual({
      kind: 'session',
      id: 's1',
      hash: 'item-9',
    });
    expect(appLinkOf('projects', { id: 'p1' })).toEqual({ kind: 'project', id: 'p1' });
    expect(appLinkOf('work_items', { id: 'w1' })).toEqual({ kind: 'workItem', id: 'w1' });
    expect(appLinkOf('pull_requests', { id: 'r1', url: 'https://github.com/a/b/pull/1' })).toEqual({
      kind: 'external',
      url: 'https://github.com/a/b/pull/1',
    });
  });

  test('a row of a session leads to that session; a project root to its project', () => {
    expect(appLinkOf('activity_events', { id: 3, session_id: 's2' })).toEqual({
      kind: 'session',
      id: 's2',
    });
    expect(appLinkOf('project_roots', { project_id: 'p2', path: '/x' })).toEqual({
      kind: 'project',
      id: 'p2',
    });
  });

  test('nothing for rows with no page, or a link that is not http', () => {
    expect(appLinkOf('settings', { key: 'theme', value: '"dark"' })).toBeNull();
    expect(appLinkOf('pull_requests', { id: 'r1', url: 'javascript:alert(1)' })).toBeNull();
    expect(appLinkOf('sessions', { id: null })).toBeNull();
  });
});

describe('relatedTitle', () => {
  test('names the rows a key points at, and the rows pointing here', () => {
    expect(
      relatedTitle({ direction: 'outgoing', table: 'sessions', columns: ['session_id'] }),
    ).toBe('Its sessions row (session_id)');
    expect(relatedTitle({ direction: 'incoming', table: 'items', columns: ['session_id'] })).toBe(
      'items pointing here (session_id)',
    );
  });
});

describe('resultColumns', () => {
  test('gives repeated names their own ids', () => {
    expect(resultColumns(['id', 'id', 'name'])).toEqual([
      { id: 'c0', name: 'id' },
      { id: 'c1', name: 'id' },
      { id: 'c2', name: 'name' },
    ]);
  });
});

describe('parseDataSearch', () => {
  test('keeps what it understands', () => {
    expect(
      parseDataSearch({
        table: 'items',
        tab: 'sql',
        q: 'x',
        sort: 'id',
        dir: 'desc',
        page: 3,
        size: 100,
        filter: ['kind:eq:image', 'bad'],
      }),
    ).toEqual({
      table: 'items',
      tab: 'sql',
      q: 'x',
      sort: 'id',
      dir: 'desc',
      page: 3,
      size: 100,
      filter: ['kind:eq:image'],
    });
  });

  test('drops the rest', () => {
    expect(
      parseDataSearch({ tab: 'chart', dir: 'up', page: -1, size: 7, filter: 'kind:eq:x', q: '' }),
    ).toEqual({ filter: ['kind:eq:x'] });
    expect(parseDataSearch({ page: '2', size: '25' })).toEqual({ page: 2, size: 25 });
  });
});

describe('EXAMPLE_QUERIES', () => {
  test('are read-only statements', () => {
    expect(EXAMPLE_QUERIES.length).toBeGreaterThanOrEqual(3);
    for (const q of EXAMPLE_QUERIES) {
      expect(/^\s*(select|with)\b/i.test(q.sql)).toBe(true);
    }
  });
});

describe('compareValues', () => {
  test('numbers by size, text by letters, empty last', () => {
    const values = [10, null, 2, { blob: 4 }, 'b', 'A'];
    expect([...values].sort(compareValues)).toEqual([2, 10, 'A', 'b', { blob: 4 }, null]);
  });
});

describe('rowLabel', () => {
  test('names a row by its key and the first column that reads like a name', () => {
    const items = table('items', [column('id', 'INTEGER', 1), column('title')], ['id']);
    expect(rowLabel(items, { id: 5, kind: 'image', title: 'The cart' })).toBe('5 · The cart');
    const sessions = table('sessions', [column('id', 'TEXT', 1)], ['id']);
    expect(rowLabel(sessions, { id: 'abc', name: null, summary: 'x' })).toBe('abc');
    expect(rowLabel(undefined, { a: 1 })).toBe('A row');
  });
});
