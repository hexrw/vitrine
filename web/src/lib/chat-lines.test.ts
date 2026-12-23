import { describe, expect, test } from 'bun:test';
import type { ChatLiveLine, ChatNoteItem } from '@shared/types';
import { SAME_EVENT_MS, withLines } from './chat-lines';
import type { ChatRow } from './conversation';

const T = 1_800_000_000_000;
const said = (id: string, at: number | null): ChatRow => ({
  kind: 'item',
  key: id,
  item: { kind: 'text', id, pos: 1, sub: 0, at, text: id, messageId: null },
});
const note = (kind: ChatNoteItem['note'], at: number): ChatRow => ({
  kind: 'item',
  key: `n-${kind}`,
  item: { kind: 'note', id: `n-${kind}`, pos: 1, sub: 0, at, note: kind, value: null },
});
const line = (id: string, at: number, over: Partial<ChatLiveLine> = {}): ChatLiveLine => ({
  id,
  level: 'error',
  about: 'result',
  code: null,
  text: `Line ${id}`,
  at,
  ...over,
});
const keys = (rows: readonly ChatRow[]) => rows.map((r) => r.key);

describe('the lines of a session through the Agent SDK', () => {
  test('none for a session in a terminal: the rows as they were', () => {
    const rows = [said('a', T), said('b', T + 10)];
    expect(withLines(rows, undefined)).toEqual(rows);
    expect(withLines(rows, null)).toEqual(rows);
    expect(withLines(rows, [])).toEqual(rows);
  });

  test('each where it was said, in order; a row with no time moves none', () => {
    const rows = [said('a', T), said('b', null), said('c', T + 100)];
    expect(
      keys(withLines(rows, [line('1', T + 50), line('2', T + 60), line('3', T + 200)])),
    ).toEqual(['a', 'line:1', 'line:2', 'b', 'c', 'line:3']);
    expect(keys(withLines([], [line('1', T)]))).toEqual(['line:1']);
    expect(keys(withLines(rows, [line('0', T - 5)]))).toEqual(['line:0', 'a', 'b', 'c']);
  });

  test('after the message that waits or is being written', () => {
    const live: ChatRow = {
      kind: 'live',
      key: 'live:m',
      message: { id: 'm', turnId: null, text: 'Half a rep', final: false, at: T + 20 },
    };
    const sent: ChatRow = {
      kind: 'sent',
      key: 'sent:1',
      sent: { id: 1, text: 'Go', at: T, queued: false, state: 'sent' },
    };
    expect(keys(withLines([sent, live], [line('1', T + 30)]))).toEqual([
      'sent:1',
      'live:m',
      'line:1',
    ]);
  });

  test('an interrupt and a compaction the transcript notes itself are said once', () => {
    const interrupted = line('i', T, { level: 'info', text: 'The turn was interrupted' });
    const compacted = line('c', T, { level: 'info', about: 'compact' });
    expect(keys(withLines([note('interrupt', T + 900)], [interrupted]))).toEqual(['n-interrupt']);
    expect(keys(withLines([note('compact', T - 900)], [compacted]))).toEqual(['n-compact']);
    // Another one, long before, is not this one.
    const before = T - SAME_EVENT_MS - 1;
    expect(withLines([note('interrupt', before)], [interrupted])).toHaveLength(2);
    expect(withLines([note('compact', T)], [interrupted])).toHaveLength(2);
    // An error is never the transcript's note.
    expect(withLines([note('interrupt', T)], [line('e', T)])).toHaveLength(2);
  });
});
