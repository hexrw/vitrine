import { describe, expect, test } from 'bun:test';
import type { CacheStatus, ChatItem } from '@shared/types';
import {
  branchCost,
  branchEnd,
  branchPoint,
  firstWords,
  messageMenu,
  type RewindOf,
  restoreCount,
  rewindCost,
} from './branch';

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

describe('Rewind to before this and Restore files', () => {
  const runs = (over: Partial<RewindOf> = {}): RewindOf => ({
    state: 'running',
    status: 'idle',
    backing: 'terminal',
    ...over,
  });
  const why = (item: ChatItem, hosted: RewindOf | null, daemon = true, restoresFiles = false) =>
    Object.fromEntries(
      messageMenu(item, { daemon, hosted, restoresFiles })
        .filter((e) => e.id === 'rewindHere' || e.id === 'restoreFiles')
        .map((e) => [e.id, e.disabled ?? null]),
    );

  test('on the owner’s prompts of a session Vitrine runs, and nowhere else', () => {
    expect(why(prompt(), runs())).toEqual({ rewindHere: null, restoreFiles: null });
    expect(why(prompt(), null)).toEqual({});
    expect(why(reply(), runs())).toEqual({});
    const sent = prompt({ sentBy: { by: 'session', sessionId: 's9', title: 'Other' } });
    expect(why(sent, runs())).toEqual({});
    // A line without an id cannot be named to a copy.
    expect(why(prompt({ id: 'p120:0' }), runs())).toEqual({ restoreFiles: null });
  });

  test('why not now', () => {
    const working = 'Claude is working: once it has finished';
    expect(why(prompt(), runs({ status: 'busy' }))).toEqual({
      rewindHere: working,
      restoreFiles: working,
    });
    // Asleep it wakes in the copy; Claude Code's menu needs a terminal that runs.
    expect(why(prompt(), runs({ state: 'sleeping', status: null }))).toEqual({
      rewindHere: null,
      restoreFiles: 'The session is asleep: wake it first',
    });
    expect(why(prompt(), runs(), false).rewindHere).toBe('The session daemon is not running');
  });

  test('without a terminal the session is asked, once its daemon can', () => {
    const sdk = (over: Partial<RewindOf> = {}) => runs({ backing: 'chat', ...over });
    expect(why(prompt(), sdk(), true, true)).toEqual({ rewindHere: null, restoreFiles: null });
    expect(why(prompt(), sdk())).toEqual({
      rewindHere: null,
      restoreFiles: 'After a restart of the session daemon, which is older than this',
    });
    expect(why(prompt(), sdk({ status: 'busy' }), true, true).restoreFiles).toBe(
      'Claude is working: once it has finished',
    );
    expect(why(prompt(), sdk({ state: 'sleeping', status: null }), true, true).restoreFiles).toBe(
      'The session is asleep: wake it first',
    );
    // Its files are asked for by the prompt's id: one without is not offered.
    expect(why(prompt({ id: 'p120:0' }), sdk(), true, true)).toEqual({});
  });

  test('what goes back is counted in words', () => {
    expect(restoreCount({ count: 1, insertions: 1, deletions: 0 })).toBe(
      '1 file: 1 line comes back, 0 go',
    );
    expect(restoreCount({ count: 3, insertions: 12, deletions: 1 })).toBe(
      '3 files: 12 lines come back, 1 goes',
    );
  });
});

describe('what the dialog says', () => {
  const NOW = 10_000_000;
  const cache = (expiresAt: number): CacheStatus =>
    ({ at: 0, lifetimeMs: 3_600_000, expiresAt, tokens: 400_000 }) as unknown as CacheStatus;
  const context = { tokens: 412_000, window: 1_000_000, at: 1 };

  test('a rewind says its cost once the cache is gone, unless asking is off', () => {
    const cold = { cache: cache(NOW - 1), context };
    expect(rewindCost(cold, NOW)).toContain('prompt cache is gone');
    expect(rewindCost({ cache: cache(NOW + 60_000), context }, NOW)).toBeNull();
    expect(rewindCost(cold, NOW, { on: false, overTokens: 1 })).toBeNull();
  });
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
