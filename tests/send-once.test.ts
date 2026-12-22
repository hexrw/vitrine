// A prompt typed once per press (src/server/send-once.ts): the same one-time id twice types once
// and answers the same; another id or another session types again; no id types every time; a
// failure forgets the id; ids older than the window and past the cap are forgotten.
import { describe, expect, test } from 'bun:test';
import { SEND_ONCE_MS, SendOnce } from '../src/server/send-once.ts';

/** A fake session that counts what it was typed and answers with the count. */
function typist() {
  const typed: string[] = [];
  return {
    typed,
    send: (text: string) => () => {
      typed.push(text);
      return Promise.resolve({ n: typed.length, text });
    },
  };
}

describe('one press, typed once', () => {
  test('the same id twice: typed once, the second gets the first answer', async () => {
    const once = new SendOnce<{ n: number; text: string }>();
    const t = typist();
    const first = await once.run('h1', 'id-1', t.send('Tidy the shop notes'));
    const second = await once.run('h1', 'id-1', t.send('Tidy the shop notes'));
    expect(t.typed).toEqual(['Tidy the shop notes']);
    expect(second).toBe(first);
  });

  test('the second request while the first still types: typed once, the same answer', async () => {
    const once = new SendOnce<string>();
    let typed = 0;
    let answer: (v: string) => void = () => {};
    const slow = () => {
      typed++;
      return new Promise<string>((res) => {
        answer = res;
      });
    };
    const a = once.run('h1', 'id-1', slow);
    const b = once.run('h1', 'id-1', slow);
    expect(typed).toBe(1);
    answer('typed');
    expect(await Promise.all([a, b])).toEqual(['typed', 'typed']);
  });

  test('another id, or the same id for another session: typed again', async () => {
    const once = new SendOnce<{ n: number; text: string }>();
    const t = typist();
    await once.run('h1', 'id-1', t.send('one'));
    await once.run('h1', 'id-2', t.send('one'));
    await once.run('h2', 'id-1', t.send('one'));
    expect(t.typed).toEqual(['one', 'one', 'one']);
  });

  test('no id (an older page): typed every time, nothing kept', async () => {
    const once = new SendOnce<{ n: number; text: string }>();
    const t = typist();
    await once.run('h1', null, t.send('one'));
    await once.run('h1', undefined, t.send('one'));
    await once.run('h1', '', t.send('one'));
    expect(t.typed).toEqual(['one', 'one', 'one']);
    expect(once.size).toBe(0);
  });

  test('a failed send forgets its id: the same press may go again', async () => {
    const once = new SendOnce<string>();
    let tries = 0;
    const failing = () => {
      tries++;
      return Promise.reject(new Error('This session runs in another terminal.'));
    };
    await expect(once.run('h1', 'id-1', failing)).rejects.toThrow('another terminal');
    await Promise.resolve();
    expect(once.size).toBe(0);
    expect(await once.run('h1', 'id-1', () => Promise.resolve('typed'))).toBe('typed');
    expect(tries).toBe(1);
  });

  test('after 10 minutes the id is forgotten', async () => {
    let now = 1_000_000;
    const once = new SendOnce<{ n: number; text: string }>({ now: () => now });
    const t = typist();
    await once.run('h1', 'id-1', t.send('one'));
    now += SEND_ONCE_MS - 1;
    await once.run('h1', 'id-1', t.send('one'));
    expect(t.typed).toHaveLength(1);
    now += 2;
    await once.run('h1', 'id-1', t.send('one'));
    expect(t.typed).toHaveLength(2);
  });

  test('bounded: past the cap the oldest ids go first', async () => {
    const once = new SendOnce<{ n: number; text: string }>({ max: 3 });
    const t = typist();
    for (const id of ['a', 'b', 'c', 'd']) await once.run('h1', id, t.send(id));
    expect(once.size).toBe(3);
    // The newest are still kept; the oldest was dropped and types again.
    await once.run('h1', 'd', t.send('d'));
    expect(t.typed).toEqual(['a', 'b', 'c', 'd']);
    await once.run('h1', 'a', t.send('a'));
    expect(t.typed).toEqual(['a', 'b', 'c', 'd', 'a']);
    expect(once.size).toBe(3);
  });
});
