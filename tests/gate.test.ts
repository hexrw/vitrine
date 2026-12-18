// The web server's gate (src/server/gate.ts): a request is answered only when its Host header
// names this server, and never for a page of another site, before any handler runs. The allowlist
// itself (src/core/host-names.ts), then the real server (serve()) on a temporary store: every route
// the app and the terminal bridge register, the terminal WebSocket, the event streams, the hooks'
// intake, the routes that hold the whole store, and the `vitrine` command.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allowedNames, extraHostNames, parseHost } from '../src/core/host-names.ts';
import { HOOK_HEADER, hookSecret } from '../src/hooks/chat-hooks.ts';
import {
  clip,
  GateLog,
  gate,
  LINES_IN_ALL,
  LINES_PER_VALUE,
  refusalSummary,
} from '../src/server/gate.ts';
import { type Running, serve } from '../src/server/serve.ts';
import { makeCli } from './run-cli.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-gate-'));
const ENV = {
  VITRINE_HOME: HOME,
  CLAUDE_CONFIG_DIR: join(HOME, 'claude'),
  VITRINE_URL: 'https://board.example.ts.net',
  VITRINE_ALLOWED_HOSTS: 'proxy.example, Bad/Entry',
  VITRINE_PROVIDER_SYNC: 'off',
  // GET /api/connections lists the machine's gh and glab logins: never this machine's in a test.
  VITRINE_TOKEN_HELPERS: 'off',
  VITRINE_GITHUB_TOKEN: '',
  VITRINE_GITLAB_TOKEN: '',
  VITRINE_JIRA_TOKEN: '',
};
const before = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
Object.assign(process.env, ENV);

/** What the gate answers, word for word: why, and nothing about the install. */
const MISDIRECTED = 'Misdirected request: this server does not answer to that name.\n';
const BAD_HOST = 'Bad request: the Host header is missing or is not one host name.\n';
const OTHER_SITE = 'Forbidden: a page of another site sent this request.\n';
const NO_ORIGIN = "Forbidden: a WebSocket opens only from this server's own pages.\n";
const GATE_TEXTS = [MISDIRECTED, BAD_HOST, OTHER_SITE, NO_ORIGIN];

/** A page whose own name was re-pointed at 127.0.0.1 (DNS rebinding) sends its own name. */
const REBOUND = 'rebound.example';

