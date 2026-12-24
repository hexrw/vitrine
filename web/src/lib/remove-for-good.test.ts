// The Remove for good dialog's logic (lib/remove-for-good.ts): the count typed above ten, the
// refused ones in words, what goes in a few lines, and which rows a list offers.
import { describe, expect, test } from 'bun:test';
import type { SessionRemovalResponse } from '@shared/types';
import {
  beforeLines,
  canRemove,
  needsTypedCount,
  previewLines,
  refusedLines,
  removalCount,
  removalTargets,
  TYPE_COUNT_ABOVE,
} from './remove-for-good';

const answer = (over: Partial<SessionRemovalResponse> = {}): SessionRemovalResponse => ({
  sessions: ['s1', 's2'],
  hosted: ['h1'],
  refused: [],
  rows: { sessions: 2, items: 5, activity: 3 },
  unlinked: { reminders: 1 },
  files: 3,
  bytes: 2048,
  workItems: 0,
  removed: false,
  ...over,
});

describe('the typed count', () => {
  test('up to ten goes on a click; above ten the count is typed, exactly', () => {
    expect(TYPE_COUNT_ABOVE).toBe(10);
    expect(needsTypedCount(10)).toBe(false);
    expect(canRemove(10, '')).toBe(true);
    expect(needsTypedCount(11)).toBe(true);
    expect(canRemove(11, '')).toBe(false);
    expect(canRemove(11, '1')).toBe(false);
    expect(canRemove(11, '11')).toBe(true);
    expect(canRemove(11, ' 11 ')).toBe(true);
    expect(canRemove(11, '12')).toBe(false);
  });

  test('nothing to remove: never', () => {
    expect(canRemove(0, '0')).toBe(false);
    expect(canRemove(-1, '')).toBe(false);
  });
});

describe('the refused ones and what goes', () => {
  test('each refused one by its title, else its id, with why', () => {
    expect(
      refusedLines([
        { id: 's9', reason: 'running', title: 'Checkout footer' },
        { id: 's8', reason: 'not-archived', title: '  ' },
        { id: 'h7', reason: 'hosted-alive', title: null },
        { id: 'zz', reason: 'unknown', title: null },
      ]),
    ).toEqual([
      'Checkout footer: it still runs',
      's8: it is not archived',
      'h7: Vitrine runs it now',
      'zz: no such session',
    ]);
  });

  test('rows, files with their size and the tickets that go too; nothing said of what is none', () => {
    expect(previewLines(answer({ workItems: 2 }))).toEqual([
      '10 rows in the store',
      '3 files of theirs, 2.0 KB',
      '2 tickets made only from a mention, left with nothing, go too',
    ]);
    expect(previewLines(answer({ rows: {}, files: 0, bytes: 0 }))).toEqual([]);
  });

  test('the conversations before a rewind, each by its title (else its id) and when', () => {
    const now = Date.now();
    expect(beforeLines(undefined, now)).toEqual([]);
    const lines = beforeLines(
      [
        { id: 'was-2', title: 'The checkout', at: now - 60_000 },
        { id: 'was-1', title: null, at: now - 120_000 },
      ],
      now,
    );
    expect(lines.map((l) => l.id)).toEqual(['was-2', 'was-1']);
    expect(lines[0]?.line).toStartWith('The checkout, rewound ');
    expect(lines[1]?.line).toStartWith('was-1, rewound ');
  });

  test('how many go: the rows named, less the refused', () => {
    expect(
      removalCount(['s1', 's2', 's3'], { refused: [{ id: 's3', reason: 'running', title: null }] }),
    ).toBe(2);
    expect(removalCount(['s1', 's1'], { refused: [] })).toBe(1);
  });
});

describe('which rows a list offers', () => {
  const rows = [
    { id: 'a', archived: true },
    { id: 'b', archived: true },
    { id: 'c', archived: false },
  ];
  const archived = (r: { archived: boolean }) => r.archived;

  test('the archived rows chosen, else every archived one shown', () => {
    expect(removalTargets(['b', 'c'], rows, archived)).toEqual(['b']);
    expect(removalTargets([], rows, archived)).toEqual(['a', 'b']);
    expect(removalTargets(['c'], rows, archived)).toEqual(['a', 'b']);
  });
});
