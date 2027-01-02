import { describe, expect, test } from 'bun:test';
import type { ActivityFacts, DiffResponse, Item, ItemKind, WorkRecord } from '@shared/types';
import {
  changedFiles,
  criterionLines,
  overviewGoal,
  overviewSummary,
  proofTiles,
  summaryParts,
  textParts,
  tileColumns,
} from './overview';

const facts = (fields: Partial<ActivityFacts>) => ({
  firstPrompt: null,
  recap: null,
  lastMessage: null,
  ...fields,
});

describe('overviewSummary', () => {
  test('the session’s own summary comes first', () => {
    expect(
      overviewSummary('Adds the lightbox', facts({ recap: 'Where it is', firstPrompt: 'Do it' })),
    ).toEqual({ text: 'Adds the lightbox', source: 'session' });
  });

  test('without one: Claude Code’s recap, then the latest report, then the first prompt', () => {
    const all = facts({
      recap: 'Recap here',
      lastMessage: '## Done\n\nThe **report**.',
      firstPrompt: 'Fix the lightbox width',
    });
    expect(overviewSummary(null, all)).toEqual({ text: 'Recap here', source: 'recap' });
    expect(overviewSummary('  ', { ...all, recap: null })).toEqual({
      text: 'Done\n\nThe report.',
      source: 'report',
    });
    expect(overviewSummary(null, { ...all, recap: null, lastMessage: null })).toEqual({
      text: 'Fix the lightbox width',
      source: 'prompt',
    });
  });

  test('nothing to say: null, also while the transcript is not read', () => {
    expect(overviewSummary(null, facts({}))).toBeNull();
    expect(overviewSummary(null, null)).toBeNull();
  });
});

describe('summaryParts', () => {
  const drawn = (text: string) =>
    summaryParts(text).map((p) => [p.kind, ...p.lines.map((l) => l.text)]);

  test('points are a list, the words around them paragraphs', () => {
    expect(drawn('Done.\nAll of it.\n\n• The bug\n• The fix\n\nNext: the docs.')).toEqual([
      ['text', 'Done.', 'All of it.'],
      ['list', 'The bug', 'The fix'],
      ['text', 'Next: the docs.'],
    ]);
    expect(drawn('- one\n\n- two')).toEqual([['list', 'one', 'two']]);
    expect(drawn('One line')).toEqual([['text', 'One line']]);
  });

  test('the pull request’s address at the end is left out, any other words stay', () => {
    const url = 'https://github.com/example/shop/pull/7';
    expect(drawn(`Done.\n\nPull request: ${url}`)).toEqual([['text', 'Done.']]);
    expect(drawn(`Done.\n${url}`)).toEqual([['text', 'Done.']]);
    expect(drawn(`• The fix\n• Checked. Pull request: ${url}`)).toEqual([
      ['list', 'The fix', 'Checked.'],
    ]);
    expect(drawn(`Read more at ${url}`)).toEqual([['text', `Read more at ${url}`]]);
    expect(drawn(url)).toEqual([['text', url]]);
    // Another address stands nowhere else on the page.
    const preview = 'Preview: https://preview.example.com/cart';
    expect(drawn(`Done.\n${preview}`)).toEqual([['text', 'Done.', preview]]);
  });

  test('any other text in the same parts, an address at its end kept', () => {
    const url = 'https://github.com/example/shop/pull/7';
    const parts = textParts(`Two archived:\n- Bags\n- Labels\n\nPull request: ${url}\n`);
    expect(parts.map((p) => [p.kind, ...p.lines.map((l) => l.text)])).toEqual([
      ['text', 'Two archived:'],
      ['list', 'Bags', 'Labels'],
      ['text', `Pull request: ${url}`],
    ]);
  });
});

describe('overviewGoal', () => {
  const goal = (text: string, createdAt: number, state = 'active') =>
    ({ id: text, kind: 'goal', text, state, createdAt }) as unknown as WorkRecord;

  test('the newest goal that was not dropped', () => {
    expect(overviewGoal([goal('First', 1), goal('Second', 2)])).toBe('Second');
    expect(overviewGoal([goal('First', 1), goal('Second', 2, 'dropped')])).toBe('First');
    expect(overviewGoal([])).toBeNull();
  });
});

