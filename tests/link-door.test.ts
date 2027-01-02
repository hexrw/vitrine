// The way to a linked computer for this computer's page (src/server/link/door.ts), through the real
// serve(); the other computer is a server of the test's own, which answers as it is told to. Who may
// ask, what crosses and what comes back, a session refused before anything is sent, a write's
// one-time id, and what the page is told when no answer comes. Two real servers: tests/link.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computerId } from '../src/core/computer.ts';
import { keyHeader, makeKey, saveComputer, saveLinkKey } from '../src/core/computers.ts';
import { type Db, open } from '../src/core/db.ts';
import { createDevice } from '../src/core/devices.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { DEVICE_COOKIE, ONLY_ON_MAC } from '../src/server/gate.ts';
import { ONCE_HEADER, RELAY_PREFIX, RELAYED_HEADER } from '../src/server/link/paths.ts';
import { macOnlyRoute } from '../src/server/mac-only.ts';
import { NO_SESSION_LINKS, toPage } from '../src/server/owner-table.ts';
import { type Running, serve } from '../src/server/serve.ts';
import type { AtFailure, ComputersResponse } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-door-'));
const NAME = 'mac.tailnet.example';
const LOGIN = 'owner@example.com';
const OTHER = '22222222-2222-4222-8222-222222222222';
const INWARD = '33333333-3333-4333-8333-333333333333';
const ENV = {
  VITRINE_HOME: HOME,
  CLAUDE_CONFIG_DIR: join(HOME, 'claude'),
  VITRINE_LINK_LOOPBACK: '1',
  VITRINE_PROVIDER_SYNC: 'off',
  VITRINE_TOKEN_HELPERS: 'off',
  VITRINE_TAILSCALE_BIN: join(HOME, 'no-such-program'),
};
const before = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
Object.assign(process.env, ENV);
const none = {
  sdk: async () => {
    throw new Error('no agent runs in this test');
  },
  claude: async () => ({ ok: false, why: 'no claude in this test' }) as const,
};

const PROMPT = '/api/hosted-sessions/h1/chat/prompt';
const key = makeKey();
let running: Running;
let other: Bun.Server<undefined>;
let base = '';
let token = '';
let cookie = '';
let session = false;
/** What reached the other computer's relay, and what it answers. */
let got: { method: string; path: string; headers: Headers; body: string }[] = [];
let says: (req: Request) => Response | Promise<Response> = () => Response.json({ ok: true });
const relayed = (body: Bun.BodyInit | null, headers: Record<string, string> = {}, status = 200) =>
  new Response(body, { status, headers: { [RELAYED_HEADER]: '1', ...headers } });

let db: Db;
beforeAll(() => {
  other = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    fetch: async (req) => {
      const { pathname, search } = new URL(req.url);
      if (!pathname.startsWith(`${RELAY_PREFIX}/`)) return Response.json({}, { status: 503 });
      const path = pathname.slice(RELAY_PREFIX.length) + search;
      const body = req.method === 'GET' ? '' : await req.text();
      got.push({ method: req.method, path, headers: req.headers, body });
      return says(req);
    },
  });
  running = serve({
    host: '127.0.0.1',
    port: 0,
    remote: { name: NAME, login: LOGIN },
    findSession: async () => (session ? { sessionId: 'c1', cwd: null, pid: 1 } : null),
    findAccount: async () => 'this',
    helper: none,
    master: none,
    improve: { claude: none.claude },
  });
  base = `http://127.0.0.1:${running.server.port}`;
  token = terminalToken();
  db = open();
  const computer = { name: 'Second', kind: 'server' } as const;
  const selfId = computerId();
  saveComputer(db, {
    computer: { ...computer, id: OTHER, url: `http://127.0.0.1:${other.port}` },
    selfId,
    key: null,
  });
  saveComputer(db, { computer: { ...computer, id: INWARD, url: null }, selfId, key: makeKey() });
  saveLinkKey(OTHER, key);
  cookie = createDevice(db, { name: 'Phone', login: LOGIN }).token;
});

beforeEach(() => {
  got = [];
  session = false;
  says = () => relayed('{"ok":true}', { 'Content-Type': 'application/json' });
});

afterAll(async () => {
  await running?.stop();
  await other?.stop(true);
  db?.sqlite.close();
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(HOME, { recursive: true, force: true });
});

