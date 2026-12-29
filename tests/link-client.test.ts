// This computer's side of a link (src/server/link/client.ts) against another computer that is a
// fetch: when a line is open, what its states mean, how often it asks, what it believes, and that
// with no computer linked nothing runs at all.
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computerFile, computerId } from '../src/core/computer.ts';
import {
  computerActions,
  isKeyHeader,
  linkedComputers,
  linkKey,
  linkKeyMadeAt,
  linksFile,
  makeKey,
  readKeyHeader,
  revokeComputer,
  saveComputer,
  saveLinkKey,
} from '../src/core/computers.ts';
import { type Db, open } from '../src/core/db.ts';
import { ChangeHub } from '../src/server/app.ts';
import { LinkClient } from '../src/server/link/client.ts';
import { linksFolder, readBoard, readKept, readRow } from '../src/server/link/heard.ts';
import { WAITS } from '../src/server/link/modes.ts';
import { askOther, type LinkFetch, NoAnswer } from '../src/server/link/wire.ts';
import type { LinkedSession } from '../src/shared/types.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-link-client-'));
const kept = process.env.VITRINE_HOME;
const OTHER = '22222222-2222-4222-8222-222222222222';
const URL_ = 'https://second.tailnet.example';
const QUIET = '/api/link/events?quiet=1';

const row = (id: string, more: Partial<LinkedSession> = {}): LinkedSession => ({
  key: `h:${id}`,
  hostedId: id,
  sessionId: null,
  title: `Session ${id}`,
  project: null,
  remote: null,
  branch: null,
  ticket: null,
  state: 'running',
  status: 'busy',
  waitingFor: null,
  needsYou: false,
  statusAt: null,
  updatedAt: 1,
  cacheUntil: null,
  path: `/sessions/${id}`,
  ...more,
});

/** The other computer: what it answers, what it was asked, and its open stream. */
class Other {
  asked: string[] = [];
  headers: Headers[] = [];
  redirects: unknown[] = [];
  sessions: unknown[] = [row('h1')];
  /** How much waits there; null: an older one, whose gate knows no such question. */
  needs: number | null = 0;
  id = OTHER;
  name = 'Second';
  /** The key it gives in place of the one it is asked with; null: an older one, which gives none. */
  nextKey: string | null = null;
  /** Null: nothing answers. */
  status: number | null = 200;
  streams = new Set<ReadableStreamDefaultController<Uint8Array>>();

  readonly fetch: LinkFetch = async (url, init) => {
    const path = url.slice(URL_.length);
    this.asked.push(path);
    this.headers.push(new Headers(init.headers));
    this.redirects.push(init.redirect);
    if (this.status === null) throw Object.assign(new Error('x'), { code: 'ConnectionRefused' });
    if (this.status !== 200) return new Response('Unauthorized.\n', { status: this.status });
    if (path.startsWith('/api/link/events')) return this.#stream(init.signal ?? null);
    if (path === '/api/link/key') {
      return this.nextKey === null
        ? new Response('Forbidden.\n', { status: 403 })
        : Response.json({ key: this.nextKey });
    }
    if (path === '/api/link/mine' && this.needs === null) {
      return new Response('Forbidden.\n', { status: 403 });
    }
    const computer = { id: this.id, name: this.name, kind: 'server', url: null };
    const text = JSON.stringify(
      path === '/api/link/mine'
        ? { computer, now: 1, counts: { needs: this.needs }, todo: null, inbox: null }
        : {
            computer: { ...computer, vitrine: '1', link: 1 },
            now: 1,
            daemon: true,
            sessions: this.sessions,
          },
    );
    const etag = `"${Bun.hash(text).toString(36)}"`;
    if (new Headers(init.headers).get('if-none-match') === etag) {
      return new Response(null, { status: 304, headers: { ETag: etag } });
    }
    return new Response(text, { headers: { ETag: etag } });
  };

  #stream(signal: AbortSignal | null): Response {
    let mine: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        mine = controller;
        this.streams.add(controller);
        signal?.addEventListener('abort', () => this.streams.delete(controller));
      },
      cancel: () => void this.streams.delete(mine),
    });
    this.say('ping', {});
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  }

  say(event: string, data: unknown = { at: 1, sessions: null }) {
    const text = new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    for (const stream of this.streams) stream.enqueue(text);
  }

  /** It goes away: its streams end, and nothing answers. */
  gone() {
    this.status = null;
    for (const stream of this.streams) stream.close();
    this.streams.clear();
  }

  times = (path: string) => this.asked.filter((p) => p === `/api/link/${path}`).length;
}

