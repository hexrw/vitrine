// A route run for a linked computer (src/server/link/relay.ts) behind the real gate, with handlers
// of the test's own: what reaches a handler and what does not, a write done once however often it is
// sent, a write whose line is cut, a stream closed from either end, and the record. Every route at
// every level is tests/gate.test.ts's; two servers as processes are tests/link.test.ts's.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computerId } from '../src/core/computer.ts';
import {
  computerActions,
  computerBook,
  keyHeader,
  makeKey,
  saveComputer,
  setComputerLevel,
  VISIT_MS,
} from '../src/core/computers.ts';
import { type Db, open } from '../src/core/db.ts';
import { type Caller, gate, RemoteSwitch, verdictOf } from '../src/server/gate.ts';
import { ONCE_HEADER, RELAY_PREFIX, RELAYED_HEADER } from '../src/server/link/paths.ts';
import { LinkRelay } from '../src/server/link/relay.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-relay-'));
const kept = process.env.VITRINE_HOME;
process.env.VITRINE_HOME = HOME;
const OTHER = '22222222-2222-4222-8222-222222222222';
const PROMPT = '/api/hosted-sessions/h1/chat/prompt';

let db: Db;
let server: Bun.Server<unknown>;
let clock = 1_800_000_000_000;
const key = makeKey();
/** What the handlers were asked, and what they answer. */
let ran: { method: string; path: string; body: string; headers: Headers; caller: Caller }[] = [];
let answer: (req: Request) => Response | Promise<Response> = () => Response.json({ ok: true });

beforeAll(() => {
  db = open();
  saveComputer(db, {
    computer: { id: OTHER, name: 'Second', kind: 'server', url: null },
    selfId: computerId(),
    key,
    level: 'work',
    now: clock,
  });
  const context = {
    names: new Set(['127.0.0.1']),
    remote: new RemoteSwitch(),
    computers: computerBook(db, () => clock),
    bridge: { needsToken: () => true, token: () => 'terminal-token' },
  };
  const relay = new LinkRelay<Bun.Server<unknown>>({
    db,
    now: () => clock,
    gate: (req, peer) => gate(req, context, peer),
    route: async (req) => {
      const url = new URL(req.url);
      const body = req.method === 'GET' ? '' : await req.text();
      ran.push({
        method: req.method,
        path: url.pathname + url.search,
        body,
        headers: req.headers,
        caller: verdictOf(req, () => null),
      });
      return answer(req);
    },
  });
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req, srv) {
      const refused = gate(req, context, srv.requestIP(req)?.address ?? null);
      const res = refused ?? (await relay.answer(req, srv));
      if (!res) throw new Error('no route here takes a WebSocket');
      return res;
    },
  });
});

beforeEach(() => {
  ran = [];
  answer = () => Response.json({ ok: true });
  // Another visit, and no id of the test before is remembered.
  clock += 60 * 60_000;
  setComputerLevel(db, OTHER, 'work');
});

