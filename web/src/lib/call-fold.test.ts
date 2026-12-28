import { describe, expect, test } from 'bun:test';
import type { ChatCallItem, ChatTool, ToolCallState } from '@shared/types';
import { foldCalls, foldWords, lastCopied, rowHolds, withOpened } from './call-fold';
import type { ChatRow } from './conversation';

const call = (id: string, tool: ChatTool = 'bash', state: ToolCallState = 'done'): ChatRow => ({
  kind: 'item',
  key: id,
  item: { kind: 'call', id, tool, state } as unknown as ChatCallItem,
});
const text = (id: string): ChatRow =>
  ({ kind: 'item', key: id, item: { kind: 'text', id, text: 'Done.' } }) as unknown as ChatRow;
const run = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => call(`c${from + i}`));
const NONE: ReadonlySet<string> = new Set();
const keys = (rows: ReturnType<typeof foldCalls>) => rows.map((r) => r.key);
const fold = (rows: readonly ChatRow[], opened = NONE, known = new Map<string, string>()) =>
  foldCalls(rows, opened, known);

describe('where a branch’s own messages start', () => {
  const said = (id: string, at: number, copied?: boolean): ChatRow =>
    ({
      kind: 'item',
      key: id,
      item: { kind: 'text', id, text: 'Done.', at, copied },
    }) as unknown as ChatRow;
  const plain = { branchedAt: 25, rewound: false };

  test('under the last copied row, whatever before it is not marked', () => {
    const rows = [said('u1', 10), said('a1', 20, true), said('u2', 30), said('a2', 40)];
    expect(lastCopied(rows, plain)).toBe('a1');
    expect(lastCopied(rows.slice(0, 2), plain)).toBe('a1');
    expect(lastCopied([said('u2', 30), said('a2', 40)], plain)).toBeNull();
    expect(lastCopied([], plain)).toBeNull();
  });

  test('a fold of copied calls is such a row', () => {
    const copied = run(1, 4).map((row) =>
      row.kind === 'item' ? { ...row, item: { ...row.item, copied: true } } : row,
    );
    expect(lastCopied(fold([...copied, text('t')]), plain)).toBe('fold:c1');
  });

  test('after a rewind all is copied: what was before the branch was made', () => {
    const rows = [said('a1', 20, true), said('u2', 30, true), said('a2', 40, true)];
    expect(lastCopied(rows, { branchedAt: 25, rewound: true })).toBe('a1');
    expect(lastCopied(rows, { branchedAt: null, rewound: true })).toBeNull();
  });
});

describe('runs of finished calls', () => {
  test('four in a row are one line, three stay as they are', () => {
    expect(keys(fold([text('t'), ...run(1, 3), text('u')]))).toEqual(['t', 'c1', 'c2', 'c3', 'u']);
    const rows = fold([text('t'), ...run(1, 24), text('u')]);
    expect(keys(rows)).toEqual(['t', 'fold:c1', 'u']);
    expect(rows[1]).toMatchObject({ kind: 'fold', open: false });
  });

  test('one that runs, failed or was stopped never folds, and parts the run', () => {
    for (const state of ['running', 'failed', 'stopped'] as const) {
      const rows = fold([...run(1, 4), call('odd', 'bash', state), ...run(5, 7)]);
      expect(keys(rows)).toEqual(['fold:c1', 'odd', 'c5', 'c6', 'c7']);
    }
  });

  test('a plan and questions stay in view', () => {
    for (const tool of ['plan', 'question'] as const) {
      expect(keys(fold([...run(1, 4), call('p', tool)]))).toEqual(['fold:c1', 'p']);
    }
  });

  test('open while one of its calls is: its line above them, each a row as before', () => {
    const rows = fold(run(1, 5), new Set(['c3']));
    expect(keys(rows)).toEqual(['fold:c1', 'c1', 'c2', 'c3', 'c4', 'c5']);
    expect(rows[0]).toMatchObject({ open: true });
    expect(rows[1]).toMatchObject({ kind: 'item', inFold: true });
  });

  test('the same row as it grows at its end and at its start', () => {
    const known = new Map<string, string>();
    expect(keys(fold(run(5, 9), NONE, known))).toEqual(['fold:c5']);
    expect(keys(fold(run(5, 12), NONE, known))).toEqual(['fold:c5']);
    expect(keys(fold([text('t'), ...run(1, 12)], NONE, known))).toEqual(['t', 'fold:c5']);
    // A run parted later: no two rows of one key.
    const parted = [...run(1, 4), text('u'), ...run(5, 8)];
    expect(new Set(keys(fold(parted, NONE, known))).size).toBe(3);
  });

  test('a call is found in its closed fold, and by itself when it is open', () => {
    const closed = fold(run(1, 4));
    expect(closed.findIndex((r) => rowHolds(r, 'c3'))).toBe(0);
    const open = fold(run(1, 4), new Set(['c1']));
    expect(open.findIndex((r) => rowHolds(r, 'c3'))).toBe(3);
    expect(closed.some((r) => rowHolds(r, 'c9'))).toBe(false);
  });

  test('opened and closed; the same set when nothing changes', () => {
    const one = withOpened(NONE, ['c1'], true);
    expect([...one]).toEqual(['c1']);
    expect(withOpened(one, ['c1'], true)).toBe(one);
    expect(withOpened(NONE, ['c1', 'c2'], false)).toBe(NONE);
    expect([...withOpened(one, ['c1', 'c2'], false)]).toEqual([]);
  });

  test('says how many of each kind, the most first', () => {
    const items = [
      ...['bash', 'read', 'read', 'edit', 'bash', 'read'].map((t, i) =>
        call(`k${i}`, t as ChatTool),
      ),
      call('s', 'search'),
    ].flatMap((r) => (r.kind === 'item' && r.item.kind === 'call' ? [r.item] : []));
    expect(foldWords(items)).toBe('3 reads, 2 commands, 1 edit, 1 search');
  });
});
