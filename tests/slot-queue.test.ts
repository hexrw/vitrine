// Who waits for the heavy slot (src/core/slot.ts) and how `vitrine slot acquire` waits
// (src/core/slot-wait.ts): a waiter that lives and no longer asks leaves the queue, one that asks
// again queues again, and a computer that slept loses nobody. The clock is the test's own.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { droppedLately, statusLines } from '../src/cli/slot.ts';
import { Slot, type SlotDeps, type Who } from '../src/core/slot.ts';
import { defaultConfig, type Heavy } from '../src/core/slot-config.ts';
import { slotView } from '../src/core/slot-view.ts';
import { rest, waitTurn } from '../src/core/slot-wait.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-slot-queue-'));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const T0 = new Date(2026, 11, 7, 10, 0, 0).getTime();
const SECOND = 1000;
const HOUR = 3600_000;
const BUILD: Heavy = { kind: 'build', phrase: 'a build' };

let n = 0;
/** A slot on a folder of its own, its clock, and the pids that ended. */
function slotOn() {
  const dir = join(ROOT, `s${++n}`);
  const clock = { at: T0, dead: new Set<number>() };
  const deps: SlotDeps = {
    now: () => clock.at,
    processes: async () => [],
    alive: (pid) => pid !== null && !clock.dead.has(pid),
    signal: () => {},
    sleep: async () => {},
  };
  const open = () => new Slot({ dir, deps, config: () => ({ ...defaultConfig(), enabled: true }) });
  return { slot: open(), again: open, clock };
}

const who = (session: string): Who => ({ session, label: session, cwd: null, pid: 1 });

/** A waiter that asks each time the test says so; its ticket moves when it queues again. */
function waiter(slot: Slot, session: string, pid: number) {
  let ticket = slot.enqueue(who(session), pid);
  return () => {
    const tried = slot.take(ticket, who(session), pid);
    ticket = tried.ticket;
    return tried.take;
  };
}

/** Asks every two seconds until it no longer waits; how long that took. */
function untilServed(asks: () => string, clock: { at: number }): number {
  const began = clock.at;
  while (asks() === 'waiting') {
    clock.at += 2 * SECOND;
    if (clock.at - began > 60 * SECOND) throw new Error('waits behind one that stopped asking');
  }
  return clock.at - began;
}

const queued = (slot: Slot) => slot.state().queue.map((w) => w.session);
const what = (slot: Slot) => slot.state().events.map((e) => `${e.what} ${e.session}`);

describe('a waiter that lives and no longer asks', () => {
  test('is dropped after 30 s in which another asks, and the free slot goes to that one', () => {
    const { slot, clock } = slotOn();
    waiter(slot, 'silent', 10);
    const asks = waiter(slot, 'asks', 11);
    expect(untilServed(asks, clock)).toBeGreaterThanOrEqual(30 * SECOND);
    expect(slot.state().hold?.session).toBe('asks');
    expect(what(slot)).toEqual([
      'granted asks',
      'dropped silent',
      'waiting asks',
      'waiting silent',
    ]);
  });

  test('is dropped for the hook too: a heavy command gets the free slot', () => {
    const { slot, clock } = slotOn();
    waiter(slot, 'silent', 10);
    expect(slot.request(who('b'), BUILD, 'npm run build').outcome).toBe('refused');
    // The server's passes look at the queue every 30 s.
    for (let i = 0; i < 4; i++) {
      clock.at += 30 * SECOND;
      slot.state();
    }
    expect(slot.request(who('b'), BUILD, 'npm run build').outcome).toBe('granted');
  });

  test('status says who was dropped, until that session waits again', () => {
    const { slot, clock } = slotOn();
    const silent = waiter(slot, 'silent', 10);
    const asks = waiter(slot, 'asks', 11);
    untilServed(asks, clock);
    clock.at += 5 * 60 * SECOND;
    const view = () => {
      const s = slot.state();
      return slotView(s, slot.config(), new Map(), clock.at, slot.count());
    };
    expect(statusLines(view()).at(-1)).toBe(
      '  dropped: silent (session silent), stopped asking 5m ago',
    );
    silent();
    expect(droppedLately(view())).toEqual([]);
    expect(statusLines(view()).at(-1)).toContain('queue 1: silent');
  });

  test('that asks again queues again, at the end', () => {
    const { slot, clock } = slotOn();
    slot.request(who('holder'), BUILD, 'npm run build');
    const silent = waiter(slot, 'silent', 10);
    const second = waiter(slot, 'second', 11);
    for (let i = 0; i < 20; i++) {
      clock.at += 2 * SECOND;
      expect(second()).toBe('waiting');
    }
    expect(queued(slot)).toEqual(['second']);
    expect(silent()).toBe('waiting');
    expect(queued(slot)).toEqual(['second', 'silent']);
    // And it is not queued twice.
    expect(silent()).toBe('waiting');
    expect(queued(slot)).toEqual(['second', 'silent']);
  });

  test('whose session ended does not queue again', async () => {
    const { slot, clock } = slotOn();
    slot.request(who('holder'), BUILD, 'npm run build');
    const left: Who = { ...who('left'), pid: 50 };
    const ticket = slot.enqueue(left, 10);
    clock.dead.add(50);
    await slot.sessionEnded('left');
    expect(slot.take(ticket, left, 10).take).toBe('waiting');
    expect(queued(slot)).toEqual([]);
  });
});