let db: Db;
let hub: ChangeHub;
let other: Other;
let client: LinkClient;
let late = 0;
let told: (string[] | null)[] = [];
const leaving: (() => void)[] = [];

const until = async (what: string, is: () => boolean) => {
  const end = Date.now() + 3000;
  while (!is()) {
    if (Date.now() > end) throw new Error(`waited too long: ${what}`);
    await Bun.sleep(2);
  }
};
const state = () => client.view(OTHER).state;
const page = () => {
  const leave = hub.subscribe((_, __, only) => told.push(only));
  leaving.push(leave);
  return leave;
};
const linkIt = (key = makeKey()) => {
  saveLinkKey(OTHER, key);
  saveComputer(db, {
    computer: { id: OTHER, name: 'Second', kind: 'server', url: URL_ },
    selfId: computerId(),
    key: null,
  });
  client.changed();
};

beforeEach(() => {
  process.env.VITRINE_HOME = mkdtempSync(join(ROOT, 'home-'));
  db = open();
  hub = new ChangeHub(1);
  other = new Other();
  late = 0;
  told = [];
  client = new LinkClient({
    db,
    hub,
    fetch: other.fetch,
    now: () => Date.now() + late,
    againMs: [5, 10],
    lingerMs: 30,
    // A line that ended says so at the first try that fails (the real waits: tests/link-away.test.ts).
    gapMs: 0,
    askEveryMs: 40,
    lookMs: 60_000,
  });
  client.start();
});

afterEach(() => {
  for (const leave of leaving.splice(0)) leave();
  client.stop();
  hub.close();
  db.sqlite.close();
});

