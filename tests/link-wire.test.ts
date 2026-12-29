// A write that meets a connection the other computer is just closing (src/server/link/wire.ts, `askOther`),
// over a transport that closes at each point of a request: none is done twice, and none is lost
// without a word. Then which write of the link is asked again, and which goes once.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { computerId } from '../src/core/computer.ts';
import {
  linkKey,
  linkKeyMadeAt,
  makeKey,
  saveComputer,
  saveLinkKey,
} from '../src/core/computers.ts';
import { type Db, open } from '../src/core/db.ts';
import { ChangeHub } from '../src/server/app.ts';
import { RemoteSwitch } from '../src/server/gate.ts';
import { LinkClient } from '../src/server/link/client.ts';
import { LinkDoor } from '../src/server/link/door.ts';
import { ONCE_HEADER, RELAYED_HEADER } from '../src/server/link/paths.ts';
import { askOther, type LinkFetch, NoAnswer, readJson } from '../src/server/link/wire.ts';
import { Far } from '../src/server/move/far.ts';

/** Where one request ends: `closing` is a connection kept from before that the other side closed. */
type Point =
  | 'closing'
  | 'refused'
  | 'before-answer'
  | 'in-answer'
  | 'late'
  | 'certificate'
  | 'answered';

const failed = (code: string) => Object.assign(new Error(code), { code });

/** The other computer behind a connection: what it was sent, and what it did of it. */
class Wire {
  /** Whether each request came on a connection of its own. */
  sent: ('kept' | 'own')[] = [];
  /** What it did, a request with the same one-time id once. */
  done = new Set<string>();
  #n = 0;
  constructor(readonly points: Point[]) {}

  readonly fetch: LinkFetch = async (_, init) => {
    const own = (init as { keepalive?: boolean }).keepalive === false;
    this.sent.push(own ? 'own' : 'kept');
    let point = this.points.shift() ?? 'answered';
    // A connection opened for the request is not one that was closing already.
    if (point === 'closing' && own) point = 'answered';
    if (point === 'refused') throw failed('ConnectionRefused');
    if (point === 'certificate') throw failed('CERT_HAS_EXPIRED');
    if (point === 'closing') throw failed('ECONNRESET');
    this.done.add(new Headers(init.headers).get(ONCE_HEADER) ?? `write ${++this.#n}`);
    if (point === 'before-answer') throw failed('ECONNRESET');
    if (point === 'late') {
      await new Promise((_, no) => init.signal?.addEventListener('abort', () => no(failed('x'))));
    }
    if (point === 'in-answer') {
      const cut = (to: ReadableStreamDefaultController<Uint8Array>) => {
        to.enqueue(new TextEncoder().encode('{"ok":'));
        to.error(failed('ECONNRESET'));
      };
      return new Response(new ReadableStream({ start: cut }));
    }
    return Response.json({ ok: true });
  };
}

describe('a write whose connection closes', () => {
  const ask = async (wire: Wire, repeatable: boolean, signal?: AbortSignal) => {
    try {
      const res = await askOther('https://second.example.net/x', {
        method: 'POST',
        body: '{}',
        // As the door sends one: the other computer does nothing twice under one id.
        headers: repeatable ? { [ONCE_HEADER]: 'one-time-id' } : {},
        repeatable,
        timeoutMs: 40,
        signal,
        fetch: wire.fetch,
      });
      await readJson(res);
      return 'answered';
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      return error.sent ? 'may have arrived' : 'did not arrive';
    }
  };

  // The points of the first and the second request; which connections; how often it was done.
  const CASES: [Point[], boolean, string, number, string][] = [
    [['closing'], true, 'kept own', 1, 'answered'],
    [['before-answer'], true, 'kept own', 1, 'answered'],
    [['in-answer'], true, 'kept', 1, 'may have arrived'],
    [['refused'], true, 'kept', 0, 'did not arrive'],
    [['certificate'], true, 'kept', 0, 'did not arrive'],
    [['late'], true, 'kept', 1, 'may have arrived'],
    // Once more, and no further; what the first one did is not forgotten over the second.
    [['closing', 'before-answer'], true, 'kept own', 1, 'may have arrived'],
    [['before-answer', 'before-answer'], true, 'kept own', 1, 'may have arrived'],
    [['before-answer', 'refused'], true, 'kept own', 1, 'may have arrived'],
    [['before-answer', 'certificate'], true, 'kept own', 1, 'may have arrived'],
    [['before-answer', 'late'], true, 'kept own', 1, 'may have arrived'],
    // Not such that it may go twice: on a connection of its own, and once.
    [['closing'], false, 'own', 1, 'answered'],
    [['before-answer'], false, 'own', 1, 'may have arrived'],
    [['in-answer'], false, 'own', 1, 'may have arrived'],
    [['refused'], false, 'own', 0, 'did not arrive'],
    [['late'], false, 'own', 1, 'may have arrived'],
  ];
  for (const [points, repeatable, sent, done, outcome] of CASES) {
    test(`${repeatable ? 'repeatable' : 'once'}: ${points.join(', then ')}`, async () => {
      const wire = new Wire([...points]);
      const said = await ask(wire, repeatable);
      expect([wire.sent.join(' '), wire.done.size, said]).toEqual([sent, done, outcome]);
    });
  }

  test('one that was called off meanwhile is not asked again', async () => {
    const off = new AbortController();
    const wire = new Wire(['before-answer']);
    const cut: LinkFetch = (url, init) => {
      off.abort();
      return wire.fetch(url, init);
    };
    const asked = askOther('https://second.example.net/x', {
      method: 'POST',
      repeatable: true,
      timeoutMs: 1000,
      signal: off.signal,
      fetch: cut,
    });
    expect(await asked.catch((error: unknown) => error)).toMatchObject({ sent: true });
    expect(wire.sent).toEqual(['kept']);
  });

  test('a read goes as it did: the runtime asks it again by itself', async () => {
    const wire = new Wire([]);
    await askOther('https://second.example.net/x', { timeoutMs: 1000, fetch: wire.fetch });
    expect(wire.sent).toEqual(['kept']);
  });
});

