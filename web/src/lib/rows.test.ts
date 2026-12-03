import { describe, expect, test } from 'bun:test';
import type { Item, ItemKind, WorkRecord } from '@shared/types';
import {
  type EvidenceRow,
  parseRowMemory,
  type RecordRow,
  rememberRows,
  rowForAnchor,
  rowsOnArrival,
  sessionRows,
} from './rows';

let next = 1;
function item(kind: ItemKind, section: string | null = null, fields: Partial<Item> = {}): Item {
  const id = next++;
  return {
    id,
    sessionId: 's',
    kind,
    title: `#${id}`,
    caption: null,
    section,
    objectKey: `k${id}`,
    posterKey: null,
    thumbKey: null,
    url: null,
    body: null,
    meta: {},
    size: null,
    width: null,
    height: null,
    createdAt: id * 10,
    ...fields,
  };
}

function record(fields: Partial<WorkRecord> & Pick<WorkRecord, 'kind' | 'state'>): WorkRecord {
  return {
    id: `r${next++}`,
    sessionId: 's',
    text: 'text',
    evidence: [],
    position: 0,
    createdBy: 'agent',
    updatedBy: 'agent',
    createdAt: 1,
    updatedAt: 1,
    closedAt: null,
    ...fields,
  } as WorkRecord;
}

const evidence = (rows: ReturnType<typeof sessionRows>) =>
  rows.filter((r): r is EvidenceRow => r.type === 'evidence');
const records = (rows: ReturnType<typeof sessionRows>) =>
  rows.filter((r): r is RecordRow => r.type === 'records');

describe('sessionRows: evidence', () => {
  test('one row per section, in order of first appearance, the unsectioned first', () => {
    const items = [
      item('image', 'Pricing table'),
      item('link'),
      item('image', 'Strata Lot filter'),
      item('image', 'Pricing table'),
    ];
    const rows = evidence(sessionRows({ items }));
    expect(rows.map((r) => [r.label, r.key, r.count])).toEqual([
      ['Not in a section', 'not-in-a-section', 1],
      ['Pricing table', 'pricing-table', 2],
      ['Strata Lot filter', 'strata-lot-filter', 1],
    ]);
    expect(rows[1]?.groups.map((g) => [g.key, g.n])).toEqual([['image', 2]]);
  });

  test('without any section, the items split into one row per kind', () => {
    const items = [item('image'), item('link'), item('image'), item('video')];
    const rows = evidence(sessionRows({ items }));
    expect(rows.map((r) => [r.label, r.key, r.count])).toEqual([
      ['Videos', 'videos', 1],
      ['Screenshots', 'screenshots', 2],
      ['Links', 'links', 1],
    ]);
    // An old link to the unsectioned group still lands on the first row.
    expect(rowForAnchor(rows, 'not-in-a-section')?.key).toBe('videos');
  });

  test('a Before followed by an After is one row; both anchors lead to it', () => {
    const items = [item('image', 'Before'), item('image', 'After'), item('image', 'After')];
    const rows = evidence(sessionRows({ items }));
    expect(rows).toHaveLength(1);
    const pair = rows[0];
    expect(pair?.label).toBe('Before and After');
    expect(pair?.parts.map((p) => [p.label, p.items.length])).toEqual([
      ['Before', 1],
      ['After', 2],
    ]);
    expect(pair?.count).toBe(3);
    expect(rowForAnchor(rows, 'after')?.key).toBe('before');
  });

  test('the kind filter counts only what it lets through and drops empty rows', () => {
    const items = [item('image', 'A'), item('link', 'A'), item('link', 'B')];
    const rows = evidence(sessionRows({ items, filter: 'image' }));
    expect(rows.map((r) => [r.label, r.count, r.shown.length])).toEqual([['A', 1, 1]]);
    expect(rows[0]?.total).toBe(2);
  });

  test('items new since the last visit are counted per row', () => {
    const old = item('image', 'A', { createdAt: 100 });
    const fresh = item('image', 'A', { createdAt: 300 });
    const rows = evidence(sessionRows({ items: [old, fresh], seenAt: 200 }));
    expect(rows[0]?.fresh).toBe(1);
    // Never seen: nothing is marked, or everything would be.
    expect(evidence(sessionRows({ items: [old, fresh], seenAt: null }))[0]?.fresh).toBe(0);
  });
});

describe('sessionRows: records and activity', () => {
  test('records group by kind, goal and criteria together, with a summary', () => {
    const list = [
      record({ kind: 'goal', state: 'open', text: 'Ship the pricing page' }),
      record({ kind: 'criterion', state: 'met' }),
      record({ kind: 'criterion', state: 'open' }),
      record({ kind: 'criterion', state: 'dropped' }),
      record({ kind: 'question', state: 'open' }),
      record({ kind: 'question', state: 'answered' }),
      record({ kind: 'verification', state: 'passed' } as Partial<WorkRecord> & {
        kind: 'verification';
        state: 'passed';
      }),
      record({ kind: 'verification', state: 'failed' } as Partial<WorkRecord> & {
        kind: 'verification';
        state: 'failed';
      }),
    ];
    const rows = records(sessionRows({ items: [], records: list }));
    expect(rows.map((r) => [r.key, r.label, r.count, r.summary, r.attention])).toEqual([
      ['goal', 'Goal and acceptance criteria', 4, '1 of 2 criteria met', false],
      ['questions', 'Questions for you', 2, '1 open', true],
      ['verification', 'Verification', 2, '1 passed, 1 failed', true],
    ]);
  });

  test('a kind the UI does not know yet still gets a row of its own', () => {
    const unknown = { ...record({ kind: 'goal', state: 'open' }), kind: 'human-action' };
    const rows = records(sessionRows({ items: [], records: [unknown as unknown as WorkRecord] }));
    expect(rows.map((r) => [r.key, r.label, r.count])).toEqual([
      ['human-action', 'Human action', 1],
    ]);
  });

  test('anchors stay unique when a section has a reserved name', () => {
    const rows = sessionRows({
      items: [item('image', 'Activity')],
      activity: { summary: '3 commits' },
    });
    expect(rows.map((r) => r.key)).toEqual(['activity', 'activity-2']);
    expect(rows[1]?.type).toBe('activity');
  });
});

describe('remembering open rows', () => {
  test('arrival opens what was open last time, and the row a link names', () => {
    const rows = sessionRows({
      items: [item('image', 'A'), item('image', 'B'), item('link', 'C')],
    });
    const open = rowsOnArrival(rows, { open: ['a', 'gone'], grid: [], at: 1 }, 'c');
    expect(open).toEqual(['a', 'c']);
    expect(rowsOnArrival(rows, undefined, '')).toEqual([]);
  });

  test('stored memory survives bad input and keeps the most recent sessions', () => {
    expect(parseRowMemory('not json')).toEqual({});
    expect(parseRowMemory('{"s":{"open":["a"],"grid":"x","at":3}}')).toEqual({
      s: { open: ['a'], grid: [], at: 3 },
    });
    let all = {};
    for (let i = 0; i < 5; i++) all = rememberRows(all, `s${i}`, { open: [], grid: [], at: i }, 3);
    expect(Object.keys(all).sort()).toEqual(['s2', 's3', 's4']);
  });
});
