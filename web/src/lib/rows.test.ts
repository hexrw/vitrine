import { describe, expect, test } from 'bun:test';
import type { DecisionRecord, HumanActionRecord, Item, ItemKind, WorkRecord } from '@shared/types';
import {
  type EvidenceRow,
  indexFact,
  parseRowMemory,
  type RecordRow,
  rememberRows,
  rowForAnchor,
  rowForTarget,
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
      ['Other evidence', 'not-in-a-section', 1],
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

  test('one shot at several widths is one row, its widths side by side', () => {
    const at = (width: number, section: string) =>
      item('image', section, {
        meta: { viewport: { width, height: 800 }, widths: [1440, 400] },
      });
    const parts = (items: Item[]) =>
      evidence(sessionRows({ items })).map((r) => [
        r.label,
        r.parts.map((p) => [p.label, p.items.length]),
      ]);
    expect(parts([at(1440, 'Cart'), at(400, 'Cart'), at(1440, 'Cart'), at(400, 'Cart')])).toEqual([
      [
        'Cart',
        [
          ['1440 px wide', 2],
          ['400 px wide', 2],
        ],
      ],
    ]);
    // Anything else in the section, or one width left of it: an ordinary section.
    expect(parts([at(1440, 'Cart'), at(400, 'Cart'), item('link', 'Cart')])).toEqual([
      ['Cart', [['Cart', 3]]],
    ]);
    expect(parts([at(400, 'Cart')])).toEqual([['Cart', [['Cart', 1]]]]);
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
      record({ kind: 'action', state: 'open' } as Partial<WorkRecord> & {
        kind: 'action';
        state: 'open';
      }),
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
      ['actions', 'Action items', 1, '1 open', true],
    ]);
    // Checks are shown by the Verified block above the rows, not in a row.
    expect(rows.some((r) => r.records.some((x) => x.kind === 'verification'))).toBe(false);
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

describe('sessionRows: what the transcript and git show', () => {
  const human = (fields: Partial<HumanActionRecord> = {}) =>
    record({ kind: 'human', state: 'done', ...fields });

  test('the report, plan, what you did, changes and usage take their places among the rows', () => {
    const rows = sessionRows({
      items: [],
      records: [
        record({ kind: 'goal', state: 'open' }),
        record({ kind: 'decision', state: 'made' }),
        human(),
      ],
      insights: {
        report: { summary: 'Latest at 14:02' },
        plan: { summary: '3 of 7 done', progress: { done: 3, total: 7 } },
        human: { decisions: 4 },
        changes: { summary: '22 commits' },
        usage: { summary: '2 h 43 min working' },
      },
      activity: { summary: '3 commits' },
    });
    expect(rows.map((r) => r.key)).toEqual([
      'report',
      'plan',
      'goal',
      'human',
      'decisions',
      'changes',
      'usage',
      'activity',
    ]);
    const did = rows.find((r) => r.key === 'human');
    expect(
      did?.type === 'insight' && [did.label, did.count, did.summary, did.records.length],
    ).toEqual(['Your decisions', 5, '4 decisions, 1 recorded', 1]);
    const made = rows.find((r) => r.key === 'decisions');
    expect(made?.label).toBe('Session decisions');
  });

  test('the session decisions row counts its findings and what was left out apart', () => {
    const summary = (list: WorkRecord[]) =>
      records(sessionRows({ items: [], records: list })).find((r) => r.key === 'decisions')
        ?.summary;
    const decision = (fields: Partial<DecisionRecord> = {}) =>
      record({ kind: 'decision', state: 'made', ...fields } as Partial<WorkRecord> &
        Pick<WorkRecord, 'kind' | 'state'>);
    expect(summary([decision(), decision()])).toBe('2 decisions');
    expect(summary([decision(), decision({ finding: true })])).toBe('1 finding, 1 decision');
    expect(summary([decision({ finding: true, state: 'reversed' })])).toBe('1 finding, 1 reversed');
    expect(summary([decision(), decision({ outOfScope: true })])).toBe('1 decision, 1 left out');
  });

  test('the first prompt and the tickets and pull requests have rows of their own, in place', () => {
    const rows = sessionRows({
      items: [],
      records: [record({ kind: 'goal', state: 'open' })],
      insights: {
        prompt: { summary: 'Fix the lightbox width' },
        report: { summary: 'Written 14:02' },
        changes: { summary: '22 commits' },
        links: { summary: '1 ticket · 18 pull requests' },
        usage: { summary: '2 h working time' },
      },
      activity: { summary: '3 commits' },
    });
    expect(rows.map((r) => [r.key, r.label])).toEqual([
      ['prompt', 'First prompt'],
      ['report', 'Latest report'],
      ['goal', 'Goal and acceptance criteria'],
      ['changes', 'Changes'],
      ['links', 'Tickets and pull requests'],
      ['usage', 'Usage'],
      ['activity', 'Activity'],
    ]);
  });

  test('an empty insight has no row; what you did needs a decision or a record', () => {
    const rows = sessionRows({ items: [], insights: { report: null, human: { decisions: 0 } } });
    expect(rows).toEqual([]);
    const recorded = sessionRows({ items: [], records: [human(), human({ state: 'retracted' })] });
    expect(recorded.map((r) => [r.key, r.type === 'insight' ? r.summary : null])).toEqual([
      ['human', '1 recorded'],
    ]);
  });
});

describe('rowForTarget', () => {
  test('finds the row holding an item, a record or a decision, and what to focus in it', () => {
    const shot = item('image', 'Login');
    const goal = record({ kind: 'goal', state: 'open' });
    const did = record({ kind: 'human', state: 'done' } as Partial<WorkRecord> & {
      kind: 'human';
      state: 'done';
    });
    const rows = sessionRows({
      items: [item('image', 'Other'), shot],
      records: [goal, did],
      insights: { human: { decisions: 2 } },
    });
    // The row by its key, and what to focus in it.
    const target = (anchor: string) => {
      const found = rowForTarget(rows, anchor);
      return found ? { key: found.row.key, focus: found.focus } : null;
    };
    expect(target(`item-${shot.id}`)).toEqual({ key: 'login', focus: `[data-item="${shot.id}"]` });
    expect(target(`record-${goal.id}`)).toEqual({
      key: 'goal',
      focus: `[data-record="${goal.id}"]`,
    });
    expect(target(`record-${did.id}`)).toEqual({
      key: 'human',
      focus: `[data-record="${did.id}"]`,
    });
    expect(target('decision-3')).toEqual({ key: 'human', focus: '[data-decision="3"]' });
    expect(target('login')).toEqual({ key: 'login', focus: null });
    expect(target('item-999')).toBe(null);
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

describe('indexFact: one number per entry of the index', () => {
  test('the count, else the short fact, else the summary’s first number with its word', () => {
    expect(indexFact({ summary: 'Two answers', count: 2 })).toBe('2');
    expect(indexFact({ summary: '1 ticket · 1 pull request', short: '2', count: null })).toBe('2');
    expect(indexFact({ summary: '2 prompts · 14 commits · 3 files' })).toBe('2 prompts');
    expect(indexFact({ summary: '4 files in 2 repositories, 120 lines' })).toBe('4 files');
    expect(indexFact({ summary: 'No changes' })).toBe('No changes');
  });
});