describe('each write of the link', () => {
  const HOME = mkdtempSync(join(tmpdir(), 'vitrine-link-wire-'));
  const kept = process.env.VITRINE_HOME;
  const OTHER = '22222222-2222-4222-8222-222222222222';
  const URL_ = 'https://second.example.net';
  let db: Db;
  /** The writes the other computer was sent, each with its connection and its one-time id. */
  let writes: { path: string; own: boolean; once: string | null }[] = [];
  /** The first write meets a connection that is closing. */
  const fetch: LinkFetch = async (url, init) => {
    const path = url.slice(`${URL_}/api/link`.length);
    if (init.method !== 'GET') {
      const own = (init as { keepalive?: boolean }).keepalive === false;
      writes.push({ path, own, once: new Headers(init.headers).get(ONCE_HEADER) });
      if (!own) throw failed('ECONNRESET');
      if (path === '/key') return Response.json({ key: makeKey() });
      if (path.startsWith('/moves')) return Response.json({ state: 'receiving', parts: {} });
      return Response.json({ ok: true }, { headers: { [RELAYED_HEADER]: '1' } });
    }
    const computer = { id: OTHER, name: 'Second', kind: 'server', url: null };
    if (path.startsWith('/events')) {
      const ping = new TextEncoder().encode('event: ping\ndata: {}\n\n');
      return new Response(new ReadableStream({ start: (to) => to.enqueue(ping) }));
    }
    return Response.json({ computer, now: 1, counts: {}, todo: null, inbox: null });
  };

  beforeAll(() => {
    process.env.VITRINE_HOME = HOME;
    db = open();
    saveComputer(db, {
      computer: { id: OTHER, name: 'Second', kind: 'server', url: URL_ },
      selfId: computerId(),
      key: null,
    });
    saveLinkKey(OTHER, makeKey());
  });
  beforeEach(() => {
    writes = [];
  });
  afterAll(() => {
    db.sqlite.close();
    if (kept === undefined) delete process.env.VITRINE_HOME;
    else process.env.VITRINE_HOME = kept;
    rmSync(HOME, { recursive: true, force: true });
  });
  const went = () => writes.map(({ path, own }) => `${own ? 'own' : 'kept'} ${path}`);

  test('a step of a move is asked again: the other computer does each once', async () => {
    const far = new Far(db, fetch);
    for (const step of ['unpack', 'start', 'arrived'] as const) {
      writes = [];
      expect((await far[step](OTHER, 'm1', 's1')).state).toBe('receiving');
      expect(went()).toEqual([`kept /moves/m1/${step}`, `own /moves/m1/${step}`]);
    }
    writes = [];
    await far.put(OTHER, 'm1', 'list.json', 0, new ArrayBuffer(4));
    await far.cancel(OTHER, 'm1', 1, 's1');
    expect(writes.map(({ own }) => own)).toEqual([false, true, false, true]);
  });

  test('a page’s write is asked again under its one-time id', async () => {
    const app = new Hono();
    const client = { view: () => ({ state: 'live' }) } as unknown as LinkClient;
    new LinkDoor({ db, gate: new RemoteSwitch(null), client, fetch }).routes(app);
    const path = `/api/at/${OTHER}/api/todo/close`;
    const res = await app.fetch(
      new Request(`http://localhost${path}`, {
        method: 'POST',
        headers: { 'Sec-Fetch-Site': 'same-origin', Host: 'localhost' },
        body: '{}',
      }),
      { requestIP: () => ({ address: '127.0.0.1' }) },
    );
    expect([res.status, went()]).toEqual([
      200,
      ['kept /relay/api/todo/close', 'own /relay/api/todo/close'],
    ]);
    expect(writes[0]?.once).toMatch(/^[\w-]{8,}$/);
    expect(writes[1]?.once).toBe(String(writes[0]?.once));
  });

  test('the shared rows are asked again; a new key goes once, on its own connection', async () => {
    const hub = new ChangeHub(1);
    const client = new LinkClient({ db, hub, fetch, lookMs: 60_000 });
    client.start();
    try {
      const end = Date.now() + 3000;
      while (client.mine(OTHER).state !== 'live' && Date.now() < end) await Bun.sleep(2);
      expect((await client.request(OTHER, 'shared', 1000, { rows: [] }))?.status).toBe(200);
      expect(went()).toEqual(['kept /shared', 'own /shared']);
      client.stop();
      writes = [];
      const old = linkKey(OTHER);
      saveLinkKey(OTHER, String(old), undefined, Date.now() - 8 * 86_400_000);
      client.start();
      while (linkKey(OTHER) === old && Date.now() < end) await Bun.sleep(2);
      expect(went()).toEqual(['own /key']);
      expect(Date.now() - Number(linkKeyMadeAt(OTHER))).toBeLessThan(60_000);
    } finally {
      client.stop();
      hub.close();
    }
  });
});
