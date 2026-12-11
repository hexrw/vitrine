// The session daemon's wake queue (src/daemon/wake-queue.ts): one start at a time, in order, with
// a gap after each, a wake for a session already waiting or starting joined rather than doubled,
// and the places each session hears.
import { describe, expect, test } from 'bun:test';
import { WakeQueue } from '../src/daemon/wake-queue.ts';

/** A start that ends when the test says so. */
function gate() {
  let open!: () => void;
  const done = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, done };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('WakeQueue', () => {
  test('serves one start at a time, in the order asked', async () => {
    const q = new WakeQueue<string>({ gapMs: 0 });
    const log: string[] = [];
    const gates = { a: gate(), b: gate(), c: gate() };
    const start = (id: 'a' | 'b' | 'c') => async () => {
      log.push(`start ${id}`);
      await gates[id].done;
      log.push(`end ${id}`);
      return id;
    };
    const a = q.enqueue('a', start('a'));
    const b = q.enqueue('b', start('b'));
    const c = q.enqueue('c', start('c'));
    await tick();
    expect(log).toEqual(['start a']);
    expect([q.ahead('a'), q.ahead('b'), q.ahead('c')]).toEqual([0, 1, 2]);
    gates.c.open();
    gates.b.open();
    await tick();
    expect(log).toEqual(['start a']);
    gates.a.open();
    expect(await Promise.all([a, b, c])).toEqual(['a', 'b', 'c']);
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
    expect(q.ahead('a')).toBeNull();
    expect(q.ids).toEqual([]);
  });

  test('a wake for a session already waiting or starting is not doubled', async () => {
    const q = new WakeQueue<number>({ gapMs: 0 });
    let runs = 0;
    const g = gate();
    const run = async () => {
      runs++;
      await g.done;
      return runs;
    };
    const first = q.enqueue('a', run);
    const other = q.enqueue('b', async () => 0);
    const again = q.enqueue('a', run);
    const third = q.enqueue('b', async () => 99);
    expect(q.ids).toEqual(['a', 'b']);
    g.open();
    expect(await first).toBe(1);
    expect(await again).toBe(1);
    expect(await other).toBe(0);
    expect(await third).toBe(0);
    expect(runs).toBe(1);
  });

  test('waits the gap after one start ends before the next', async () => {
    let now = 1000;
    const slept: number[] = [];
    const q = new WakeQueue<void>({
      gapMs: 2000,
      now: () => now,
      sleep: async (ms) => {
        slept.push(ms);
        now += ms;
      },
    });
    await Promise.all([
      q.enqueue('a', async () => {
        now += 500;
      }),
      q.enqueue('b', async () => {}),
    ]);
    // a starts at once; b waits the whole gap after a ended.
    expect(slept).toEqual([2000]);
    now += 10_000;
    await q.enqueue('c', async () => {});
    // Long after the last start: no wait.
    expect(slept).toEqual([2000]);
  });

  test('a start that fails is answered with its error, and the next still runs', async () => {
    const q = new WakeQueue<string>({ gapMs: 0 });
    const bad = q.enqueue('a', async () => {
      throw new Error('the folder is gone');
    });
    const good = q.enqueue('b', async () => 'b');
    await expect(bad).rejects.toThrow('the folder is gone');
    expect(await good).toBe('b');
  });

  test('tells each session when its place changes', async () => {
    const heard: string[][] = [];
    const q = new WakeQueue<void>({ gapMs: 0, onChange: (ids) => heard.push([...ids]) });
    const g = gate();
    const a = q.enqueue('a', () => g.done);
    const b = q.enqueue('b', async () => {});
    await tick();
    g.open();
    await Promise.all([a, b]);
    // Each joined, a started, a ended (b moved up), b ended.
    expect(heard).toContainEqual(['a']);
    expect(heard).toContainEqual(['b']);
    expect(heard).toContainEqual(['a', 'b']);
    expect(heard.at(-1)).toEqual(['b']);
  });

  test('close refuses what still waits; the one starting finishes', async () => {
    const q = new WakeQueue<string>({ gapMs: 0 });
    const g = gate();
    const a = q.enqueue('a', async () => {
      await g.done;
      return 'a';
    });
    const b = q.enqueue('b', async () => 'b');
    await tick();
    q.close(new Error('the daemon is stopping'));
    await expect(b).rejects.toThrow('the daemon is stopping');
    await expect(q.enqueue('c', async () => 'c')).rejects.toThrow('the daemon is stopping');
    g.open();
    expect(await a).toBe('a');
  });
});
