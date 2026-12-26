import { describe, expect, test } from 'bun:test';
import { CLOSED, KeptStream, quietLimit, retryWait } from './event-stream';

const CONNECTING = 0;

/** A page's stream on a fake source and a fake clock. */
function setup(letIn: () => Promise<boolean> = () => Promise.resolve(true), watched = false) {
  const clock = { now: 1000 };
  const sources: {
    readyState: number;
    closed: boolean;
    opened: () => void;
    failed: () => void;
    beat: (ms: number) => void;
  }[] = [];
  const waits: { ms: number; run: () => void; off: boolean }[] = [];
  const said: string[] = [];
  const stream = new KeptStream({
    connect: (opened, failed, beat) => {
      const source = {
        readyState: CONNECTING,
        closed: false,
        opened,
        failed,
        beat,
        close() {
          source.closed = true;
          source.readyState = CLOSED;
        },
      };
      sources.push(source);
      return source;
    },
    letIn,
    watched: () => watched,
    now: () => clock.now,
    onOpen: (again) => said.push(again ? 'open again' : 'open'),
    onLost: () => said.push('lost'),
    onRefused: () => said.push('refused'),
    after: (ms, run) => {
      const wait = { ms, run, off: false };
      waits.push(wait);
      return () => {
        wait.off = true;
      };
    },
  });
  /** The last source fails: `closed` as after an error status, else as after a dropped line. */
  const fail = async (closed: boolean) => {
    const last = sources.at(-1);
    if (!last) throw new Error('no source');
    if (closed) last.readyState = CLOSED;
    last.failed();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const elapse = () => {
    const last = waits.at(-1);
    if (last && !last.off) last.run();
  };
  /** Time passes until the last wait ends, `late` more than it asked for. */
  const pass = async (late = 0) => {
    clock.now += (waits.at(-1)?.ms ?? 0) + late;
    elapse();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { stream, sources, waits, said, fail, elapse, pass };
}

describe('retryWait', () => {
  test('grows from 1 s to 30 s and stays there', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 500].map(retryWait)).toEqual([
      1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000,
    ]);
  });
});

describe('KeptStream', () => {
  test('a dropped connection is left to the browser', async () => {
    const { stream, sources, waits, said, fail } = setup();
    stream.open();
    sources[0]?.opened();
    await fail(false);
    expect(waits).toHaveLength(0);
    sources[0]?.opened();
    expect(sources).toHaveLength(1);
    expect(said).toEqual(['open', 'lost', 'open again']);
  });

  test('closed by what heard that it was lost, it is not opened again', async () => {
    const sources: { readyState: number; failed: () => void }[] = [];
    let waits = 0;
    const stream: KeptStream = new KeptStream({
      connect: (_opened, failed) => {
        const source = { readyState: CLOSED, failed, close() {} };
        sources.push(source);
        return source;
      },
      letIn: () => Promise.resolve(true),
      onLost: () => stream.close(),
      after: () => {
        waits++;
        return () => {};
      },
    });
    stream.open();
    sources[0]?.failed();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([sources.length, waits]).toEqual([1, 0]);
  });

  test('closed for good, it opens again after a growing wait, and says it was away', async () => {
    const { stream, sources, waits, said, fail, elapse } = setup();
    stream.open();
    sources[0]?.opened();
    await fail(true);
    elapse();
    await fail(true);
    elapse();
    await fail(true);
    expect(waits.map((w) => w.ms)).toEqual([1000, 2000, 4000]);
    elapse();
    expect(sources).toHaveLength(4);
    sources[3]?.opened();
    expect(said).toEqual(['open', 'lost', 'lost', 'lost', 'open again']);
    // Open again: the next gap starts from the shortest wait.
    await fail(true);
    expect(waits.at(-1)?.ms).toBe(1000);
  });

  test('no longer let in, it stops for good', async () => {
    const { stream, sources, waits, said, fail } = setup(() => Promise.resolve(false));
    stream.open();
    await fail(true);
    expect(waits).toHaveLength(0);
    expect(said).toEqual(['lost', 'refused']);
    stream.open();
    expect(sources).toHaveLength(1);
  });

  test('a question that fails does not stop it', async () => {
    const { stream, waits, fail } = setup(() => Promise.reject(new Error('no answer')));
    stream.open();
    await fail(true);
    expect(waits).toHaveLength(1);
  });

  test('closed while it waits, it does not come back; opened, it starts at once', async () => {
    const { stream, sources, waits, said, fail } = setup();
    stream.open();
    sources[0]?.opened();
    await fail(true);
    stream.close();
    expect(waits[0]?.off).toBe(true);
    waits[0]?.run();
    expect(sources).toHaveLength(1);
    stream.open();
    expect(sources).toHaveLength(2);
    // The page asks for what it missed itself after open(): the first open is not "again".
    sources[1]?.opened();
    expect(said).toEqual(['open', 'lost', 'open']);
  });

  test('hurried while it waits, it tries at once; otherwise nothing changes', async () => {
    const { stream, sources, waits, fail } = setup();
    stream.hurry();
    stream.open();
    stream.hurry();
    expect(sources).toHaveLength(1);
    await fail(true);
    stream.hurry();
    expect(waits[0]?.off).toBe(true);
    expect(sources).toHaveLength(2);
    // The wait called off opens nothing of its own.
    waits[0]?.run();
    expect(sources).toHaveLength(2);
  });

  test('a late word from a connection let go of is not heard', () => {
    const { stream, sources, said } = setup();
    stream.open();
    stream.close();
    expect(sources[0]?.closed).toBe(true);
    sources[0]?.opened();
    sources[0]?.failed();
    expect(said).toEqual([]);
  });
});

