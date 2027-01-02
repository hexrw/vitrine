// When a linked computer that went shows as away, and as live again (src/server/link/client.ts), with
// the real waits (modes.ts) over a made-up clock: every way it can go, how long nothing shows, by
// when it is away, and that one which is back is live at once.
import { afterAll, afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computerId } from '../src/core/computer.ts';
import { makeKey, saveComputer, saveLinkKey } from '../src/core/computers.ts';
import { type Db, open } from '../src/core/db.ts';
import { ChangeHub } from '../src/server/app.ts';
import { LinkClient } from '../src/server/link/client.ts';
import { type LineMode, WAITS } from '../src/server/link/modes.ts';
import type { LinkFetch } from '../src/server/link/wire.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-link-away-'));
const kept = process.env.VITRINE_HOME;
const OTHER = '22222222-2222-4222-8222-222222222222';
const STEP = 100;

type Way =
  /** Its server answers. */
  | 'up'
  /** Its server is off, its system answers: what is asked is refused. */
  | 'refuses'
  /** Off, asleep or without a network: nothing comes back at all. */
  | 'silent'
  /** Its stream opens, and no question is answered on it. */
  | 'stuck';

class Other {
  way: Way = 'up';
  opened = 0;
  readonly #streams = new Set<ReadableStreamDefaultController<Uint8Array>>();

  readonly fetch: LinkFetch = async (url, init) => {
    const { signal } = init;
    const path = new URL(url).pathname;
    if (this.way === 'refuses') throw Object.assign(new Error('x'), { code: 'ConnectionRefused' });
    if (this.way === 'silent' || (this.way === 'stuck' && !path.endsWith('/events'))) {
      return new Promise((answer, no) => {
        // As TCP asks for a connection again, after one, three and seven seconds.
        const again = [1, 3, 7].map((seconds) =>
          setTimeout(() => this.way === 'up' && answer(this.fetch(url, init)), seconds * 1000),
        );
        signal?.addEventListener('abort', () => {
          for (const timer of again) clearTimeout(timer);
          no(new Error('x'));
        });
      });
    }
    if (path.endsWith('/events')) return this.#stream();
    const computer = {
      id: OTHER,
      name: 'Second',
      kind: 'server',
      url: null,
      vitrine: '1',
      link: 1,
    };
    return Response.json({ computer, now: 1, daemon: true, sessions: [], counts: {}, todo: null });
  };

  #stream(): Response {
    this.opened++;
    let mine: ReadableStreamDefaultController<Uint8Array>;
    return new Response(
      new ReadableStream<Uint8Array>({
        start: (controller) => {
          mine = controller;
          this.#streams.add(controller);
          controller.enqueue(new TextEncoder().encode('event: ping\ndata: {}\n\n'));
        },
        cancel: () => void this.#streams.delete(mine),
      }),
    );
  }

  ping() {
    if (this.way !== 'up') return;
    for (const stream of this.#streams) {
      stream.enqueue(new TextEncoder().encode('event: ping\ndata: {}\n\n'));
    }
  }

  /** Its server stops and closes what is open, or is gone without a word (`lost`). */
  go(way: Way, { lost = false } = {}) {
    this.way = way;
    if (!lost) for (const stream of this.#streams) stream.close();
    this.#streams.clear();
  }
}

let db: Db;
let hub: ChangeHub;
let other: Other;
let client: LinkClient;
let pings: ReturnType<typeof setInterval>;
let leave = () => {};
/** The states a person saw since `watch`, each with the second it began. */
let seen: [string, number][] = [];
let from = 0;

const state = () => client.mine(OTHER).state;
const settle = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};
const pass = async (seconds: number) => {
  for (let ms = 0; ms < seconds * 1000; ms += STEP) {
    jest.advanceTimersByTime(STEP);
    await settle();
    if (seen.at(-1)?.[0] !== state()) seen.push([state(), (Date.now() - from) / 1000]);
  }
};
/** Live for a while, the last ping `since` seconds ago. */
const live = async (mode: LineMode, since = 5) => {
  leave = mode === 'open' ? hub.subscribe(() => {}) : () => {};
  pings = setInterval(() => other.ping(), WAITS[mode].pingMs);
  client.start();
  await settle();
  await pass(WAITS[mode].pingMs / 1000 + since);
  expect(state()).toBe('live');
  from = Date.now();
  seen = [['live', 0]];
};
const states = () => seen.map(([name]) => name);
/** The second it began to show as away. */
const awayAt = () => seen.find(([name]) => name === 'away')?.[1] ?? Infinity;

