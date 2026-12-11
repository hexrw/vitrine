// Drawn lines against the transcript's blocks (src/shared/chat.ts): a message shows until the
// transcript holds its text, never twice; one drawn after the transcript has it (a hook late)
// never shows; one with a batch missed is matched by its end; one the transcript never gets goes
// once Claude has been idle a while; older transcript text with the same words does not count.
import { describe, expect, test } from 'bun:test';
import { STALE_MS, unlanded } from '../src/shared/chat.ts';
import type { ChatItem, ChatLiveMessage, ChatTextItem } from '../src/shared/types.ts';

const T = Date.UTC(2026, 11, 11, 10, 0);
const msg = (text: string, extra: Partial<ChatLiveMessage> = {}): ChatLiveMessage => ({
  id: 'm1',
  turnId: 't1',
  text,
  final: false,
  at: T,
  ...extra,
});
const block = (text: string, at = T + 500): ChatTextItem => ({
  kind: 'text',
  id: `x-${text.length}-${at}`,
  pos: 1,
  sub: 1,
  at,
  text,
  messageId: 'msg_1',
});
const prompt: ChatItem = {
  kind: 'prompt',
  id: 'p',
  pos: 0,
  sub: 0,
  at: T - 1000,
  text: 'Write about bread',
  command: null,
  queued: false,
  images: 0,
};

const FIVE = [
  'Bread is old.',
  'It rises with yeast.',
  'Crust forms in the oven.',
  'Rye is dense.',
  'Toast is bread twice.',
].join('\n\n');

describe('unlanded', () => {
  test('a message being drawn shows until the transcript holds it, then never twice', () => {
    const drawing = msg('Bread is old.\n\nIt rises with yeast.\n\n');
    expect(unlanded([drawing], [prompt], { now: T, busy: true })).toEqual([drawing]);
    const done = msg(FIVE, { final: true });
    expect(unlanded([done], [prompt], { now: T, busy: true })).toEqual([done]);
    // The transcript's block arrives: the drawn copy goes in the same render.
    expect(unlanded([done], [prompt, block(FIVE)], { now: T, busy: true })).toEqual([]);
    // White space drawn differently (a final batch without its newline) still matches.
    expect(
      unlanded([msg(`${FIVE}\n`, { final: true })], [prompt, block(` ${FIVE}`)], {
        now: T,
        busy: true,
      }),
    ).toEqual([]);
  });

  test('a hook late: drawn after the transcript already has the text', () => {
    const late = msg('Bread is old.\n\n', { at: T + 2000 });
    expect(
      unlanded([late], [prompt, block(FIVE, T + 1500)], { now: T + 2000, busy: true }),
    ).toEqual([]);
  });

  test('a batch missed: matched by its end; otherwise kept until idle a while', () => {
    const gap = msg('Bread is old.\n\nToast is bread twice.', { final: true, cut: true, tail: 15 });
    expect(unlanded([gap], [prompt, block(FIVE)], { now: T, busy: true })).toEqual([]);
    const lost = msg('An answer cut by Esc', { final: false });
    expect(unlanded([lost], [prompt], { now: T + 1000, busy: false })).toEqual([lost]);
    expect(unlanded([lost], [prompt], { now: T + STALE_MS + 1, busy: false })).toEqual([]);
    expect(unlanded([lost], [prompt], { now: T + STALE_MS + 1, busy: true })).toEqual([lost]);
  });

  test('the same words written long before do not count', () => {
    const again = msg('Done.', { final: true, at: T });
    expect(unlanded([again], [block('Done.', T - 10 * 60_000)], { now: T, busy: true })).toEqual([
      again,
    ]);
    expect(
      unlanded([again], [block('Done.', T - 10 * 60_000), block('Done.', T + 100)], {
        now: T,
        busy: true,
      }),
    ).toEqual([]);
  });

  test('several messages of one turn land one by one', () => {
    const first = msg('Looking at the cart.', { id: 'a', final: true, at: T });
    const second = msg('The tax is added.', { id: 'b', final: false, at: T + 4000 });
    expect(
      unlanded([first, second], [prompt, block('Looking at the cart.', T + 200)], {
        now: T + 4000,
        busy: true,
      }),
    ).toEqual([second]);
  });
});
