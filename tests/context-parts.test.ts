// Claude Code's own answer about its context, as the page draws it (src/core/context-parts.ts).
import { describe, expect, test } from 'bun:test';
import { contextParts } from '../src/core/context-parts.ts';

const row = (id: string, tokens: number, kind = 'used', name = id) => ({
  id,
  name,
  tokens,
  color: 'x',
  kind,
});
const ANSWER = {
  categories: [
    row('system_prompt', 3_000),
    row('system_tools', 12_000),
    row('mcp_tools', 8_000),
    row('mcp_instructions', 1_000),
    row('mcp_tools_deferred', 90_000, 'deferred'),
    row('custom_agents', 500),
    row('memory_files', 6_000),
    row('skills', 2_500),
    row('messages', 67_000),
    row('autocompact_buffer', 33_000, 'buffer'),
    row('free_space', 67_000, 'free'),
  ],
  totalTokens: 100_000,
  maxTokens: 200_000,
  rawMaxTokens: 200_000,
  messageBreakdown: { toolCallTokens: 5_000, toolResultTokens: 41_000 },
};
const parts = (answer: unknown) =>
  Object.fromEntries((contextParts(answer)?.parts ?? []).map((p) => [p.key, p.tokens]));

describe('what fills the context', () => {
  test('each part once, tool results out of the messages, what is not loaded left out', () => {
    expect(contextParts(ANSWER)).toEqual({
      parts: [
        { key: 'system', tokens: 3_000 },
        { key: 'tools', tokens: 12_000 },
        { key: 'mcp', tokens: 9_000 },
        { key: 'agents', tokens: 500 },
        { key: 'skills', tokens: 2_500 },
        { key: 'memory', tokens: 6_000 },
        { key: 'messages', tokens: 26_000 },
        { key: 'results', tokens: 41_000 },
        { key: 'reserve', tokens: 33_000 },
        { key: 'free', tokens: 67_000 },
      ],
      total: 100_000,
      window: 200_000,
      split: true,
    });
  });

  test('without the split the messages stay whole, and it says so', () => {
    const { messageBreakdown: _none, ...answer } = ANSWER;
    expect(contextParts(answer)?.split).toBe(false);
    expect(parts(answer)).toMatchObject({ messages: 67_000 });
    expect(parts(answer).results).toBeUndefined();
  });

  test('parts over the total come off the messages; what is left out of them is other', () => {
    expect(parts({ ...ANSWER, totalTokens: 90_000 })).toMatchObject({
      messages: 16_000,
      results: 41_000,
    });
    expect(parts({ ...ANSWER, totalTokens: 104_000 })).toMatchObject({ other: 4_000 });
    // Never below nothing.
    const small = parts({ ...ANSWER, totalTokens: 1_000 });
    expect(small.messages).toBeUndefined();
    expect(small.results).toBeUndefined();
  });

  test('a row nobody knows is other; one without an id goes by its name', () => {
    const answer = {
      categories: [
        { name: 'System prompt', tokens: 3_000, color: 'x' },
        { name: 'MCP tools (deferred)', tokens: 50_000, color: 'x' },
        { name: 'Custom agents', tokens: 200, color: 'x' },
        { name: 'Something new', tokens: 700, color: 'x' },
        { name: 'Messages', tokens: 10_000, color: 'x' },
      ],
      totalTokens: 13_900,
      maxTokens: 200_000,
    };
    expect(parts(answer)).toEqual({
      system: 3_000,
      agents: 200,
      messages: 10_000,
      other: 700,
      free: 186_100,
    });
  });

  test('an answer that says nothing is none', () => {
    for (const nothing of [
      null,
      'x',
      {},
      { categories: 4 },
      { categories: [], maxTokens: 200_000 },
    ])
      expect(contextParts(nothing)).toBeNull();
    expect(contextParts({ categories: [row('messages', 10)], totalTokens: 10 })).toBeNull();
  });
});