const at = (path: string, computer = OTHER) => `/api/at/${computer}${path}`;
type Asked = { headers?: Record<string, string | null>; body?: string; signal?: AbortSignal };
const ask = (method: string, path: string, own: Record<string, string>, given: Asked) => {
  const headers = new Headers(own);
  for (const [name, value] of Object.entries(given.headers ?? {})) {
    if (value === null) headers.delete(name);
    else headers.set(name, value);
  }
  return fetch(`${base}${path}`, {
    method,
    // Whose a connection is stands for a while (peers.ts): each request has its own.
    keepalive: false,
    headers,
    body: given.body,
    signal: given.signal,
  });
};
const page = (method: string, path: string, given: Asked = {}) =>
  ask(
    method,
    path,
    { Origin: base, 'Sec-Fetch-Site': 'same-origin', 'X-Vitrine-Token': token },
    given,
  );
const phone = (method: string, path: string, given: Asked = {}) =>
  ask(
    method,
    path,
    {
      Host: NAME,
      'X-Forwarded-For': '100.64.0.9',
      'X-Forwarded-Host': NAME,
      'X-Forwarded-Proto': 'https',
      'Tailscale-User-Login': LOGIN,
      Origin: `https://${NAME}`,
      'Sec-Fetch-Site': 'same-origin',
      Cookie: `${DEVICE_COOKIE}=${cookie}`,
      'X-Vitrine-Token': token,
    },
    given,
  );
const failure = async (res: Response) => {
  const { at: said } = (await res.json()) as AtFailure;
  return [res.status, said?.why, said?.once ?? null];
};

describe('who may ask', () => {
  test('a session is refused, reads too, before anything is sent', async () => {
    session = true;
    for (const [method, path] of [
      ['GET', '/api/sessions/c1'],
      ['GET', '/files/a/b.png'],
      ['POST', PROMPT],
      ['DELETE', '/api/items/7'],
    ] as const) {
      const res = await page(method, at(path));
      expect([path, res.status, await res.json()]).toEqual([
        path,
        403,
        { error: toPage(NO_SESSION_LINKS) },
      ]);
    }
    expect(got).toEqual([]);
  });

  test('a command, a caller from outside and another site are refused', async () => {
    const command = { 'Sec-Fetch-Site': null, Origin: null };
    expect((await page('GET', at('/api/sessions/c1'), { headers: command })).status).toBe(403);
    expect((await page('POST', at(PROMPT), { headers: command, body: '{}' })).status).toBe(403);
    const site = { 'Sec-Fetch-Site': 'cross-site', Origin: null };
    expect((await page('GET', at('/files/a/b.png'), { headers: site })).status).toBe(403);
    // Opened in a tab, a file is a read of the owner's; nothing else is asked so.
    const typed = { 'Sec-Fetch-Site': 'none', Origin: null };
    expect((await page('GET', at('/files/a/b.png'), { headers: typed })).status).toBe(200);
    expect((await page('POST', at(PROMPT), { headers: typed, body: '{}' })).status).toBe(403);
    expect(got.map((g) => g.path)).toEqual(['/files/a/b.png']);
  });

  test('the terminal token is asked for where the same route here asks for it', async () => {
    const without = { 'X-Vitrine-Token': null };
    for (const [method, path, status] of [
      ['GET', '/files/a/b.png', 200],
      ['GET', '/api/events', 200],
      ['GET', '/api/sessions/c1/chat/events', 200],
      ['GET', '/api/hosted-sessions', 403],
      ['POST', PROMPT, 403],
    ] as const) {
      const res = await page(method, at(path), { headers: without });
      expect([path, res.status]).toEqual([path, status]);
      await res.body?.cancel();
    }
  });

  test('a paired device reaches there what it may use here, and says that it is one', async () => {
    expect((await phone('GET', at('/api/sessions/c1'))).status).toBe(200);
    expect((await phone('POST', at(PROMPT), { body: '{}' })).status).toBe(200);
    expect(got.map((g) => g.headers.get('x-vitrine-for'))).toEqual(['device', 'device']);
    await page('GET', at('/api/sessions/c1'));
    expect(got[2]?.headers.get('x-vitrine-for')).toBeNull();
    got = [];
    for (const [method, path] of [
      ['PUT', '/api/hosted-sessions/h1/auto-accept'],
      ['POST', '/api/hosted-sessions/remove'],
      ['GET', '/api/backup'],
      ['GET', '/api/vault'],
      ['GET', '/api/link/board'],
      ['GET', '/api/no-such-thing'],
      ['GET', '/'],
    ] as const) {
      const res = await phone(method, at(path));
      expect([path, res.status, await res.json()]).toEqual([path, 403, { error: ONLY_ON_MAC }]);
      expect(macOnlyRoute(method, at(path))).toBe(true);
    }
    expect(got).toEqual([]);
  });
});

