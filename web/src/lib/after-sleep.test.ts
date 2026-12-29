// The words of carrying on after the Mac slept (web/src/lib/after-sleep.ts): a typed one's line by
// cache and by who, a held one's words by its reason, and the chat's reading of the prompt.
import { describe, expect, test } from 'bun:test';
import type { CarryOnView } from '@shared/types';
import { carriedLine, carryOnLine, carryOnPrompt, heldLine } from './after-sleep';

const clock = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const STOPPED = new Date(2026, 2, 2, 4, 23).getTime();
const TYPED = new Date(2026, 2, 2, 9, 11).getTime();

const view = (over: Partial<CarryOnView> = {}): CarryOnView => ({
  id: 'c-0123456789abcdef',
  state: 'done',
  why: null,
  stoppedAt: STOPPED,
  at: TYPED,
  by: 'clock',
  cache: 'warm',
  tokens: 412_000,
  coldUsd: 3.3,
  ...over,
});

describe('a typed one', () => {
  test('says when and whether the cache was warm, or that the owner pressed it', () => {
    expect(carriedLine(view(), clock)).toBe('Carried on after the Mac slept, 09:11, cache warm');
    expect(carriedLine(view({ cache: 'gone' }), clock)).toBe(
      'Carried on after the Mac slept, 09:11, cache expired',
    );
    expect(carriedLine(view({ by: 'owner', cache: 'gone' }), clock)).toBe(
      'Carried on after the Mac slept, 09:11, by you',
    );
  });
});

describe('a held one', () => {
  const held = (over: Partial<CarryOnView>) =>
    view({ state: 'held', at: null, by: null, cache: null, ...over });

  test('its cache expired: what carrying on reads and costs', () => {
    expect(heldLine(held({ why: 'cache-gone' }), clock)).toBe(
      'Stopped when the Mac slept at 04:23. Its cache has expired: carrying on reads about 412k tokens again, about $3.30 at list price.',
    );
    expect(carryOnLine(held({ why: 'cache-gone', tokens: null, coldUsd: null }), clock)).toBe(
      'Stopped when the Mac slept at 04:23. Its cache has expired: carrying on reads its whole context again at full price.',
    );
  });

  test('over the wake-up’s spend, the third in a day, scheduling off', () => {
    expect(heldLine(held({ why: 'wake-spend', tokens: 900_000, coldUsd: 7.2 }), clock)).toBe(
      'Stopped when the Mac slept at 04:23. Carrying on reads about 900k tokens again, about $7.20 at list price, more than a wake-up may spend (Settings, Scheduling).',
    );
    expect(heldLine(held({ why: 'carry-ons' }), clock)).toBe(
      'Stopped when the Mac slept at 04:23. Vitrine carried it on 3 times in the last 24 hours, the most it does by itself.',
    );
    expect(heldLine(held({ why: 'off' }), clock)).toBe(
      'Stopped when the Mac slept at 04:23. Scheduling is turned off (Settings, Scheduling).',
    );
    expect(heldLine(held({ why: 'something-new' }), clock)).toBe(
      'Stopped when the Mac slept at 04:23.',
    );
  });
});

describe('the prompt in the chat', () => {
  test('a carry-on’s prompt is read for Vitrine’s, its marker taken off', () => {
    expect(
      carryOnPrompt(
        '[Vitrine · the Mac slept mid-response at 04:23 · carrying on] Carry on from where you stopped.',
      ),
    ).toEqual({ at: '04:23', note: 'Carry on from where you stopped.' });
    expect(
      carryOnPrompt('[Vitrine · the computer slept mid-response at 04:23 · carrying on] Carry on.'),
    ).toEqual({ at: '04:23', note: 'Carry on.' });
  });

  test('the owner’s words and a wake-up’s are not', () => {
    expect(carryOnPrompt('Carry on from where you stopped.')).toBeNull();
    expect(
      carryOnPrompt('[Vitrine wake-up w-3f2a9c1d · asked by this session at 12:02 · due 14:02] x'),
    ).toBeNull();
    expect(carryOnPrompt('see [Vitrine · the Mac slept mid-response at 04:23 · carrying on]')).toBe(
      null,
    );
  });
});