describe('the evidence shown first', () => {
  const item = (id: number, kind: ItemKind, createdAt: number): Item => ({
    id,
    sessionId: 's',
    kind,
    title: `#${id}`,
    caption: null,
    section: null,
    objectKey: `k${id}`,
    posterKey: null,
    thumbKey: null,
    url: null,
    body: null,
    meta: {},
    size: null,
    width: null,
    height: null,
    createdAt,
  });

  const ids = (items: Item[]) => proofTiles(items).map((i) => i.id);

  test('the newest video first, then the newest pictures, four at most', () => {
    const items = [
      item(1, 'video', 10),
      item(2, 'video', 30),
      item(3, 'image', 50),
      item(4, 'image', 60),
    ];
    expect(ids(items)).toEqual([2, 4, 3, 1]);
    expect(ids([...items, item(5, 'image', 70)])).toEqual([2, 5, 4, 3]);
  });

  test('as many columns as tiles, two for a single one: no empty place at the right of several', () => {
    expect([1, 2, 3, 4].map(tileColumns)).toEqual([2, 2, 3, 4]);
  });

  test('neither a file nor a link; nothing when there is neither', () => {
    expect(ids([item(1, 'image', 10), item(2, 'image', 20), item(3, 'file', 30)])).toEqual([2, 1]);
    expect(ids([item(1, 'file', 10), item(2, 'link', 20)])).toEqual([]);
  });
});

describe('the criteria, each with how it was met', () => {
  const record = (fields: Record<string, unknown>) =>
    ({ createdAt: 1, updatedAt: 1, ...fields }) as unknown as WorkRecord;
  const criterion = (id: string, state: string, more: object = {}) =>
    record({ kind: 'criterion', id, text: `Criterion ${id}`, state, na: null, ...more });

  test('met by a check, by a reason, by nothing known; open and failed say no more', () => {
    const records = [
      criterion('a', 'met'),
      criterion('b', 'met', { na: 'no page shows it' }),
      criterion('c', 'met'),
      criterion('d', 'open'),
      criterion('e', 'failed'),
      criterion('f', 'dropped'),
      record({
        kind: 'verification',
        id: 'v',
        text: 'The cart keeps its total',
        state: 'passed',
        method: 'test',
        notVerified: false,
        meets: ['a'],
      }),
    ];
    const lines = criterionLines(records, true);
    expect(lines.map((l) => [l.id, l.state])).toEqual([
      ['a', 'met'],
      ['b', 'met'],
      ['c', 'met'],
      ['d', 'open'],
      ['e', 'failed'],
    ]);
    expect(lines[0]?.how).toEndWith(': The cart keeps its total');
    expect(lines[1]?.how).toBe('Met, without a check: no page shows it');
    expect(lines[2]?.how).toBe('Met, without a check');
    expect(lines[3]?.how).toBeNull();
    // Before checks could name their criteria nothing is said of one without.
    expect(criterionLines(records, false)[2]?.how).toBeNull();
  });
});

describe('the files changed', () => {
  const file = (path: string, added: number | null, removed: number | null) => ({
    path,
    oldPath: null,
    status: 'modified',
    added,
    removed,
    binary: added === null,
  });
  const repository = (files: object[], state = 'ready') => ({ state, reason: null, files });

  test('the most changed first, across repositories, and how many more', () => {
    const diff = {
      ...repository([]),
      repositories: [
        repository([file('a.ts', 2, 4), file('logo.png', null, null), file('b.ts', 60, 0)]),
        repository([file('c.ts', 10, 1)]),
        repository([file('lost.ts', 99, 0)], 'unavailable'),
      ],
    } as unknown as DiffResponse;
    expect(changedFiles(diff, 3).files.map((f) => f.path)).toEqual(['b.ts', 'c.ts', 'a.ts']);
    expect(changedFiles(diff, 3).more).toBe(1);
    expect(changedFiles(diff).more).toBe(0);
    expect(changedFiles(undefined)).toEqual({ files: [], more: 0 });
  });
});
