import { describe, expect, test } from 'bun:test';
import type { ChatCallItem, ChatTool, ToolCallState } from '@shared/types';
import {
  foldCalls,
  foldFiles,
  foldTook,
  foldWords,
  lastCopied,
  rowHolds,
  withOpened,
} from './call-fold';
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
    const copied = run(1, 9).map((row) =>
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
  test('more than eight in a row are one line, eight stay as they are', () => {
    expect(keys(fold([text('t'), ...run(1, 8), text('u')]))).toEqual([
      't',
      ...keys(run(1, 8) as ReturnType<typeof foldCalls>),
      'u',
    ]);
    expect(keys(fold(run(1, 9)))).toEqual(['fold:c1']);
    const rows = fold([text('t'), ...run(1, 24), text('u')]);
    expect(keys(rows)).toEqual(['t', 'fold:c1', 'u']);
    expect(rows[1]).toMatchObject({ kind: 'fold', open: false });
  });

  test('one that runs, failed or was stopped never folds, and parts the run', () => {
    for (const state of ['running', 'failed', 'stopped'] as const) {
      const rows = fold([...run(1, 9), call('odd', 'bash', state), ...run(10, 12)]);
      expect(keys(rows)).toEqual(['fold:c1', 'odd', 'c10', 'c11', 'c12']);
    }
  });

  test('a plan and questions stay in view', () => {
    for (const tool of ['plan', 'question'] as const) {
      expect(keys(fold([...run(1, 9), call('p', tool)]))).toEqual(['fold:c1', 'p']);
    }
  });

  test('an edit stands open with its diff: it parts the run', () => {
    const edit = call('e', 'edit');
    const drawn = {
      ...edit,
      item: { ...(edit as { item: object }).item, diff: '@@ -1 +1 @@\n-a\n+b' },
    } as unknown as ChatRow;
    expect(keys(fold([...run(1, 9), drawn, ...run(10, 18)]))).toEqual(['fold:c1', 'e', 'fold:c10']);
    // Without one it is a line as any other.
    expect(keys(fold([...run(1, 8), edit]))).toEqual(['fold:c1']);
  });

  test('open while one of its calls is: its line above them, each a row as before', () => {
    const rows = fold(run(1, 9), new Set(['c3']));
    expect(keys(rows)).toEqual(['fold:c1', ...Array.from({ length: 9 }, (_, i) => `c${i + 1}`)]);
    expect(rows[0]).toMatchObject({ open: true });
    expect(rows[1]).toMatchObject({ kind: 'item', inFold: true });
  });

  test('the same row as it grows at its end and at its start', () => {
    const known = new Map<string, string>();
    expect(keys(fold(run(5, 13), NONE, known))).toEqual(['fold:c5']);
    expect(keys(fold(run(5, 22), NONE, known))).toEqual(['fold:c5']);
    expect(keys(fold([text('t'), ...run(1, 22)], NONE, known))).toEqual(['t', 'fold:c5']);
    // A run parted later: no two rows of one key.
    const parted = [...run(1, 9), text('u'), ...run(10, 18)];
    expect(new Set(keys(fold(parted, NONE, known))).size).toBe(3);
  });

  test('a call is found in its closed fold, and by itself when it is open', () => {
    const closed = fold(run(1, 9));
    expect(closed.findIndex((r) => rowHolds(r, 'c3'))).toBe(0);
    const open = fold(run(1, 9), new Set(['c1']));
    expect(open.findIndex((r) => rowHolds(r, 'c3'))).toBe(3);
    expect(closed.some((r) => rowHolds(r, 'c99'))).toBe(false);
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

  test('says how many files and how long, where there are any', () => {
    const made = (fields: Partial<ChatCallItem>) =>
      ({
        kind: 'call',
        state: 'done',
        target: null,
        at: null,
        endAt: null,
        ...fields,
      }) as ChatCallItem;
    const calls = [
      made({ tool: 'read', target: 'a.ts', at: 1000, endAt: 21_000 }),
      made({ tool: 'write', target: 'a.ts', at: 30_000, endAt: 31_000 }),
      made({ tool: 'read', target: 'b.ts', at: 40_000, endAt: 60_000 }),
      made({ tool: 'bash', target: 'ls' }),
    ];
    expect(foldFiles(calls)).toBe('2 files');
    expect(foldTook(calls)).toBe('41 s');
    expect(foldFiles([made({ tool: 'bash', target: 'ls' })])).toBeNull();
    expect(foldTook([made({ tool: 'bash', at: 5, endAt: 10 })])).toBeNull();
  });
});
