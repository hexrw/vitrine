import { describe, expect, test } from 'bun:test';
import type { SearchHit } from '@shared/types';
import { groupHits, highlightParts, hitKind, hitTarget, parseFindSearch } from './hits';

function hit(fields: Partial<SearchHit>): SearchHit {
  return {
    kind: 'session',
    sessionId: 's1',
    itemId: null,
    recordId: null,
    workItemId: null,
    title: 't',
    snippet: 'snippet',
    highlights: [],
    inTitle: false,
    score: 1,
    at: null,
    ...fields,
  };
}

describe('highlightParts', () => {
  test('cuts the snippet at the matched ranges', () => {
    expect(highlightParts('the diff viewer', [[4, 8]])).toEqual([
      { text: 'the ', match: false },
      { text: 'diff', match: true },
      { text: ' viewer', match: false },
    ]);
  });

  test('merges overlapping ranges, sorts them and ignores ranges outside the text', () => {
    expect(
      highlightParts('abcdef', [
        [3, 5],
        [0, 2],
        [1, 3],
        [9, 12],
      ]),
    ).toEqual([
      { text: 'abcde', match: true },
      { text: 'f', match: false },
    ]);
  });

  test('is the whole text when nothing matched', () => {
    expect(highlightParts('plain', [])).toEqual([{ text: 'plain', match: false }]);
  });
});

describe('groupHits', () => {
  test('groups hits by kind, the group with the best hit first, best first inside', () => {
    const groups = groupHits([
      hit({ kind: 'report', score: 9 }),
      hit({ kind: 'item', score: 8, itemId: 1 }),
      hit({ kind: 'report', score: 2 }),
    ]);
    expect(groups.map((g) => [g.kind, g.hits.length])).toEqual([
      ['report', 2],
      ['item', 1],
    ]);
    expect(groups[0]?.title).toBe('Reports');
  });
});

describe('hitKind', () => {
  test('says what one hit is; a work record by its own kind, never by a stored word', () => {
    expect(hitKind(hit({ kind: 'report' }))).toBe('Report');
    expect(hitKind(hit({ kind: 'workItem' }))).toBe('Ticket');
    expect(hitKind(hit({ kind: 'record', recordKind: 'verification' }))).toBe('Check');
    expect(hitKind(hit({ kind: 'record', recordKind: 'untracked' }))).toBe('Change outside git');
    // An older server does not say which.
    expect(hitKind(hit({ kind: 'record' }))).toBe('Work record');
  });
});

describe('hitTarget', () => {
  test('opens the exact place of a hit', () => {
    expect(hitTarget(hit({ kind: 'session' }))).toEqual({ kind: 'session', id: 's1', hash: null });
    expect(hitTarget(hit({ kind: 'report' }))).toEqual({
      kind: 'session',
      id: 's1',
      hash: 'report',
    });
    expect(hitTarget(hit({ kind: 'note', itemId: 7 }))).toEqual({
      kind: 'session',
      id: 's1',
      hash: 'item-7',
    });
    expect(hitTarget(hit({ kind: 'record', recordId: 'r9' }))).toEqual({
      kind: 'session',
      id: 's1',
      hash: 'record-r9',
    });
    expect(hitTarget(hit({ kind: 'workItem', sessionId: null, workItemId: 'w1' }))).toEqual({
      kind: 'workItem',
      id: 'w1',
    });
    expect(hitTarget(hit({ kind: 'item', sessionId: null }))).toBe(null);
  });
});

describe('parseFindSearch', () => {
  test('reads the query and a known kind from the URL', () => {
    expect(parseFindSearch({ q: 'diff', kind: 'report' })).toEqual({ q: 'diff', kind: 'report' });
    expect(parseFindSearch({ q: '', kind: 'nope' })).toEqual({});
    expect(parseFindSearch({ q: 42 })).toEqual({ q: '42' });
  });
});