describe('what crosses', () => {
  test('the route, its query, its body and what it reads; the key, and no cookie or token', async () => {
    const res = await page('POST', at(`${PROMPT}?x=1`), {
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'a=b',
        'X-Vitrine-Name': 'shot.png',
        [ONCE_HEADER]: 'once-0123456789',
      },
      body: '{"text":"hello"}',
    });
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    const [first] = got;
    expect(first).toMatchObject({
      method: 'POST',
      path: `${PROMPT}?x=1`,
      body: '{"text":"hello"}',
    });
    const headers = Object.fromEntries(first?.headers ?? []);
    expect(headers).toMatchObject({
      authorization: keyHeader(computerId(), key),
      'content-type': 'application/json',
      'x-vitrine-name': 'shot.png',
      'x-vitrine-once': 'once-0123456789',
    });
    for (const name of ['cookie', 'origin', 'referer', 'x-vitrine-token', 'sec-fetch-site']) {
      expect([name, name in headers]).toEqual([name, false]);
    }
  });

  test('what comes back is what a page reads, and runs nothing as this site', async () => {
    says = () =>
      relayed('<script>1</script>', {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': `${DEVICE_COOKIE}=stolen`,
        'Content-Security-Policy': 'default-src *',
        'Access-Control-Allow-Origin': '*',
        'Service-Worker-Allowed': '/',
        Refresh: '0;url=/',
        ETag: '"v1"',
      });
    const card = await page('GET', at('/api/sessions/c1'));
    const names = [...card.headers.keys()].filter((name) => name !== 'date').sort();
    expect(names).toEqual([
      'cache-control',
      'content-length',
      'content-security-policy',
      'content-type',
      'etag',
      'x-accel-buffering',
      'x-content-type-options',
    ]);
    expect(card.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    const file = await page('GET', at('/files/a/page.html'));
    expect(file.headers.get('content-security-policy')).toBe('sandbox allow-scripts');
    says = () => relayed('<x/>', { 'Content-Type': 'application/xhtml+xml' });
    const odd = await page('GET', at('/files/a/page.xhtml'));
    expect(odd.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
  });

  test('a part of a file, an unchanged answer and a refusal of the route’s own', async () => {
    says = (req) =>
      req.headers.get('range')
        ? relayed('bcd', { 'Content-Range': 'bytes 1-3/9', 'Accept-Ranges': 'bytes' }, 206)
        : req.headers.get('if-none-match')
          ? relayed(null, { ETag: '"v1"' }, 304)
          : relayed(
              '{"error":"The session is not running."}',
              { 'Content-Type': 'application/json' },
              409,
            );
    const part = await page('GET', at('/files/a/v.mp4'), { headers: { Range: 'bytes=1-3' } });
    expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([
      206,
      'bytes 1-3/9',
      'bcd',
    ]);
    const same = await page('GET', at('/api/sessions'), { headers: { 'If-None-Match': '"v1"' } });
    expect(same.status).toBe(304);
    const no = await page('POST', at('/api/hosted-sessions/h1/stop'));
    expect([no.status, await no.json()]).toEqual([409, { error: 'The session is not running.' }]);
  });

  test('an event stream as it comes; a page that closes ends it there', async () => {
    let ended = false;
    says = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start: (to) => to.enqueue(new TextEncoder().encode('event: change\ndata: {}\n\n')),
          cancel: () => {
            ended = true;
          },
        }),
        { headers: { [RELAYED_HEADER]: '1', 'Content-Type': 'text/event-stream' } },
      );
    const ending = new AbortController();
    const res = await page('GET', at('/api/events'), { signal: ending.signal });
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: change');
    ending.abort();
    await reader.read().catch(() => {});
    for (let i = 0; i < 80 && !ended; i++) await Bun.sleep(25);
    expect(ended).toBe(true);
  });
});