describe('heartbeats on a paired device', () => {
  const BEAT = 20_000;
  const device = () => setup(undefined, true);

  test('two missed: the stream is opened again on the way a closed one is', async () => {
    const { stream, sources, waits, said, pass } = device();
    stream.open();
    sources[0]?.opened();
    expect(waits).toHaveLength(0);
    sources[0]?.beat(BEAT);
    expect(waits.map((w) => w.ms)).toEqual([quietLimit(BEAT)]);
    expect(quietLimit(BEAT)).toBeGreaterThan(2 * BEAT);
    await pass();
    expect(sources[0]?.closed).toBe(true);
    expect(said).toEqual(['open', 'lost']);
    // The wait before a try, then the new connection, watched as it opens.
    expect(waits.at(-1)?.ms).toBe(1000);
    await pass();
    expect(sources).toHaveLength(2);
    sources[1]?.opened();
    expect(said).toEqual(['open', 'lost', 'open again']);
    // A late word of the old connection counts for nothing.
    const now = waits.length;
    sources[0]?.beat(BEAT);
    expect(waits).toHaveLength(now);
  });

  test('each heartbeat starts the watch anew', async () => {
    const { stream, sources, waits, said } = device();
    stream.open();
    sources[0]?.opened();
    sources[0]?.beat(BEAT);
    sources[0]?.beat(BEAT);
    expect(waits.map((w) => w.off)).toEqual([true, false]);
    expect(said).toEqual(['open']);
  });

  test('a new connection that never opens is given up too', async () => {
    const { stream, sources, waits, pass } = device();
    stream.open();
    sources[0]?.opened();
    sources[0]?.beat(BEAT);
    await pass();
    await pass();
    expect(sources).toHaveLength(2);
    expect(waits.at(-1)?.ms).toBe(quietLimit(BEAT));
    await pass();
    expect(sources[1]?.closed).toBe(true);
    // It never opened, so the wait before the next try has grown.
    expect(waits.at(-1)?.ms).toBe(2000);
  });

  test('a page that slept past the limit waits once more: what came may not be read yet', async () => {
    const { stream, sources, waits, said, pass } = device();
    stream.open();
    sources[0]?.opened();
    sources[0]?.beat(BEAT);
    await pass(3_600_000);
    expect(said).toEqual(['open']);
    expect(waits.at(-1)).toMatchObject({ ms: quietLimit(BEAT), off: false });
    await pass();
    expect(said).toEqual(['open', 'lost']);
  });

  test('a server that sends none is not watched, nor is a stream that was let go', () => {
    const { stream, sources, waits } = device();
    stream.open();
    sources[0]?.opened();
    expect(waits).toHaveLength(0);
    sources[0]?.beat(BEAT);
    stream.close();
    expect(waits.map((w) => w.off)).toEqual([true]);
  });

  test('at the Mac nothing is watched', () => {
    const { stream, sources, waits } = setup();
    stream.open();
    sources[0]?.opened();
    sources[0]?.beat(BEAT);
    expect(waits).toHaveLength(0);
  });
});