test('a waiter whose process ended leaves without a word in the history', () => {
  const { slot, clock } = slotOn();
  waiter(slot, 'ended', 10);
  const asks = waiter(slot, 'asks', 11);
  clock.dead.add(10);
  clock.at += HOUR;
  expect(asks()).toBe('granted');
  expect(what(slot)).not.toContain('dropped ended');
});

test('while all ask, nobody is dropped, however long they wait', () => {
  const { slot, clock } = slotOn();
  slot.request(who('holder'), BUILD, 'npm run build');
  slot.keep(null, { session: 'holder' });
  const all = ['a', 'b', 'c'].map((s, i) => waiter(slot, s, 10 + i));
  for (let i = 0; i < 600; i++) {
    clock.at += 2 * SECOND;
    for (const ask of all) expect(ask()).toBe('waiting');
  }
  expect(queued(slot)).toEqual(['a', 'b', 'c']);
});

test('after a sleep of eight hours everyone who asks again keeps the place they had', () => {
  const { slot, clock } = slotOn();
  slot.request(who('holder'), BUILD, 'npm run build');
  slot.keep(null, { session: 'holder' });
  const [a, b, c] = ['a', 'b', 'c'].map((s, i) => waiter(slot, s, 10 + i));
  clock.at += 8 * HOUR;
  // The last one wakes first, and the clock reads the hours before for a moment.
  expect(c?.()).toBe('waiting');
  clock.at -= 8 * HOUR;
  expect(b?.()).toBe('waiting');
  clock.at += 8 * HOUR;
  expect(a?.()).toBe('waiting');
  expect(queued(slot)).toEqual(['a', 'b', 'c']);
});

test('a waiter of an older build, which notes no time, goes only with its process', () => {
  const { slot, clock, again } = slotOn();
  slot.db
    .query('INSERT INTO waiters (session, label, cwd, pid, since) VALUES (?, ?, ?, ?, ?)')
    .run('older', 'older', null, 10, T0);
  const asks = waiter(slot, 'asks', 11);
  for (let i = 0; i < 60; i++) {
    clock.at += 2 * SECOND;
    expect(asks()).toBe('waiting');
  }
  clock.dead.add(10);
  expect(asks()).toBe('granted');
  again().close();
});

describe('how it waits', () => {
  /** A waiter's loop on a slot another session holds; `steps` are what each rest does to the clock. */
  async function loop(steps: ((slot: Slot) => number | Promise<number>)[]) {
    const { slot, clock } = slotOn();
    slot.request(who('holder'), BUILD, 'npm run build');
    slot.keep(null, { session: 'holder' });
    const said: string[] = [];
    const place: { ticket: number | null } = { ticket: slot.enqueue(who('w'), 10) };
    let tries = 0;
    const got = await waitTurn({
      slot: {
        reapDue: () => false,
        reap: async () => null,
        take: (...args) => {
          tries++;
          return slot.take(...args);
        },
      },
      who: who('w'),
      pid: 10,
      place,
      pollMs: 2 * SECOND,
      now: () => clock.at,
      rest: async () => {
        const step = steps.shift();
        if (!step) throw new Error('waits longer than the test lets it');
        clock.at += await step(slot);
      },
      say: (text) => said.push(text),
    });
    return { got, said, tries, place, slot };
  }
  const free = async (slot: Slot) => {
    await slot.release({ session: 'holder' }, 'by its session');
    return 2 * SECOND;
  };

  test('asks after every rest, says so once a minute, and leaves the queue with the slot', async () => {
    const { got, said, tries, place } = await loop([
      ...Array.from({ length: 31 }, () => () => 2 * SECOND),
      free,
    ]);
    expect(got.take).toBe('granted');
    expect(tries).toBe(33);
    expect(said).toHaveLength(2);
    expect(said[0]).toStartWith('waiting; held by holder');
    expect(place.ticket).toBeNull();
  });

  test('a sleep of the computer is said, and it asks again at once', async () => {
    const { got, said } = await loop([() => 2 * SECOND, () => 8 * HOUR, free]);
    expect(got.take).toBe('granted');
    expect(said[1]).toBe('this computer slept (no try for 8h00m); asking again');
    expect(said[2]).toStartWith('waiting; held by holder');
  });

  test('dropped while it slept, it waits on under its new ticket', async () => {
    const { got, said, slot } = await loop([
      (slot) => {
        slot.db.query("DELETE FROM waiters WHERE session = 'w'").run();
        return 2 * SECOND;
      },
      () => 2 * SECOND,
      free,
    ]);
    expect(got.take).toBe('granted');
    expect(said).toHaveLength(1);
    expect(slot.state().queue).toEqual([]);
  });

  test('the rest itself uses no timer of Bun’s, and the event loop has its turns', async () => {
    const { setTimeout: timer } = globalThis;
    const sleep = Bun.sleep;
    let turns = 0;
    const count = () => {
      turns++;
      if (turns < 100) setImmediate(count);
    };
    setImmediate(count);
    const began = performance.now();
    try {
      globalThis.setTimeout = (() => {
        throw new Error('a timer');
      }) as unknown as typeof setTimeout;
      Bun.sleep = () => {
        throw new Error('a timer');
      };
      await rest(300);
    } finally {
      globalThis.setTimeout = timer;
      Bun.sleep = sleep;
    }
    expect(performance.now() - began).toBeGreaterThanOrEqual(295);
    expect(turns).toBeGreaterThan(0);
  });
});