describe('the allowlist', () => {
  const names = allowedNames({
    listen: '127.0.0.1',
    url: 'https://Board.Example.ts.net./',
    extra: ['proxy.example', 'Bad/Entry'],
  });
  const allowed = (header: string | null) => {
    const host = parseHost(header);
    return host !== null && names.has(host.name);
  };

  test('loopback names, in any case, with a trailing dot, with or without a port', () => {
    for (const header of [
      'localhost:4747',
      'localhost',
      'LocalHost:4747',
      'localhost.:4747',
      '127.0.0.1:4747',
      '127.0.0.1',
      '[::1]:4747',
      '[::1]',
      '[0:0:0:0:0:0:0:1]:4747',
    ]) {
      expect(`${header}: ${allowed(header)}`).toBe(`${header}: true`);
    }
  });

  test('the name people open and the extra names', () => {
    for (const header of ['board.example.ts.net', 'BOARD.example.ts.net.', 'proxy.example:8443']) {
      expect(`${header}: ${allowed(header)}`).toBe(`${header}: true`);
    }
  });

  test('any other name or address is refused', () => {
    for (const header of [
      `${REBOUND}:4747`,
      'localhost.rebound.example:4747',
      'localhostx:4747',
      'x.localhost:4747',
      '192.168.1.20:4747',
      '127.0.0.2:4747',
      '[fd7a:115c:a1e0::1]:4747',
      '[::ffff:127.0.0.1]:4747',
      'example.ts.net',
      'bad/entry',
    ]) {
      expect(`${header}: ${allowed(header)}`).toBe(`${header}: false`);
    }
  });

  test('a missing or malformed Host is no name at all', () => {
    for (const header of [
      null,
      '',
      ' localhost',
      'localhost:',
      'localhost:0',
      'localhost:65536',
      'localhost:4747:1',
      'localhost:4747, rebound.example',
      'local host',
      'localhost/x',
      'me@localhost',
      '[::1',
      '[::1%25lo0]',
      '.',
    ]) {
      expect(`${header}: ${JSON.stringify(parseHost(header))}`).toBe(`${header}: null`);
    }
  });

  test('the port: any valid one; the name decides (a dev proxy forwards its own port)', () => {
    expect(parseHost('localhost:4747')).toEqual({ name: 'localhost', port: 4747 });
    expect(parseHost('[::1]')).toEqual({ name: '::1', port: null });
    expect(allowed('localhost:5173')).toBe(true);
    expect(allowed('127.0.0.1:1')).toBe(true);
  });

  test('the address the server listens on', () => {
    expect(allowedNames({ listen: '192.168.1.20' }).has('192.168.1.20')).toBe(true);
    expect(allowedNames({ listen: '192.168.1.20' }).has('192.168.1.21')).toBe(false);
    expect(allowedNames({ listen: 'Box.Example.' }).has('box.example')).toBe(true);
    expect([...allowedNames({ listen: '127.0.0.1' })].sort()).toEqual([
      '127.0.0.1',
      '::1',
      'localhost',
    ]);
  });

  test('extra names: VITRINE_ALLOWED_HOSTS, else allowedHosts in config.json; none by default', () => {
    expect(extraHostNames()).toEqual({ names: ['proxy.example'], ignored: ['Bad/Entry'] });
    const env = process.env.VITRINE_ALLOWED_HOSTS;
    try {
      delete process.env.VITRINE_ALLOWED_HOSTS;
      expect(extraHostNames()).toEqual({ names: [], ignored: [] });
      writeFileSync(
        join(HOME, 'config.json'),
        JSON.stringify({ allowedHosts: ['Board.Example.Com.', 'mac.local:8080', 7] }),
      );
      expect(extraHostNames()).toEqual({
        names: ['board.example.com', 'mac.local'],
        ignored: ['7'],
      });
    } finally {
      rmSync(join(HOME, 'config.json'), { force: true });
      process.env.VITRINE_ALLOWED_HOSTS = env;
    }
  });
});

describe('the gate, in order', () => {
  const names = allowedNames({ listen: '127.0.0.1' });
  const answer = async (headers: Record<string, string>, method = 'GET') => {
    const res = gate(new Request('http://127.0.0.1/api/sessions', { method, headers }), { names });
    return res ? `${res.status} ${res.headers.get('content-type')} ${await res.text()}` : 'through';
  };

  test('Host first: a foreign name is misdirected, a missing one a bad request', async () => {
    expect(await answer({ Host: `${REBOUND}:4747` })).toBe(
      `421 text/plain; charset=utf-8 ${MISDIRECTED}`,
    );
    // The name is checked before the Origin, which a rebound page sends matching its Host.
    expect(await answer({ Host: REBOUND, Origin: `http://${REBOUND}` }, 'POST')).toStartWith('421');
    expect(await answer({})).toBe(`400 text/plain; charset=utf-8 ${BAD_HOST}`);
  });

  test("then Origin: when sent it is this server's, on reads as on writes", async () => {
    expect(await answer({ Host: 'localhost:4747' })).toBe('through');
    expect(await answer({ Host: 'localhost:4747', Origin: 'http://localhost:4747' })).toBe(
      'through',
    );
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:4747', 'null']) {
      expect(await answer({ Host: 'localhost:4747', Origin: origin })).toBe(
        `403 text/plain; charset=utf-8 ${OTHER_SITE}`,
      );
    }
    const ws = { Host: 'localhost:4747', Upgrade: 'websocket', Connection: 'Upgrade' };
    expect(await answer(ws)).toBe(`403 text/plain; charset=utf-8 ${NO_ORIGIN}`);
    expect(await answer({ ...ws, Origin: 'http://localhost:4747' })).toBe('through');
  });
});

