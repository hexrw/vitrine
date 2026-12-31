import { describe, expect, test } from 'bun:test';
import type { ContextPart, SessionContextParts } from '@shared/types';
import { compactedWords, mostWords, partAdvice, partRows } from './context-parts';

type Known = Extract<SessionContextParts, { known: true }>;
const read = (parts: ContextPart[], over: Partial<Known> = {}): Known => ({
  known: true,
  parts,
  total: 100_000,
  window: 200_000,
  split: true,
  at: 1,
  ...over,
});
const FULL = read([
  { key: 'system', tokens: 3_000 },
  { key: 'tools', tokens: 12_000 },
  { key: 'mcp', tokens: 9_000 },
  { key: 'skills', tokens: 900 },
  { key: 'messages', tokens: 26_000 },
  { key: 'results', tokens: 41_000 },
  { key: 'reserve', tokens: 33_000 },
  { key: 'free', tokens: 67_000 },
]);

describe('what fills the context', () => {
  test('each part with its tokens and its share of the window, in the order given', () => {
    const rows = partRows(FULL);
    expect(rows.map((r) => r.key)).toEqual(FULL.parts.map((p) => p.key));
    expect(rows.find((r) => r.key === 'results')).toMatchObject({
      name: 'Tool results',
      tokens: '41k',
      percent: '21%',
      share: 20.5,
    });
    expect(rows.find((r) => r.key === 'skills')?.percent).toBe('<1%');
  });

  test('messages say so when the tool results among them are not told apart', () => {
    const rows = partRows(read([{ key: 'messages', tokens: 50_000 }], { split: false }));
    expect(rows[0]?.name).toBe('Messages and tool results');
  });

  test('the largest three in words, never the room that is left', () => {
    expect(mostWords(partRows(FULL))).toBe(
      'Most of it: tool results 21%, messages 13%, built-in tools 6%.',
    );
    expect(mostWords(partRows(read([{ key: 'mcp', tokens: 20_000 }])))).toBe(
      'Most of it: MCP tools 10%.',
    );
    expect(mostWords(partRows(read([{ key: 'free', tokens: 200_000 }])))).toBeNull();
  });

  test('advice only past 15% of the window, about the larger one', () => {
    expect(partAdvice(partRows(FULL))).toBeNull();
    const at = (mcp: number, skills: number) =>
      partAdvice(
        partRows(
          read([
            { key: 'mcp', tokens: mcp },
            { key: 'skills', tokens: skills },
            { key: 'results', tokens: 90_000 },
          ]),
        ),
      );
    expect(at(30_000, 0)).toBeNull();
    expect(at(36_000, 0)).toStartWith('MCP tools take 18%');
    expect(at(32_000, 40_000)).toStartWith('Skills take 20%');
  });
});

test('how often it was compacted, and when last', () => {
  const now = 10 * 3_600_000;
  const lastAt = now - 2 * 3_600_000;
  expect(compactedWords({ count: 3, lastAt }, now)).toBe('Compacted 3 times, last 2 h ago');
  expect(compactedWords({ count: 1, lastAt }, now)).toBe('Compacted once, 2 h ago');
  expect(compactedWords({ count: 50, atLeast: true, lastAt }, now)).toBe(
    'Compacted at least 50 times, last 2 h ago',
  );
  expect(compactedWords(undefined, now)).toBeNull();
});
