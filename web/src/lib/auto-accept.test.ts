import { describe, expect, test } from 'bun:test';
import { acceptedEntries } from './auto-accept';
import { interleave } from './self-compact';

describe('accepted by itself, in the Activity', () => {
  test('each automatic answer is a line: what was accepted and by which rule', () => {
    const entries = acceptedEntries([
      { at: 30, tool: 'Edit', target: 'src/cart.ts', rule: 'edits' },
      { at: 10, tool: 'Bash', target: 'bun test', rule: 'commands' },
    ]);
    expect(entries.map((e) => [e.kind, e.title, e.detail])).toEqual([
      ['accepted', 'Accepted by itself', 'Edited src/cart.ts · file edits'],
      ['accepted', 'Accepted by itself', 'Ran bun test · commands'],
    ]);
    expect(acceptedEntries(undefined)).toEqual([]);
    // Among the calls by time, newest first.
    const rows = interleave([{ at: 20 }], (n) => n.at, entries);
    expect(rows.map((r) => (r.entry ? r.entry.at : r.node?.at))).toEqual([30, 20, 10]);
  });
});