describe('refusals in the log', () => {
  const names = allowedNames({ listen: '127.0.0.1' });
  /** A gate with its own log, a clock the test moves, and the lines it wrote. */
  const logged = () => {
    const lines: string[] = [];
    let now = 1_000_000;
    const log = new GateLog({ write: (line) => lines.push(line), now: () => now });
    const ask = (url: string, headers: Record<string, string>, init: RequestInit = {}) =>
      gate(new Request(url, { ...init, headers }), { names, log });
    return { lines, log, ask, wait: (ms: number) => (now += ms) };
  };

  test('one line each: the request without its query, the status, the check and the value', () => {
    const { lines, ask } = logged();
    ask(
      'http://127.0.0.1/api/backup?token=QUERY-TOKEN',
      {
        Host: `${REBOUND}:4747`,
        Cookie: 'sid=COOKIE-VALUE',
        Authorization: 'Bearer HEADER-TOKEN',
        'Content-Type': 'text/plain',
      },
      { method: 'POST', body: 'BODY-SECRET' },
    );
    ask('http://127.0.0.1/api/sessions', { Host: 'localhost:4747', Origin: 'http://evil.example' });
    ask('http://127.0.0.1/', {});
    ask('http://127.0.0.1/api/hosted-sessions/x/terminal', {
      Host: 'localhost:4747',
      Upgrade: 'websocket',
      Connection: 'Upgrade',
    });
    ask('http://127.0.0.1/api/sessions', { Host: 'localhost:4747' });
    expect(lines).toEqual([
      `vitrine: gate refused POST /api/backup: 421 host "${REBOUND}:4747"`,
      'vitrine: gate refused GET /api/sessions: 403 origin "http://evil.example"',
      'vitrine: gate refused GET /: 400 host (none)',
      'vitrine: gate refused GET /api/hosted-sessions/x/terminal: 403 origin (none)',
    ]);
    expect(lines.join('\n')).not.toMatch(/QUERY-TOKEN|COOKIE-VALUE|HEADER-TOKEN|BODY-SECRET/);
  });

  test('a value is clipped and loses control and format characters; so is the path', () => {
    const { lines, ask } = logged();
    const long = `${'a'.repeat(100)}.example`;
    ask(`http://127.0.0.1/${'p'.repeat(200)}`, { Host: long });
    ask('http://127.0.0.1/x', { Host: 'localhost:4747', Origin: 'http://a\u001b[31mb\tc.example' });
    expect(lines[0]).toBe(
      `vitrine: gate refused GET /${'p'.repeat(119)}…: 421 host "${'a'.repeat(64)}…"`,
    );
    expect(lines[1]).toBe('vitrine: gate refused GET /x: 403 origin "http://a[31mbc.example"');
    expect(clip('a\u202eb\u2028c\u0000d', 10)).toBe('abcd');
    expect(clip('😀'.repeat(5), 2)).toBe('😀😀…');
  });

  test(`at most ${LINES_PER_VALUE} lines a minute for one value, then how many were held`, () => {
    const { lines, ask, wait } = logged();
    for (let i = 0; i < 50; i++) ask('http://127.0.0.1/api/events', { Host: `${REBOUND}:4747` });
    ask('http://127.0.0.1/api/events', { Host: 'other.example' });
    expect(lines).toHaveLength(LINES_PER_VALUE + 1);
    wait(60_000);
    ask('http://127.0.0.1/api/events', { Host: `${REBOUND}:4747` });
    expect(lines.at(-1)).toBe(
      `vitrine: gate refused GET /api/events: 421 host "${REBOUND}:4747" (47 more like it not logged)`,
    );
  });

  test(`at most ${LINES_IN_ALL} lines a minute in all, however many values`, () => {
    const { lines, ask, log } = logged();
    for (let i = 0; i < 200; i++) ask('http://127.0.0.1/', { Host: `n${i}.example` });
    expect(lines).toHaveLength(LINES_IN_ALL);
    // Every one counted all the same: the first 50 names by name, the rest together.
    const summary = log.summary();
    expect(summary.refused).toBe(200);
    expect(summary.names).toHaveLength(50);
    expect(summary.others).toBe(150);
  });

  test('the count since the server started, by name, the most refused first, and in words', () => {
    const { ask, log, wait } = logged();
    expect(refusalSummary(log.summary())).toBe(
      'none refused since the server started under a minute ago',
    );
    for (let i = 0; i < 4; i++) ask('http://127.0.0.1/', { Host: `${REBOUND}:4747` });
    ask('http://127.0.0.1/', { Host: 'localhost:4747', Origin: 'http://evil.example' });
    ask('http://127.0.0.1/', {});
    wait(2 * 3_600_000);
    const summary = log.summary();
    expect(summary).toEqual({
      since: 1_000_000,
      refused: 6,
      names: [
        { check: 'host', status: 421, value: `${REBOUND}:4747`, count: 4, lastAt: 1_000_000 },
        { check: 'origin', status: 403, value: 'http://evil.example', count: 1, lastAt: 1_000_000 },
        { check: 'host', status: 400, value: '(none)', count: 1, lastAt: 1_000_000 },
      ],
      others: 0,
      now: 1_000_000 + 2 * 3_600_000,
    });
    expect(refusalSummary(summary)).toBe(
      `6 refused since the server started 2 h ago: ${REBOUND}:4747 (Host, 4), ` +
        'http://evil.example (Origin, 1), no Host (1)',
    );
  });
});