afterAll(() => {
  if (kept === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = kept;
  rmSync(ROOT, { recursive: true, force: true });
});

describe('with no computer linked', () => {
  test('an open page starts no timer and no request, and makes no file', async () => {
    const timers = [spyOn(globalThis, 'setInterval'), spyOn(globalThis, 'setTimeout')];
    try {
      const leave = page();
      client.look();
      leave();
      expect(timers.map((spy) => spy.mock.calls.length)).toEqual([0, 0]);
    } finally {
      for (const spy of timers) spy.mockRestore();
    }
    await Bun.sleep(20);
    expect(client.idle).toBe(true);
    expect(other.asked).toEqual([]);
    expect([existsSync(computerFile()), existsSync(linksFolder())]).toEqual([false, false]);
  });
});

describe('a line', () => {
  test('is open while a page is and a while after, and quiet the rest of the time', async () => {
    linkIt();
    await until('quiet', () => client.mine(OTHER).state === 'live');
    // Its rows were never asked for: nothing says they are right.
    expect(other.asked).toEqual([QUIET, '/api/link/mine']);
    expect(client.view(OTHER)).toMatchObject({ state: 'connecting', seenAt: null });
    const leave = page();
    await until('live', () => state() === 'live');
    expect(other.streams.size).toBe(1);
    expect(client.view(OTHER)).toMatchObject({ seenAt: null, why: null, daemon: true });
    expect(client.view(OTHER).sessions).toEqual([row('h1')]);
    leave();
    // Another page within the while: the same line.
    const second = page();
    await Bun.sleep(50);
    expect([other.streams.size, other.times('events')]).toEqual([1, 1]);
    second();
    await until('quiet again', () => other.times('events?quiet=1') === 2);
    await until('one stream', () => other.streams.size === 1);
    expect(client.view(OTHER)).toMatchObject({ state: 'connecting', sessions: [row('h1')] });
    // A linked computer that listens here opens none: each would keep the other's open for ever.
    leaving.push(hub.subscribe(() => {}, { linked: true }));
    await Bun.sleep(20);
    expect(other.times('events')).toBe(1);
  });

  test('while quiet it asks what waits when told so, and for nothing else', async () => {
    linkIt();
    await until('quiet', () => client.mine(OTHER).state === 'live');
    const asked = other.asked.length;
    other.say('change');
    await Bun.sleep(60);
    expect(other.asked).toHaveLength(asked);
    other.needs = 4;
    other.say('waits', { at: 1 });
    await until('heard', () => client.mine(OTHER).said?.counts.needs === 4);
    expect(other.asked.slice(asked)).toEqual(['/api/link/mine']);
    expect(other.times('board')).toBe(0);
  });

  test('while quiet, silence is an end later; so is a sleep, and it is tried again', async () => {
    linkIt();
    await until('quiet', () => client.mine(OTHER).state === 'live');
    late = WAITS.open.silenceMs + 1000;
    other.say('ping', {});
    await Bun.sleep(10);
    client.look();
    late += WAITS.quiet.silenceMs - 1000;
    client.look();
    await Bun.sleep(20);
    expect(other.times('events?quiet=1')).toBe(1);
    late += 2000;
    client.look();
    await until('tried again', () => other.times('events?quiet=1') === 2);
    await until('quiet', () => client.mine(OTHER).state === 'live');
    late += 8 * 3_600_000;
    client.look();
    await until('after the sleep', () => other.times('events?quiet=1') === 3);
  });

  test('that computer calling here is the sign to try it at once', async () => {
    client.stop();
    client = new LinkClient({ db, hub, fetch: other.fetch, againMs: [60_000], lookMs: 60_000 });
    client.start();
    other.status = null;
    linkIt();
    await until('away', () => client.mine(OTHER).state === 'away');
    other.status = 200;
    await Bun.sleep(20);
    expect(client.mine(OTHER).state).toBe('away');
    client.arrived(OTHER);
    await until('live', () => client.mine(OTHER).state === 'live');
    client.arrived('unknown');
  });

  test('its requests carry the key, and nothing of a page', async () => {
    linkIt();
    page();
    await until('live', () => state() === 'live');
    for (const headers of other.headers) {
      expect(isKeyHeader(headers.get('authorization'))).toBe(true);
      expect([...headers.keys()].filter((n) => /origin|cookie|sec-fetch/.test(n))).toEqual([]);
    }
    // An answer that points elsewhere is not followed: the key would go along.
    expect(new Set(other.redirects)).toEqual(new Set(['manual']));
    expect(computerActions(db, OTHER).map((x) => `${x.direction} ${x.path} ${x.status}`)).toEqual([
      'out /api/link/events 200',
    ]);
  });

  test('on a change it asks the board again, at most once in a while, and tells pages that alone', async () => {
    linkIt();
    page();
    await until('live', () => state() === 'live');
    const before = other.times('board');
    told = [];
    other.sessions = [row('h1', { status: 'waiting', needsYou: true })];
    for (let i = 0; i < 20; i++) other.say('change');
    await until('the row changed', () => client.view(OTHER).sessions[0]?.needsYou === true);
    await Bun.sleep(100);
    expect(other.times('board') - before).toBeLessThanOrEqual(2);
    expect(told.length).toBeGreaterThan(0);
    expect(told.filter((only) => only?.join() !== 'computers')).toEqual([]);
    // Nothing changed for the pages: a 304 tells them nothing.
    told = [];
    const asked = other.times('board');
    other.say('change');
    await until('asked', () => other.times('board') > asked);
    await Bun.sleep(20);
    expect(told).toEqual([]);
  });

  test('what waits there comes with its rows, stays while it is away, and is on disk', async () => {
    linkIt();
    other.needs = 2;
    const leave = page();
    await until('live', () => state() === 'live');
    const { said, ...view } = client.mine(OTHER);
    expect(said?.counts.needs).toBe(2);
    expect(view).toMatchObject({ state: 'live', seenAt: null });
    expect(view.ahead).toBeLessThan(0);
    told = [];
    other.needs = 3;
    other.say('change');
    await until('heard', () => client.mine(OTHER).said?.counts.needs === 3);
    await until('told', () => told.some((only) => only?.join() === 'computers'));
    other.gone();
    await until('away', () => state() === 'away');
    const away = client.mine(OTHER);
    expect(away.said?.counts.needs).toBe(3);
    expect(Math.abs(Number(away.seenAt) - Date.now())).toBeLessThan(3000);
    leave();
    client.stop();
    expect(client.idle).toBe(true);
    expect(readKept(OTHER)?.mine?.said.counts.needs).toBe(3);
    expect(client.mine(OTHER).said?.counts.needs).toBe(3);
  });

  test('an older one, which does not say what waits, is as live', async () => {
    linkIt();
    other.needs = null;
    page();
    await until('live', () => state() === 'live');
    expect(client.mine(OTHER)).toMatchObject({ state: 'live', said: null });
  });

  test('one that goes away keeps its rows, with when they were right; back, it is live', async () => {
    linkIt();
    page();
    await until('live', () => state() === 'live');
    other.gone();
    await until('away', () => state() === 'away');
    const seen = client.view(OTHER);
    expect(seen.sessions).toEqual([row('h1')]);
    expect(Math.abs(Number(seen.seenAt) - Date.now())).toBeLessThan(3000);
    other.status = 200;
    await until('live again', () => state() === 'live');
    expect(client.view(OTHER).seenAt).toBeNull();
  });

  test('silence is an end; so is a sleep, which is tried again at once', async () => {
    linkIt();
    page();
    await until('live', () => state() === 'live');
    late = WAITS.open.silenceMs - 1000;
    client.look();
    expect(state()).toBe('live');
    late = WAITS.open.silenceMs + 1000;
    client.look();
    expect(state()).toBe('away');
    await until('live again', () => state() === 'live');
    const before = other.times('events');
    late += 3_600_000;
    client.look();
    await until('opened again', () => other.times('events') > before);
    await until('live after a sleep', () => state() === 'live');
  });

  test('one that does not count the key yet, as the two are being linked, is asked again soon', async () => {
    other.status = 425;
    linkIt();
    page();
    await until('asked twice', () => other.times('events') >= 2);
    expect(client.view(OTHER)).toMatchObject({ state: 'connecting', why: null });
    other.status = 200;
    await until('live', () => state() === 'live');
  });

  test('one that refuses the key is refused, in words, and not asked over and over', async () => {
    other.status = 401;
    page();
    linkIt();
    await until('refused', () => state() === 'refused');
    expect(client.view(OTHER).why).toContain('no longer lets this computer in');
    await Bun.sleep(60);
    expect(other.asked).toEqual(['/api/link/events']);
    // Linked anew, it is asked at once.
    other.status = 200;
    linkIt();
    await until('live', () => state() === 'live');
  });

  test('one whose key is gone from here is refused, and not asked', async () => {
    page();
    client.stop();
    linkIt();
    rmSync(linksFile());
    client.start();
    await Bun.sleep(20);
    expect(client.view(OTHER)).toMatchObject({ state: 'refused', sessions: [] });
    expect(client.view(OTHER).why).toContain('link the two again');
    expect(other.asked).toEqual([]);
  });

  test('another computer at its address is not taken for it', async () => {
    linkIt();
    other.id = '33333333-3333-4333-8333-333333333333';
    page();
    await until('refused', () => state() === 'refused');
    expect(client.view(OTHER)).toMatchObject({ sessions: [] });
    expect(client.view(OTHER).why).toContain('Another computer');
  });

  test('ends with its link, and what was heard goes', async () => {
    linkIt();
    page();
    await until('live', () => state() === 'live');
    revokeComputer(db, OTHER);
    client.forget(OTHER);
    client.changed();
    await until('closed', () => other.streams.size === 0);
    expect(client.idle).toBe(true);
    expect(readKept(OTHER)).toBeNull();
  });
});

describe('what it says is checked', () => {
  test('its rows are kept in a private file, and shown before it answers', async () => {
    linkIt();
    const leave = page();
    await until('live', () => state() === 'live');
    leave();
    client.stop();
    const file = join(linksFolder(), `${OTHER}.json`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(linksFolder()).mode & 0o777).toBe(0o700);
    expect(client.view(OTHER).sessions).toEqual([row('h1')]);
    writeFileSync(file, '{"at":1,"sessions":[{"key":"h:x","path":"javascript:alert(1)"}]}');
    expect(readKept(OTHER)).toEqual({ at: 1, daemon: false, sessions: [], mine: null });
    expect(readKept('../../vitrine')).toBeNull();
  });

  test('its name follows it, on one line', async () => {
    linkIt();
    other.name = 'Renamed\u0007\nhere';
    page();
    await until('live', () => state() === 'live');
    expect(linkedComputers(db)[0]).toMatchObject({ name: 'Renamed here', url: URL_ });
  });

  test('a row: its words clipped to one line, a path only to a session’s page', () => {
    const said = {
      ...row('h1'),
      title: `<img src=x onerror=alert(1)>\n\u202e${'x'.repeat(500)}`,
      state: 'dreaming',
      later: 1,
    };
    const read = readRow(said);
    expect(read?.title).toHaveLength(200);
    expect(read?.title).not.toMatch(/[\n\u202e]/);
    expect(read).toMatchObject({ state: 'dreaming' });
    expect(read).not.toHaveProperty('later');
    for (const path of [
      'https://elsewhere.example/sessions/h1',
      '//elsewhere.example/s/x',
      '/sessions/../settings',
      '/sessions/h1?x=1',
      '/settings',
      7,
    ]) {
      expect(`${path} ${readRow({ ...row('h1'), path })}`).toBe(`${path} null`);
    }
    expect(readRow({ ...row('h1'), key: 'x' })).toBeNull();
    expect(readRow({ ...row('h1'), title: 7, updatedAt: 'x', hostedId: '../x' })).toMatchObject({
      title: 'h1',
      updatedAt: 0,
      hostedId: null,
    });
    const computer = { id: OTHER, name: 'S', kind: 'own', url: null, vitrine: '1', link: 1 };
    expect(readBoard({ computer, sessions: [row('a'), row('a'), null, 7] })?.sessions).toHaveLength(
      1,
    );
    expect(readBoard({ sessions: [] })).toBeNull();
  });
});

describe('the key it calls with', () => {
  const WEEK = 7 * 86_400_000;
  const keysSent = () =>
    other.headers.map((h) => readKeyHeader(h.get('authorization') ?? '')?.key ?? null);

  test('is changed once it is a week old, kept, and used at once', async () => {
    const first = makeKey();
    linkIt(first);
    saveLinkKey(OTHER, first, undefined, Date.now() - WEEK + 60_000);
    other.nextKey = makeKey();
    page();
    await until('live', () => state() === 'live');
    client.look();
    await Bun.sleep(20);
    expect([other.times('key'), linkKey(OTHER)]).toEqual([0, first]);
    // An hour later it is due; the line stays open meanwhile.
    late = 61 * 60_000;
    client.look();
    late = 0;
    await until('another key', () => linkKey(OTHER) === other.nextKey);
    await until('used', () => keysSent().at(-1) === other.nextKey);
    expect(other.asked.at(-1)).toBe('/api/link/board');
    expect([other.times('key'), other.times('events'), state()]).toEqual([1, 1, 'live']);
    expect(Number(linkKeyMadeAt(OTHER))).toBeGreaterThan(Date.now() - 60_000);
    expect(computerActions(db, OTHER)[0]).toMatchObject({
      direction: 'out',
      method: 'POST',
      path: '/api/link/key',
      status: 200,
    });
  });

  test('stays as it is when none is given, and the link with it', async () => {
    const first = makeKey();
    linkIt(first);
    saveLinkKey(OTHER, first, undefined, Date.now() - 2 * WEEK);
    page();
    await until('asked', () => other.times('key') === 1);
    await Bun.sleep(20);
    expect([linkKey(OTHER), state()]).toEqual([first, 'live']);
    // Not asked again with each look.
    client.look();
    await Bun.sleep(20);
    expect(other.times('key')).toBe(1);
  });
});

describe('one request to another computer', () => {
  test('a 304 is an answer; a redirect is none, and the key goes nowhere it points', async () => {
    const asked: string[] = [];
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (req) => {
        const { pathname } = new URL(req.url);
        asked.push(`${pathname} ${req.headers.get('authorization')}`);
        return pathname === '/same'
          ? new Response(null, { status: 304, headers: { ETag: '"v1"' } })
          : new Response(null, { status: 307, headers: { Location: '/elsewhere' } });
      },
    });
    try {
      const at = `http://127.0.0.1:${server.port}`;
      const same = await askOther(`${at}/same`, { key: 'k', etag: '"v1"', timeoutMs: 2000 });
      expect([same.status, same.headers.get('etag')]).toEqual([304, '"v1"']);
      const sent = askOther(`${at}/moved`, { key: 'k', timeoutMs: 2000 });
      expect(await sent.catch((error: unknown) => error)).toBeInstanceOf(NoAnswer);
      expect(asked).toEqual(['/same k', '/moved k']);
    } finally {
      await server.stop(true);
    }
    const nobody = await askOther(`http://127.0.0.1:${server.port}/`, { timeoutMs: 2000 }).catch(
      (error: unknown) => error,
    );
    expect(nobody).toMatchObject({ why: 'network', sent: false });
  });
});