beforeEach(() => {
  jest.useFakeTimers();
  process.env.VITRINE_HOME = mkdtempSync(join(ROOT, 'home-'));
  db = open();
  saveComputer(db, {
    computer: { id: OTHER, name: 'Second', kind: 'server', url: 'https://second.example.net' },
    selfId: computerId(),
    key: null,
  });
  saveLinkKey(OTHER, makeKey());
  hub = new ChangeHub(60_000);
  other = new Other();
  client = new LinkClient({ db, hub, fetch: other.fetch });
});

afterEach(async () => {
  leave();
  client.stop();
  clearInterval(pings);
  hub.close();
  await settle();
  jest.useRealTimers();
  db.sqlite.close();
});

afterAll(() => {
  if (kept === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = kept;
  rmSync(ROOT, { recursive: true, force: true });
});

for (const mode of ['open', 'quiet'] as const) {
  /** Without a word this long, and the look that finds it. */
  const limit = (WAITS[mode].silenceMs + WAITS[mode].lookMs) / 1000;

  describe(`${mode}: nothing shows`, () => {
    for (const seconds of [0.5, 2, 4, 6]) {
      test(`of a restart that takes ${seconds} s`, async () => {
        await live(mode);
        other.go('refuses');
        await pass(seconds);
        other.go('up');
        await pass(120);
        expect(states()).toEqual(['live']);
        expect(other.opened).toBe(2);
      });
    }

    test('of a network that is gone for less than the limit, its connection kept', async () => {
      await live(mode);
      other.way = 'silent';
      await pass(WAITS[mode].silenceMs / 1000 - 10);
      other.way = 'up';
      other.ping();
      await pass(120);
      expect([states(), other.opened]).toEqual([['live'], 1]);
    });

    test('of one that fell over and is back within the limit: it calls here, and is heard', async () => {
      await live(mode);
      other.go('silent', { lost: true });
      await pass(WAITS[mode].silenceMs / 1000 - 10);
      other.go('up');
      client.arrived(OTHER);
      await pass(0.5);
      // The line that was open leads nowhere: another one is, at once and not once it was silent.
      expect(other.opened).toBe(2);
      await pass(120);
      expect(states()).toEqual(['live']);
    });
  });

  describe(`${mode}: it is away`, () => {
    test('within ten seconds when its server is off, and stays so', async () => {
      await live(mode);
      other.go('refuses');
      await pass(600);
      expect(states()).toEqual(['live', 'away']);
      expect(awayAt()).toBeLessThanOrEqual(10);
    });

    const lost: [string, Way, boolean][] = [
      ['when it is gone without a word', 'silent', true],
      ['when its line ends and nothing answers then', 'silent', false],
      ['when its line opens again and nothing is answered on it', 'stuck', false],
    ];
    for (const [name, way, without] of lost) {
      test(`within the limit ${name}, and stays so`, async () => {
        await live(mode);
        other.go(way, { lost: without });
        await pass(600);
        expect(states()).toEqual(['live', 'away']);
        // Counted from its last word, five seconds before.
        expect(awayAt() + 5).toBeLessThanOrEqual(limit);
      });
    }
  });

  describe(`${mode}: back, it is live at once`, () => {
    for (const way of ['refuses', 'silent'] as const) {
      // At any moment: between two tries, and while one is on its way that will not be answered.
      for (const after of [300, 303, 311, 325, 341]) {
        test(`as it calls here, ${after} s after it went (${way})`, async () => {
          await live(mode);
          other.go(way, { lost: way === 'silent' });
          await pass(after);
          expect(state()).toBe('away');
          other.go('up');
          client.arrived(OTHER);
          await pass(2);
          expect(state()).toBe('live');
          await pass(60);
          expect(states()).toEqual(['live', 'away', 'live']);
        });
      }
    }
  });
}

test('a line in order is not opened anew when that computer calls here', async () => {
  await live('open', 14);
  client.arrived(OTHER);
  await pass(30);
  expect([states(), other.opened]).toEqual([['live'], 1]);
});