describe('the server', () => {
  let running: Running;
  let base = '';
  let port = 0;
  let own = '';

  beforeAll(() => {
    running = serve({
      host: '127.0.0.1',
      port: 0,
      helper: {
        sdk: async () => {
          throw new Error('no helper runs in this test');
        },
        claude: async () => ({ ok: false, why: 'no claude in this test' }),
      },
      master: {
        sdk: async () => {
          throw new Error('no master runs in this test');
        },
        claude: async () => ({ ok: false, why: 'no claude in this test' }),
      },
    });
    port = Number(running.server.port);
    base = `http://127.0.0.1:${port}`;
    own = `127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await running?.stop();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(HOME, { recursive: true, force: true });
  });

  /** One request per route: params and wildcards filled, a body that is not JSON on a write. */
  const inventory = () => {
    const seen = new Map<string, { method: string; path: string }>();
    for (const route of running.routes) {
      const method = route.method === 'ALL' ? 'GET' : route.method;
      const path = route.path.replace(/:\w+(\{[^}]*\})?\??/g, 'x').replace(/\*/g, 'x');
      seen.set(`${method} ${path}`, { method, path });
    }
    return [...seen.values()];
  };

  const send = (method: string, path: string, headers: Record<string, string>) => {
    const bodyless = method === 'GET' || method === 'OPTIONS';
    return fetch(`${base}${path}`, {
      method,
      redirect: 'manual',
      headers: bodyless ? headers : { 'Content-Type': 'application/json', ...headers },
      body: bodyless ? undefined : '{',
    });
  };

  /** An answer of the gate's: one of its texts, never JSON. */
  const fromGate = async (res: Response) =>
    (res.headers.get('content-type') ?? '').startsWith('text/plain') &&
    GATE_TEXTS.includes(await res.clone().text());

  test('every route refuses a name that is not this server', async () => {
    const routes = inventory();
    // The app's routes, the bridge's, the helper's and the terminal WebSocket.
    for (const path of [
      '/api/backup',
      '/api/data/query',
      '/api/events',
      '/api/hooks/x',
      '/api/hosted-sessions/x/terminal',
      '/api/helper/stream',
      '/api/master/stream',
      '/api/master/memory',
      '/api/reminders',
      '/api/reminders/x/snooze',
      '/api/routines',
      '/api/routines/x/run',
      '/api/suggestions',
      '/api/suggestions/x/withdraw',
      '/api/sessions/x/suggestions',
      '/api/connections',
      '/api/connections/x/x/move',
      '/files/x',
      '/x',
    ]) {
      expect(routes.map((r) => r.path)).toContain(path);
    }
    expect(routes.length).toBeGreaterThan(150);
    const open: string[] = [];
    for (const { method, path } of routes) {
      const res = await send(method, path, { Host: `${REBOUND}:${port}` });
      // An answer that is not the refusal may be an endless stream: never read it.
      if (res.status !== 421) await res.body?.cancel();
      if (res.status !== 421 || (await res.text()) !== MISDIRECTED) {
        open.push(`${method} ${path} ${res.status}`);
      }
    }
    expect(open).toEqual([]);
  }, 30_000);

  test('every route goes on to its handler when Host is this server, and sends no CORS header', async () => {
    const stopped: string[] = [];
    const cors: string[] = [];
    for (const { method, path } of inventory()) {
      const res = await send(method, path, { Host: own });
      if (await fromGate(res)) stopped.push(`${method} ${path} ${res.status}`);
      for (const header of res.headers.keys()) {
        if (header.startsWith('access-control-')) cors.push(`${method} ${path} ${header}`);
      }
      await res.body?.cancel();
    }
    expect(stopped).toEqual([]);
    expect(cors).toEqual([]);
  }, 30_000);

  test("a read from another site's page is refused; a preflight gets no CORS answer", async () => {
    const other = { Host: own, Origin: `http://${REBOUND}:${port}` };
    for (const method of ['GET', 'OPTIONS', 'POST']) {
      const res = await send(method, '/api/sessions', other);
      expect(`${method} ${res.status} ${await res.text()}`).toBe(`${method} 403 ${OTHER_SITE}`);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
    const mine = await send('GET', '/api/sessions', { Host: own, Origin: `http://${own}` });
    expect(mine.status).toBe(200);
  });

  /** A raw request on its own connection: what no fetch sends (no Host, two, an upgrade). */
  async function raw(head: string): Promise<{ status: number; text: string }> {
    const answer = await new Promise<string>((resolve) => {
      let out = '';
      const socket = connect(port, '127.0.0.1', () => socket.write(`${head}\r\n`));
      socket.on('data', (chunk) => {
        out += chunk.toString();
      });
      socket.on('close', () => resolve(out));
      setTimeout(() => socket.destroy(), 1500);
    });
    const status = Number(/^HTTP\/1\.1 (\d{3})/.exec(answer)?.[1] ?? 0);
    return { status, text: answer.slice(answer.indexOf('\r\n\r\n') + 4) };
  }

  test('a request without Host (HTTP/1.0), with two or with an empty one: 400', async () => {
    expect(await raw('GET /api/backup HTTP/1.0\r\n')).toEqual({ status: 400, text: BAD_HOST });
    expect(
      await raw(
        `GET /api/backup HTTP/1.1\r\nHost: ${own}\r\nHost: ${REBOUND}\r\nConnection: close\r\n`,
      ),
    ).toEqual({ status: 400, text: BAD_HOST });
    expect(await raw('GET /api/backup HTTP/1.1\r\nHost: \r\nConnection: close\r\n')).toEqual({
      status: 400,
      text: BAD_HOST,
    });
  });

  test("the terminal WebSocket: a foreign name, then no Origin, refused; this server's goes on", async () => {
    const token = (await (await fetch(`${base}/api/hosted-sessions/token`)).json()) as {
      token: string;
    };
    const upgrade = (host: string, origin?: string) =>
      raw(
        [
          `GET /api/hosted-sessions/x/terminal?token=${token.token} HTTP/1.1`,
          `Host: ${host}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
          'Sec-WebSocket-Version: 13',
          ...(origin ? [`Origin: ${origin}`] : []),
          '',
        ].join('\r\n'),
      );
    expect(await upgrade(`${REBOUND}:${port}`, `http://${REBOUND}:${port}`)).toMatchObject({
      status: 421,
      text: MISDIRECTED,
    });
    expect(await upgrade(own)).toMatchObject({ status: 403, text: NO_ORIGIN });
    // Past the gate: the bridge's own checks pass and it finds no session called x.
    const through = await upgrade(own, `http://${own}`);
    expect(through.status).toBe(404);
    expect(through.text).toContain('no session x');
  });

  test('the event streams: refused for a foreign name, open for this server', async () => {
    for (const path of [
      '/api/events',
      '/api/sessions/x/chat/events',
      '/api/helper/stream',
      '/api/master/stream',
    ]) {
      const res = await send('GET', path, { Host: `${REBOUND}:${port}` });
      if (res.status !== 421) await res.body?.cancel();
      expect(`${path} ${res.status}`).toBe(`${path} 421`);
      expect(await res.text()).toBe(MISDIRECTED);
    }
    const events = await send('GET', '/api/events', { Host: own });
    expect(events.status).toBe(200);
    expect(events.headers.get('content-type')).toStartWith('text/event-stream');
    await events.body?.cancel();
  });

  test("the hooks' intake takes Claude Code's request to http://127.0.0.1:<port>", async () => {
    const hook = (host: string) =>
      fetch(`${base}/api/hooks/MessageDisplay`, {
        method: 'POST',
        headers: { Host: host, 'Content-Type': 'application/json', [HOOK_HEADER]: hookSecret() },
        body: JSON.stringify({
          hook_event_name: 'MessageDisplay',
          session_id: 'abc',
          transcript_path: '/nowhere/abc.jsonl',
        }),
      });
    for (const host of [own, `localhost:${port}`]) {
      const res = await hook(host);
      expect(`${host} ${res.status} ${await res.text()}`).toBe(`${host} 200 `);
    }
    expect((await hook(`${REBOUND}:${port}`)).status).toBe(421);
  });

  test('the whole store (backup, data, SQL) opens only from this machine', async () => {
    const proxied = { Host: own, 'X-Forwarded-For': '203.0.113.9' };
    for (const [method, path] of [
      ['GET', '/api/backup'],
      ['GET', '/api/data/tables'],
      ['POST', '/api/data/query'],
    ] as const) {
      const local = await send(method, path, { Host: own });
      expect(`${path} ${local.status === 403}`).toBe(`${path} false`);
      await local.body?.cancel();
      const away = await send(method, path, proxied);
      expect(`${path} ${away.status}`).toBe(`${path} 403`);
      expect(((await away.json()) as { error: string }).error).toContain('only from this machine');
    }
  });

  test('the vitrine command reaches the server; doctor names the extra host names', async () => {
    const cli = makeCli('vitrine-gate-cli-', 'gate-cli');
    try {
      const ran = await cli.run(['doctor'], {
        env: {
          VITRINE_HOST: '127.0.0.1',
          VITRINE_PORT: String(port),
          VITRINE_URL: '',
          VITRINE_ALLOWED_HOSTS: 'proxy.example,Bad/Entry',
        },
        deadlineMs: 30_000,
      });
      expect(ran.out).toContain(`up at http://localhost:${port}`);
      expect(ran.out).toMatch(
        /host names +localhost, 127\.0\.0\.1, \[::1\]; extra: proxy\.example/,
      );
      expect(ran.out).toContain('ignored in allowed hosts: Bad/Entry');
      // The requests the tests above sent under a foreign name, counted since the server started.
      expect(ran.out).toMatch(
        new RegExp(
          `gate +\\d+ refused since the server started .+ ago: ${REBOUND}:\\d+ \\(Host, \\d+\\)`,
        ),
      );
      // What kept the server busy (src/server/load-log.ts), from the same answer.
      expect(ran.out).toMatch(
        /load +\d+ slow requests? \(over 1000 ms\), \d+ loop lags? \(over 500 ms\), \d+ slow tasks? \(over 250 ms\) since the server started/,
      );
    } finally {
      rmSync(cli.home, { recursive: true, force: true });
    }
  }, 40_000);
});
