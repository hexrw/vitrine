import { describe, expect, test } from 'bun:test';
import { CardSends } from './sends';

/** A post that is answered when the test says so. */
function slow() {
  const ids: string[] = [];
  const ends: { ok: () => void; fail: (why: string) => void }[] = [];
  const post = (id: string) => {
    ids.push(id);
    return new Promise<void>((resolve, reject) => {
      ends.push({ ok: resolve, fail: (why) => reject(new Error(why)) });
    });
  };
  return { ids, ends, post };
}

describe('a message from a card', () => {
  test('pressed twice while it is on its way goes once, and both hear what became of it', async () => {
    const sends = new CardSends();
    const { ids, ends, post } = slow();
    const [a, b] = [sends.send('s', 'Go on', post), sends.send('s', ' Go  on ', post)];
    expect([ids.length, sends.going('s'), sends.going('other')]).toEqual([1, true, false]);
    ends[0]?.ok();
    expect(await Promise.all([a, b])).toEqual([null, null]);
    expect(sends.going('s')).toBe(false);
  });

  test('keeps its id until it arrived: where only the answer was lost it is typed once', async () => {
    const sends = new CardSends();
    const { ids, ends, post } = slow();
    const first = sends.send('s', 'Go on', post);
    ends[0]?.fail('the connection broke');
    expect((await first)?.message).toBe('the connection broke');
    const again = sends.send('s', 'Go on', post);
    ends[1]?.ok();
    await again;
    const later = sends.send('s', 'Go on', post);
    const other = sends.send('t', 'Go on', post);
    expect(ids[1]).toBe(ids[0] as string);
    expect(new Set(ids).size).toBe(3);
    for (const end of ends) end.ok();
    await Promise.all([later, other]);
  });

  test('what went lately is known to an interrupt, and no longer once it came back', async () => {
    const sends = new CardSends();
    let now = 1_000_000;
    const post = async () => {};
    await sends.send('s', 'Old', post, () => now);
    now += 16 * 60_000;
    await sends.send('s', 'One', post, () => now);
    await sends.send('s', 'Two', post, () => now);
    expect(sends.lately('s', now).map((s) => s.text)).toEqual(['One', 'Two']);
    sends.cameBack('s', sends.lately('s', now).slice(1));
    expect(sends.lately('s', now).map((s) => s.text)).toEqual(['One']);
  });

  test('says when something begins and ends, for who shows it', async () => {
    const sends = new CardSends();
    const seen: boolean[] = [];
    const stop = sends.follow(() => seen.push(sends.going('s')));
    await sends.send('s', 'Go on', async () => {});
    stop();
    await sends.send('s', 'And on', async () => {});
    expect(seen).toEqual([true, false]);
  });
});
