import { describe, expect, test } from 'bun:test';
import type { CacheStatus, ChatItem } from '@shared/types';
import { branchCost, branchEnd, branchPoint, firstWords, messageMenu } from './branch';

const prompt = (over: Record<string, unknown> = {}): ChatItem =>
  ({
    kind: 'prompt',
    id: '0c9d1f7e-1111-4000-8000-000000000001:0',
    pos: 0,
    sub: 0,
    at: 1,
    text: 'Make the cart\n round prices',
    command: null,
    queued: false,
    images: 0,
    ...over,
  }) as ChatItem;
const reply = (over: Record<string, unknown> = {}): ChatItem =>
  ({
    kind: 'text',
    id: '0c9d1f7e-1111-4000-8000-000000000002:1',
    pos: 9,
    sub: 1,
    at: 2,
    text: 'Rounded.',
    messageId: 'm1',
    ...over,
  }) as ChatItem;
const note = { kind: 'note', id: 'x:0', pos: 1, sub: 0, at: 1 } as unknown as ChatItem;

describe('where a copy can end', () => {
  test('at a prompt or a reply, by its line in the transcript, with its first words', () => {
    expect(branchPoint(prompt())).toEqual({
      at: '0c9d1f7e-1111-4000-8000-000000000001',
      words: 'Make the cart round prices',
    });
    expect(branchPoint(reply())?.at).toBe('0c9d1f7e-1111-4000-8000-000000000002');
    expect(branchPoint(prompt({ text: '', images: 1 }))?.words).toBe('a message with images');
  });

  test('at no other line, and at none without an id of its own', () => {
    expect(branchPoint(note)).toBeNull();
    expect(branchPoint(reply({ id: 'p2048:0' }))).toBeNull();
  });

  test('long words are cut', () => {
    expect(firstWords('a'.repeat(200))).toHaveLength(80);
    expect(firstWords(' short ')).toBe('short');
  });

  test('its first words carry no Markdown marks', () => {
    expect(
      firstWords('- The **total** is `rounded`\n- [x] and [tested](https://example.com)'),
    ).toBe('The total is rounded and tested');
    expect(firstWords('## What changed\n\n1. The cart')).toBe('What changed The cart');
    expect(firstWords('> quoted\n\n---\n\nand said')).toBe('quoted and said');
    expect(firstWords('```ts\nconst a = 1;\n```')).toBe('const a = 1;');
    // What only looks like a mark stays.
    expect(firstWords('3 - 2 = 1, a_b and 2 * 3')).toBe('3 - 2 = 1, a_b and 2 * 3');
  });
});

describe('a message’s menu', () => {
  const ids = (item: ChatItem, daemon = true) =>
    messageMenu(item, { daemon }).map((e) => [e.id, e.disabled ?? null]);

  test('Branch from here and its text, on a prompt and on a reply', () => {
    for (const item of [prompt(), reply()]) {
      expect(ids(item)).toEqual([
        ['branchHere', null],
        ['copyText', null],
      ]);
    }
    expect(messageMenu(reply(), { daemon: true })[0]?.label).toBe('Branch from here');
  });

  test('nothing for what is no message; why not without the daemon', () => {
    expect(ids(note)).toEqual([]);
    expect(ids(prompt({ text: '', images: 1 })).map(([id]) => id)).toEqual(['branchHere']);
    expect(ids(reply(), false)[0]).toEqual(['branchHere', 'The session daemon is not running']);
  });
});

describe('what the dialog says', () => {
  const NOW = 10_000_000;
  const cache = (expiresAt: number): CacheStatus =>
    ({ at: 0, lifetimeMs: 3_600_000, expiresAt, tokens: 400_000 }) as unknown as CacheStatus;
  const context = { tokens: 412_000, window: 1_000_000, at: 1 };
  const point = { at: 'a-1', words: 'Rounded.' };

  test('where the copy ends: a message, the last finished reply of one that works, else nothing', () => {
    expect(branchEnd({ status: 'idle' }, point)).toBe('Up to: Rounded.');
    expect(branchEnd({ status: 'busy' }, null)).toContain('last finished reply');
    expect(branchEnd({ status: 'waiting' }, null)).toContain('last finished reply');
    expect(branchEnd({ status: 'idle' }, null)).toBeNull();
    expect(branchEnd(null, null)).toBeNull();
  });

  test('what it costs: nothing while the cache lives, all of it once it is gone', () => {
    expect(branchCost({ cache: cache(NOW + 1), context }, null, NOW)).toBeNull();
    expect(branchCost({ cache: cache(NOW - 1), context }, null, NOW)).toMatch(
      /^Cache expired: all .+ tokens will be read again\.$/,
    );
    // Nothing says: no line.
    expect(branchCost({ cache: null, context }, null, NOW)).toBeNull();
    expect(branchCost(null, null, NOW)).toBeNull();
  });

  test('from an earlier message it may cost whatever the cache says; off, it says nothing', () => {
    expect(branchCost({ cache: cache(NOW + 1), context }, point, NOW)).toContain('up to it');
    const off = { on: false, overTokens: 1 };
    expect(branchCost({ cache: cache(NOW - 1), context }, null, NOW, off)).toBeNull();
    expect(branchCost(null, point, NOW, off)).toBeNull();
  });
});