afterAll(async () => {
  await server.stop(true);
  db.sqlite.close();
  if (kept === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = kept;
  rmSync(HOME, { recursive: true, force: true });
});

const Authorization = () => keyHeader(OTHER, key);
const ask = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
  fetch(`http://127.0.0.1:${server.port}${RELAY_PREFIX}${path}`, {
    method,
    headers: { Authorization: Authorization(), ...headers },
    body,
  });
const send = (once: string, body = '{"text":"hello"}', path = PROMPT) =>
  ask('POST', path, { [ONCE_HEADER]: once, 'Content-Type': 'application/json' }, body);
const record = () =>
  computerActions(db, OTHER, 100)
    .filter((a) => a.at >= clock - 1000)
    .map((a) => `${a.direction} ${a.method} ${a.path} ${a.sessionId} ${a.status}`);

describe('what is run', () => {
  test('the route with its query and body, asked by the computer; its answer is marked', async () => {
    const res = await ask('GET', '/api/sessions/c1/conversation?after=7', {
      'If-None-Match': '"v1"',
      'X-Vitrine-Token': 'guessed',
      'X-Vitrine-For': 'device',
    });
    expect([res.status, res.headers.get(RELAYED_HEADER), await res.json()]).toEqual([
      200,
      '1',
      { ok: true },
    ]);
    expect(ran[0]).toMatchObject({
      path: '/api/sessions/c1/conversation?after=7',
      caller: { kind: 'computer', computer: OTHER, level: 'work', direct: true, device: true },
    });
    expect(ran[0]?.headers.get('if-none-match')).toBe('"v1"');
    expect(ran[0]?.headers.has('x-vitrine-token')).toBe(false);
    await send('0123456789abcdef');
    expect(ran[1]).toMatchObject({ method: 'POST', path: PROMPT, body: '{"text":"hello"}' });
    expect(ran[1]?.headers.has(ONCE_HEADER)).toBe(false);
  });

  test('nothing its level does not give, and no way on: the gate refuses before any handler', async () => {
    setComputerLevel(db, OTHER, 'host');
    for (const path of [
      '/api/link/board',
      '/api/link/relay/api/sessions/c1',
      '/api/at/c1/api/sessions/c1',
      '/api/computers',
      '/api/vault',
      '/api/hosted-sessions/token',
      '/api/sessions/../vault',
      '/api/sessions/%2e%2e/vault',
      '//api/vault',
    ]) {
      const res = await ask('GET', path);
      expect([path, res.status, res.headers.get(RELAYED_HEADER)]).toEqual([path, 403, null]);
    }
    setComputerLevel(db, OTHER, 'look');
    expect((await ask('GET', '/api/sessions/c1')).status).toBe(403);
    expect(ran).toEqual([]);
  });

  test('a write without a one-time id, or a broken one, is not run', async () => {
    const broken: Record<string, string>[] = [
      {},
      { [ONCE_HEADER]: 'short' },
      { [ONCE_HEADER]: 'a b c d e f g h' },
    ];
    for (const headers of broken) {
      expect((await ask('POST', PROMPT, headers, '{}')).status).toBe(400);
    }
    expect(ran).toEqual([]);
  });
});

describe('a write is done once', () => {
  test('the same id again, while the first is at work and after: one run, the same answer', async () => {
    let n = 0;
    answer = async () => {
      n++;
      await Bun.sleep(50);
      return Response.json({ n }, { status: 201 });
    };
    const id = 'once-0123456789';
    const both = await Promise.all([send(id), send(id)]);
    const later = await send(id);
    for (const res of [...both, later]) {
      expect([res.status, await res.json()]).toEqual([201, { n: 1 }]);
    }
    expect(ran.length).toBe(1);
    // It is one act in the record, too.
    expect(record()).toEqual([`in POST ${PROMPT} h1 201`]);
    // Another press, and the same id for another route.
    await send('once-another-one');
    await send(id, '{}', '/api/hosted-sessions/h1/stop');
    expect(ran.length).toBe(3);
  });

  test('one that was refused or failed may go again under its id', async () => {
    for (const status of [409, 503]) {
      const id = `again-after-${status}`;
      answer = () => Response.json({ error: 'not now' }, { status });
      expect((await send(id)).status).toBe(status);
      answer = () => Response.json({ ok: true });
      expect((await send(id)).status).toBe(200);
    }
    expect(ran.length).toBe(4);
  });

  test('an answer too large to keep is given whole once; a repeat is told that it was done', async () => {
    const text = 'x'.repeat(100_000);
    answer = () => Response.json({ text });
    const id = 'large-answer-1';
    expect(((await (await send(id)).json()) as { text: string }).text.length).toBe(text.length);
    const again = await send(id);
    expect([again.status, await again.json()]).toEqual([
      409,
      { error: 'This was done already; its answer was not kept.' },
    ]);
    expect(ran.length).toBe(1);
  });

  test('a line cut before the whole of it arrived: nothing is run', async () => {
    const text = '{"text":"delete every';
    await new Promise<void>((resolve, reject) => {
      Bun.connect({
        hostname: '127.0.0.1',
        port: Number(server.port),
        socket: {
          open(socket) {
            socket.write(
              `POST ${RELAY_PREFIX}${PROMPT} HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: ${Authorization()}\r\n` +
                `${ONCE_HEADER}: cut-0123456789\r\nContent-Length: ${text.length + 40}\r\n\r\n${text}`,
            );
            setTimeout(() => socket.terminate(), 100);
          },
          data() {},
          close: () => resolve(),
          error: (_, error) => reject(error),
        },
      }).catch(reject);
    });
    await Bun.sleep(100);
    expect(ran).toEqual([]);
    expect((await send('cut-0123456789')).status).toBe(200);
    expect(ran.length).toBe(1);
  });
});

describe('an event stream', () => {
  /** A stream that says one event, then waits; and whether the handler was told of its end. */
  const stream = () => {
    const seen: { ended: boolean; close: () => void } = { ended: false, close: () => {} };
    answer = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('event: change\ndata: {}\n\n'));
            seen.close = () => controller.close();
          },
          cancel() {
            seen.ended = true;
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    return seen;
  };

  test('goes on as it comes, and ends here when the other side lets go', async () => {
    const seen = stream();
    const ending = new AbortController();
    const res = await fetch(
      `http://127.0.0.1:${server.port}${RELAY_PREFIX}/api/sessions/c1/chat/events`,
      { headers: { Authorization: Authorization() }, signal: ending.signal },
    );
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: change');
    ending.abort();
    await reader.read().catch(() => {});
    for (let i = 0; i < 40 && !seen.ended; i++) await Bun.sleep(25);
    expect(seen.ended).toBe(true);
  });

  test('ends there when it ends here', async () => {
    const seen = stream();
    const res = await ask('GET', '/api/events');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    seen.close();
    expect((await reader.read()).done).toBe(true);
  });
});

describe('the record', () => {
  test('each write with its answer; the reads of a visit to a session are one line', async () => {
    answer = (req) =>
      req.url.endsWith('/stop')
        ? Response.json({ error: 'The session is not running.' }, { status: 409 })
        : Response.json({});
    const from = clock;
    for (let i = 0; i < 3; i++) {
      await ask('GET', '/api/sessions/c1');
      await ask('GET', `/api/sessions/c1/conversation?after=${i}`);
      clock += VISIT_MS - 1000;
    }
    await ask('GET', '/api/sessions/c2');
    await send('stop-0123456789', '{}', '/api/hosted-sessions/h1/stop');
    // What is saved as one types is no act.
    await ask(
      'PUT',
      '/api/hosted-sessions/h1/chat/kept-draft',
      { [ONCE_HEADER]: 'draft-012345' },
      '{}',
    );
    const all = computerActions(db, OTHER, 100).filter((a) => a.at >= from);
    expect(all.map((a) => `${a.method} ${a.path} ${a.sessionId} ${a.status}`)).toEqual([
      'POST /api/hosted-sessions/h1/stop h1 409',
      'GET /api/sessions/c2 c2 200',
      'GET /api/sessions/c1 c1 200',
    ]);
  });
});