describe('when no route there answers', () => {
  test('never, not linked, no way to it: nothing is sent', async () => {
    expect(await failure(await page('GET', at('/api/vault')))).toEqual([409, 'never', null]);
    expect(await failure(await page('GET', at('/api/link/board')))).toEqual([409, 'never', null]);
    expect(await failure(await page('GET', at(at('/api/sessions'))))).toEqual([409, 'never', null]);
    const unknown = '44444444-4444-4444-8444-444444444444';
    expect(await failure(await page('GET', at('/api/sessions', unknown)))).toEqual([
      404,
      'unlinked',
      null,
    ]);
    expect(await failure(await page('GET', at('/api/sessions', INWARD)))).toEqual([
      409,
      'inward',
      null,
    ]);
    expect((await page('GET', at('/api/sessions', 'x'))).status).toBe(404);
    expect((await page('GET', at('/api/no-such'))).status).toBe(404);
    expect(got).toEqual([]);
  });

  test('its gate refuses: the key, the level', async () => {
    const id = 'gate-0123456789';
    const headers = { [ONCE_HEADER]: id };
    for (const [status, why] of [
      [401, 'refused'],
      [403, 'level'],
    ] as const) {
      says = () => new Response('Forbidden.\n', { status });
      expect(await failure(await page('GET', at('/api/sessions/c1')))).toEqual([409, why, null]);
      expect(await failure(await page('POST', at(PROMPT), { headers }))).toEqual([409, why, id]);
    }
  });

  test('a line that breaks under a write: not known, under the id to send again', async () => {
    let times = 0;
    says = () => {
      times++;
      return new Response('Bad Gateway', { status: 502 });
    };
    expect(await failure(await page('GET', at('/api/sessions/c1')))).toEqual([502, 'away', null]);
    const [status, why, once] = await failure(await page('POST', at(PROMPT), { body: '{}' }));
    expect([status, why]).toEqual([502, 'unknown']);
    expect(got.at(-1)?.headers.get(ONCE_HEADER)).toBe(String(once));
    // The page's own id comes back as it was given.
    const headers = { [ONCE_HEADER]: 'mine-0123456789' };
    expect((await failure(await page('POST', at(PROMPT), { headers, body: '{}' })))[2]).toBe(
      'mine-0123456789',
    );
    expect(times).toBe(3);
    expect((await page('POST', at(PROMPT), { headers: { [ONCE_HEADER]: 'x' } })).status).toBe(400);
  });

  test('JSON that breaks off half way: said in words, and no half an answer', async () => {
    // Not wrapped in a stream here, which can crash Bun as a page hangs up (sentWhileOn, gate.ts).
    const cut = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        data: (to) => {
          const head = `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n${RELAYED_HEADER}: 1`;
          to.write(`${head}\r\nContent-Length: 100\r\n\r\n{"ok":`);
          setTimeout(() => to.terminate(), 50);
        },
      },
    });
    const id = '55555555-5555-4555-8555-555555555555';
    saveComputer(db, {
      computer: { id, name: 'Third', kind: 'server', url: `http://127.0.0.1:${cut.port}` },
      selfId: computerId(),
      key: null,
    });
    saveLinkKey(id, makeKey());
    try {
      expect(await failure(await page('GET', at('/api/sessions/c1', id)))).toEqual([
        502,
        'away',
        null,
      ]);
      const [status, why] = await failure(await page('POST', at(PROMPT, id), { body: '{}' }));
      expect([status, why]).toEqual([502, 'unknown']);
    } finally {
      cut.stop(true);
    }
  });

  test('JSON still on its way as the link is ended or may do less: nothing of it is sent', async () => {
    const level = async (to: string) => {
      const headers = { 'Content-Type': 'application/json' };
      const body = JSON.stringify({ level: to });
      expect((await page('POST', `/api/computers/${OTHER}/level`, { headers, body })).status).toBe(
        200,
      );
    };
    await level('work');
    says = () => {
      const slow = new ReadableStream<Uint8Array>({
        start: (to) => to.enqueue(new TextEncoder().encode('{"ok":')),
      });
      return relayed(slow, { 'Content-Type': 'application/json' });
    };
    const asked = page('GET', at('/api/sessions/c1'));
    for (let i = 0; i < 80 && got.length === 0; i++) await Bun.sleep(25);
    await Bun.sleep(100);
    await level('look');
    expect(await failure(await asked)).toEqual([404, 'unlinked', null]);
  });

  test('a computer that is off: nothing arrived, and a write is not even sent', async () => {
    const { port } = other;
    await other.stop(true);
    try {
      expect(await failure(await page('GET', at('/api/sessions/c1')))).toEqual([502, 'away', null]);
      const [status, why] = await failure(await page('POST', at(PROMPT), { body: '{}' }));
      expect([status, why]).toEqual([502, 'away']);
    } finally {
      expect(port).toBeGreaterThan(0);
    }
  });
});

describe('the record', () => {
  test('what this computer asked of the other, each write with its answer', async () => {
    const said = (await (await page('GET', '/api/computers')).json()) as ComputersResponse;
    const actions = said.computers.find((one) => one.id === OTHER)?.actions ?? [];
    const reads = actions.filter((a) => a.method === 'GET' && a.sessionId === 'c1');
    expect(reads.map((a) => `${a.direction} ${a.path} ${a.status}`)).toEqual([
      'out /api/sessions/c1/chat/events 200',
    ]);
    const writes = actions.filter((a) => a.method === 'POST');
    expect(writes.map((a) => a.status)).toContain(502);
    expect(writes.map((a) => a.status)).toContain(200);
    expect(writes.every((a) => a.direction === 'out')).toBe(true);
  });
});
