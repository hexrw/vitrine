// How a line to a linked computer is kept (src/server/link/modes.ts), over a clock; and when those
// that listen quietly are told (src/server/link/waits.ts).
import { describe, expect, test } from 'bun:test';
import { ChangeHub } from '../src/server/app.ts';
import type { Mine } from '../src/server/link/mine.ts';
import {
  againIn,
  isSilent,
  LINGER_MS,
  modeAt,
  nextLookIn,
  QUIET_STORE_LOOK_MS,
  sleptSince,
  storeLookMs,
  WAITS,
} from '../src/server/link/modes.ts';
import { WaitsWatch, waitsKey } from '../src/server/link/waits.ts';
import type { TodoItem } from '../src/shared/types.ts';

const T = 1_800_000_000_000;

describe('the mode', () => {
  test('open while a page is and a minute after, else quiet', () => {
    for (const [pages, closedAt, now, mode] of [
      [0, null, T, 'quiet'],
      [1, null, T, 'open'],
      [2, T - 10 * LINGER_MS, T, 'open'],
      [0, T, T, 'open'],
      [0, T, T + LINGER_MS - 1, 'open'],
      [0, T, T + LINGER_MS, 'quiet'],
    ] as const) {
      expect([pages, now - T, modeAt({ pages, closedAt }, now)]).toEqual([pages, now - T, mode]);
    }
  });

  test('a computer that cannot be reached is tried less and less often', () => {
    const waits = (mode: 'open' | 'quiet') =>
      [0, 1, 2, 3, 4, 5, 99].map((tries) => againIn(WAITS[mode], tries) / 1000);
    expect(waits('open')).toEqual([1, 2, 5, 15, 30, 30, 30]);
    expect(waits('quiet')).toEqual([1, 5, 15, 60, 120, 120, 120]);
  });

  test('silence is longer than two words missed; a gap in the clock is a sleep', () => {
    for (const waits of Object.values(WAITS)) {
      expect(waits.silenceMs).toBeGreaterThan(2 * waits.pingMs);
      expect(isSilent(T, T + waits.silenceMs, waits)).toBe(false);
      expect(isSilent(T, T + waits.silenceMs + 1, waits)).toBe(true);
      expect(sleptSince(T, T + waits.lookMs + 1000, waits.lookMs)).toBe(false);
      expect(sleptSince(T, T + 3_600_000, waits.lookMs)).toBe(true);
    }
  });

  test('the store is looked at each second for who looks, every ten for the quiet', () => {
    expect(storeLookMs({ clients: 0, quiet: 0 })).toBeNull();
    expect(storeLookMs({ clients: 1, quiet: 1 })).toBe(1_000);
    expect(storeLookMs({ clients: 0, quiet: 2 })).toBe(10_000);
    expect(nextLookIn(null, T)).toBe(0);
    expect(nextLookIn(T, T + 4_000)).toBe(QUIET_STORE_LOOK_MS - 4_000);
    expect(nextLookIn(T, T + 60_000)).toBe(0);
  });
});

test('a quiet listener is no client and no page, and is told of among them', () => {
  const hub = new ChangeHub(1);
  const seen: number[][] = [];
  hub.onClients((...numbers) => seen.push(numbers));
  const leave = hub.subscribe(() => {}, { linked: true, quiet: true });
  const page = hub.subscribe(() => {});
  leave();
  page();
  expect(seen).toEqual([
    [0, 0, 1],
    [1, 1, 1],
    [1, 1, 0],
    [0, 0, 0],
  ]);
  hub.close();
});

const item = (id: string, updatedAt = 1, status = 'idle') =>
  ({ record: { id, updatedAt }, session: { id: 'c1', status } }) as unknown as TodoItem;
const mine = (items: TodoItem[], unread = 0): Mine => ({
  counts: { needs: items.length, asking: 0, questions: 0, actions: 0, reminders: 0, unread },
  todo: {
    items,
    waiting: [],
    waitingGone: [],
    dialogs: [],
    reminders: [],
    expiryDays: 30,
    retentionDays: 30,
  },
  inbox: [],
});

test('what waits is another list when an entry comes, goes or changes, not when a session works', () => {
  const key = waitsKey(mine([item('r1')]));
  expect(waitsKey(mine([item('r1', 1, 'busy')]))).toBe(key);
  for (const other of [
    mine([]),
    mine([item('r2')]),
    mine([item('r1', 2)]),
    mine([item('r1')], 1),
  ]) {
    expect(waitsKey(other)).not.toBe(key);
  }
});

describe('those that listen quietly', () => {
  const until = async (what: string, is: () => boolean) => {
    const end = Date.now() + 2000;
    while (!is()) {
      if (Date.now() > end) throw new Error(`waited too long: ${what}`);
      await Bun.sleep(2);
    }
  };

  test('are told once for each other list, however often something changes', async () => {
    const hub = new ChangeHub(1);
    let key = 'a';
    let reads = 0;
    const watch = new WaitsWatch({
      hub,
      read: async () => {
        reads++;
        return key;
      },
      everyMs: 30,
    });
    expect([hub.quiet, reads]).toEqual([0, 0]);
    let told = 0;
    const leave = watch.watch(() => told++);
    await until('read', () => reads === 1);
    for (let i = 0; i < 10; i++) {
      hub.notify();
      await Bun.sleep(2);
    }
    await until('looked again', () => reads >= 2);
    expect(told).toBe(0);
    // What the linked computers alone changed is no reason to look.
    await Bun.sleep(40);
    const before = reads;
    hub.notify(undefined, ['computers']);
    await Bun.sleep(40);
    expect(reads).toBe(before);
    key = 'b';
    hub.notify();
    await until('told', () => told === 1);
    hub.notify();
    await Bun.sleep(60);
    expect(told).toBe(1);
    leave();
    const at = reads;
    hub.notify();
    await Bun.sleep(40);
    expect([hub.quiet, reads]).toEqual([0, at]);
    hub.close();
  });
});
