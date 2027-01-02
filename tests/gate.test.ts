// The web server's gate (src/server/gate.ts): a request is answered only when its Host header
// names this server, and never for a page of another site, before any handler runs. The allowlist
// itself (src/core/host-names.ts), then the real server (serve()) on a temporary store: every route
// the app and the terminal bridge register, the terminal WebSocket, the event streams, the hooks'
// intake, the routes that hold the whole store, and the `vitrine` command.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computerId } from '../src/core/computer.ts';
import {
  keyHeader,
  LEVELS,
  makeKey,
  saveComputer,
  setComputerLevel,
} from '../src/core/computers.ts';
import { open } from '../src/core/db.ts';
import { createDevice } from '../src/core/devices.ts';
import { allowedNames, extraHostNames, parseHost } from '../src/core/host-names.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { HOOK_HEADER, hookSecret } from '../src/hooks/chat-hooks.ts';
import {
  COMPUTER_MAY,
  computerMay,
  LINK_PAIR,
  RELAY_MAY,
  relayAnswer,
  relayReach,
} from '../src/server/computer-may.ts';
import {
  answerWhileOn,
  asRelayed,
  callersLine,
  clip,
  DEVICE_COOKIE,
  decide,
  endedAnswer,
  type GateContext,
  GateLog,
  type GateStep,
  gate,
  heldAnswer,
  isProxied,
  LINES_IN_ALL,
  LINES_PER_VALUE,
  ONLY_ON_MAC,
  OUTSIDE_READS,
  RemoteSwitch,
  refusalSummary,
  sentWhileOn,
  traceSummary,
  type Verdict,
} from '../src/server/gate.ts';
import { ONCE_HEADER, RELAY_PREFIX, RELAYED_METHODS } from '../src/server/link/paths.ts';
import {
  covers,
  DEVICE_MAY,
  DEVICE_MAY_SETTINGS,
  MAC_ONLY,
  MAC_ONLY_SETTINGS,
  macOnlyRoute,
  routeAnswer,
} from '../src/server/mac-only.ts';
import {
  isRead,
  NO_SESSION_READS,
  NO_SESSION_TERMINALS,
  SESSION_TABLE,
  sessionAnswer,
  sessionRefusal,
  toPage,
} from '../src/server/owner-table.ts';
import { type Running, serve } from '../src/server/serve.ts';
import { SETTINGS } from '../src/shared/settings-registry.ts';
import type { ComputerLevel, KeepAwakeResponse } from '../src/shared/types.ts';
import {
  COMPUTER_NEVER,
  DECIDE_ALL,
  DECIDE_COMPUTER,
  DECIDE_DEVICE,
  DECIDE_READ,
  DEVICE_WRITES,
  EVERY_METHOD,
  SESSION_NEVER_READS,
  SESSION_READS,
} from './gate-routes.ts';
import { makeCli } from './run-cli.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-gate-'));
/** Remote access's name and login, while a test turns it on; and the board token, a marker. */
const TAILNET = 'mac.tailnet.example';
const OWNER = 'owner@example.com';
const BOARD = 'board-token-marker-5c1e';
/** Test only: the gate's checks switched off (VITRINE_GATE_SKIP=proxy,...), to prove each red. */
const STEPS: GateStep[] = [
  'host',
  'funnel',
  'computer',
  'proxy',
  'remote',
  'login',
  'origin',
  'device',
  'mac-only',
  'token',
  'off',
];
const SKIPPED = (process.env.VITRINE_GATE_SKIP ?? '').split(',');
const SKIP: ReadonlySet<GateStep> = new Set(STEPS.filter((step) => SKIPPED.includes(step)));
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
  VITRINE_BOARD_TOKEN: BOARD,
  // Remote access's way in: a program that is not there, so no real one ever runs here.
  VITRINE_TAILSCALE_BIN: join(HOME, 'no-such-program'),
};
const before = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
Object.assign(process.env, ENV);

/** What the gate answers, word for word: why, and nothing about the install. */
const MISDIRECTED = 'Misdirected request: this server does not answer to that name.\n';
const BAD_HOST = 'Bad request: the Host header is missing or is not one host name.\n';
const OTHER_SITE = 'Forbidden: a page of another site sent this request.\n';
const NO_ORIGIN = "Forbidden: a WebSocket opens only from this server's own pages.\n";
const GATE_TEXTS = [
  MISDIRECTED,
  BAD_HOST,
  OTHER_SITE,
  NO_ORIGIN,
  'Forbidden.\n',
  'Unauthorized.\n',
];

/** A page whose own name was re-pointed at 127.0.0.1 (DNS rebinding) sends its own name. */
const REBOUND = 'rebound.example';
/** What an unpaired remote caller reaches besides the shell (the gate's check 7). */
const PAIRING_OPEN = ['POST /api/remote/pair', 'GET /api/remote/whoami', 'POST /api/link/pair'];
/** Two linked computers' ids, and the keys they call with. */
const LINKED = '22222222-2222-4222-8222-222222222222';
const STRANGER = '33333333-3333-4333-8333-333333333333';
const LINK_KEY = makeKey();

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

  test('the doctor says when finding who asked last ran over its limit, and nothing else', () => {
    const now = 1_000_000 + 5 * 60_000;
    expect(traceSummary({ now })).toBeNull();
    expect(traceSummary({ now, traceOverAt: 1_000_000 }, 'darwin')).toBe(
      'did not say who asked within 1.5 s 5 min ago: that request passed for yours, whoever ' +
        'made it, and for 30 s after it another account that has the terminal token could read ' +
        'the list of sessions',
    );
    expect(traceSummary({ now, traceOverAt: 1_000_000 }, 'linux')).toBe(
      'did not say who asked within 1.5 s 5 min ago: that request passed for yours, whoever made it',
    );
  });

  test('the doctor names the way a caller is told by', () => {
    expect(callersLine('proc', null)).toBe('told from /proc');
    expect(callersLine('lsof', null)).toBe('told with lsof');
    expect(callersLine('lsof', 'did not say who asked')).toBe(
      'told with lsof, which did not say who asked',
    );
    expect(callersLine(null, null)).toStartWith('NOT told (lsof is not installed)');
  });
});

/**
 * The ten checks, one request each that only that check refuses, and the nearest that passes.
 * Remote access is on here (a RemoteSwitch only tests make): checks 3 to 8 and 10 hold only for
 * a request through the remote proxy. Prove a row red by switching its check off:
 * VITRINE_GATE_SKIP=<check> (host, funnel, proxy, remote, login, origin, device, mac-only, token,
 * off) makes that check's rows fail; with host off, the rows that lean on the remote name being
 * forgotten (10, and remote access off) fail too.
 */
describe('the ten checks, one request each', () => {
  const names = allowedNames({ listen: '127.0.0.1' });
  const book = {
    find: (token: string) =>
      token === 'paired-token'
        ? { id: 'phone-1', login: OWNER }
        : token === 'other-login-token'
          ? { id: 'phone-2', login: 'someone@example.com' }
          : null,
    seen: () => {},
  };
  /** One linked computer; its level is a test's to change. */
  let level: ComputerLevel | null = 'look';
  const seen: string[] = [];
  const computers = {
    find: (id: string, key: string) =>
      id === LINKED && key === LINK_KEY ? { id: LINKED, level } : null,
    seen: (id: string) => void seen.push(id),
  };
  const context: GateContext = {
    names,
    remote: new RemoteSwitch({ name: TAILNET, login: OWNER }),
    devices: book,
    computers,
    bridge: {
      needsToken: (p) => p.startsWith('/api/hosted-sessions') && p !== '/api/hosted-sessions/token',
      token: () => 'terminal-token',
    },
    skip: SKIP,
  };
  /** A request as the proxy brings a paired device's: every header right. */
  const remote = (path: string, change: Record<string, string | null> = {}, method = 'GET') => {
    const headers: Record<string, string> = {
      Host: TAILNET,
      'X-Forwarded-For': '100.64.0.9',
      'X-Forwarded-Host': TAILNET,
      'X-Forwarded-Proto': 'https',
      'Tailscale-User-Login': OWNER,
      'Tailscale-User-Name': 'Owner',
      Cookie: `${DEVICE_COOKIE}=paired-token`,
      ...(method === 'GET' ? {} : { Origin: `https://${TAILNET}` }),
    };
    for (const [key, value] of Object.entries(change)) {
      if (value === null) delete headers[key];
      else headers[key] = value;
    }
    return decide(
      new Request(`http://${TAILNET}${path}`, { method, headers }),
      context,
      '127.0.0.1',
    );
  };
  /** A request from this machine: a loopback peer, no proxy header. */
  const local = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
    decide(
      new Request(`http://localhost:4747${path}`, {
        method,
        headers: { Host: 'localhost:4747', ...headers },
      }),
      context,
      '127.0.0.1',
    );
  const by = (verdict: Verdict) =>
    verdict.kind === 'refused'
      ? `${verdict.refusal.status} ${verdict.refusal.check}`
      : verdict.kind;

  test('1 host: a name this server does not answer to; the remote name while remote access is on', () => {
    expect(by(local('/api/sessions', { Host: `${REBOUND}:4747` }))).toBe('421 host');
    expect(by(remote('/api/sessions', { Host: REBOUND, 'X-Forwarded-Host': REBOUND }))).toBe(
      '421 host',
    );
    expect(by(local('/api/sessions'))).toBe('local');
    expect(by(remote('/api/sessions'))).toBe('device');
  });

  test('2 funnel: anything Tailscale Funnel brought in, even from a paired device', () => {
    expect(by(remote('/api/sessions', { 'Tailscale-Funnel-Request': '?1' }))).toBe('403 funnel');
    expect(by(remote('/'))).toBe('device');
  });

  describe("computer: a link's key makes a request a linked computer's, and never more", () => {
    const board = '/api/link/board';
    const key = keyHeader(LINKED, LINK_KEY);
    /** As the other computer's Vitrine sends it, through its proxy: no page's header. */
    const linked = (
      path: string,
      change: Record<string, string | null> = {},
      method = 'GET',
    ): Verdict =>
      remote(path, { Cookie: null, Origin: null, Authorization: key, ...change }, method);

    test('its key alone lets it in: a tagged machine sends no login, another person’s is refused', () => {
      const let_in = { kind: 'computer', computer: LINKED, level: 'look', direct: false } as const;
      expect(linked(board)).toEqual(let_in);
      expect(linked(board, { 'Tailscale-User-Login': null })).toEqual(let_in);
      expect(linked('/api/link/forget', {}, 'POST')).toEqual(let_in);
      expect(by(linked(board, { 'Tailscale-User-Login': 'someone@example.com' }))).toBe(
        '403 login',
      );
    });

    test('over loopback it is the computer, not this machine', () => {
      expect(local(board, { Authorization: key })).toEqual({
        kind: 'computer',
        computer: LINKED,
        level: 'look',
        direct: true,
      });
      for (const path of ['/', '/api/sessions', '/api/hosted-sessions/token', '/api/backup']) {
        expect(by(local(path, { Authorization: key }))).toBe('403 computer');
      }
      expect(by(local('/api/settings', { Authorization: key }, 'PATCH'))).toBe('403 computer');
    });

    test('an unknown, a revoked or a broken key is nobody: never this machine, never a device', () => {
      for (const wrong of [
        keyHeader(LINKED, makeKey()),
        keyHeader(STRANGER, LINK_KEY),
        'Vitrine-Computer',
        `vitrine-computer ${LINKED}.${LINK_KEY}x`,
      ]) {
        expect(by(local(board, { Authorization: wrong }))).toBe('401 computer');
        expect(by(local('/api/sessions', { Authorization: wrong }))).toBe('401 computer');
        expect(by(linked(board, { Authorization: wrong }))).toBe('401 computer');
      }
    });

    test('nothing a browser sends goes with it', () => {
      for (const [name, value] of [
        ['Origin', `https://${TAILNET}`],
        ['Cookie', `${DEVICE_COOKIE}=paired-token`],
        ['Sec-Fetch-Site', 'same-origin'],
        ['Sec-Fetch-Mode', 'cors'],
      ] as const) {
        expect(`${name} ${by(linked(board, { [name]: value }))}`).toBe(`${name} 403 computer`);
      }
      expect(by(local(board, { Authorization: key, Origin: 'http://localhost:4747' }))).toBe(
        '403 computer',
      );
      expect(by(linked(board, { Upgrade: 'websocket' }))).toBe('403 computer');
    });

    test('of the WebSockets a terminal’s alone, relayed, from the level that gives it', () => {
      const socket = { Upgrade: 'websocket' };
      const terminal = '/api/link/relay/api/hosted-sessions/h1/terminal';
      try {
        expect(by(linked(terminal, socket))).toBe('403 computer');
        level = 'work';
        expect(by(linked(terminal, socket))).toBe('computer');
        // It carries no Origin, as no browser sends it; one that does is refused.
        expect(by(linked(terminal, { ...socket, Origin: `https://${TAILNET}` }))).toBe(
          '403 computer',
        );
        for (const path of [
          '/api/link/relay/api/events',
          '/api/link/events',
          '/api/hosted-sessions/h1/terminal',
        ]) {
          expect(`${path} ${by(linked(path, socket))}`).toBe(`${path} 403 computer`);
        }
      } finally {
        level = 'look';
      }
    });

    test('a route is relayed under its own path alone: its key reaches it no other way', () => {
      try {
        level = 'host';
        expect(by(linked('/api/link/relay/api/sessions/c1'))).toBe('computer');
        expect(by(linked('/api/sessions/c1'))).toBe('403 computer');
        // No request is taken for a relayed one unless the gate let one in first.
        const headers = { Host: 'localhost:4747', Authorization: key };
        const outer = new Request('http://localhost:4747/api/link/relay/api/vault', { headers });
        const inner = new Request('http://localhost:4747/api/sessions/c1', { headers });
        expect(gate(outer, context, '127.0.0.1')?.status).toBe(403);
        expect(asRelayed(outer, inner)).toBe(false);
        expect(by(decide(inner, context, '127.0.0.1'))).toBe('403 computer');
      } finally {
        level = 'look';
      }
    });

    test('the table refuses by default: another spelling, method or level, and linking anew', () => {
      for (const [method, path] of [
        ['HEAD', board],
        ['POST', board],
        ['GET', '/api/link/forget'],
        ['GET', '/api//link/board'],
        ['GET', '/api/link/board/'],
        ['GET', '/api/link/%62oard'],
        ['GET', '/api/computers'],
        ['POST', LINK_PAIR],
      ] as const) {
        expect(`${method} ${path} ${by(linked(path, {}, method))}`).toBe(
          `${method} ${path} 403 computer`,
        );
      }
      level = null;
      expect(by(linked(board))).toBe('403 computer');
      level = 'look';
      expect(computerMay('host', 'GET', board)).toBe(true);
      expect(computerMay('look', 'DELETE', board)).toBe(false);
    });

    test('the other checks hold for it: the name, Funnel, the proxy’s shape', () => {
      expect(by(linked(board, { Host: REBOUND, 'X-Forwarded-Host': REBOUND }))).toBe('421 host');
      expect(by(linked(board, { 'Tailscale-Funnel-Request': '?1' }))).toBe('403 funnel');
      expect(by(linked(board, { 'X-Forwarded-Proto': 'http' }))).toBe('403 remote');
      expect(by(local(board, { Authorization: key, Host: TAILNET }))).toBe('403 proxy');
    });

    test('while remote access is off it is reached over loopback alone', () => {
      const off = { ...context, remote: new RemoteSwitch() };
      const asked = (headers: Record<string, string>) =>
        by(
          decide(
            new Request(`http://localhost:4747${board}`, {
              headers: { Host: 'localhost:4747', Authorization: key, ...headers },
            }),
            off,
            '127.0.0.1',
          ),
        );
      expect(asked({ 'X-Forwarded-For': '100.64.0.9' })).toBe('403 computer');
      expect(asked({})).toBe('computer');
    });

    test('only one let in counts as seen', () => {
      seen.length = 0;
      linked(board, { 'Tailscale-User-Login': 'someone@example.com' });
      linked(board, { Authorization: keyHeader(LINKED, makeKey()) });
      linked('/api/sessions');
      expect(seen).toEqual([]);
      linked(board);
      expect(seen).toEqual([LINKED]);
    });

    test('its first request carries the code and no key: let through as an unpaired caller', () => {
      const first = { Cookie: null, Origin: null };
      expect(by(remote(LINK_PAIR, first, 'POST'))).toBe('unpaired');
      expect(by(remote(LINK_PAIR, { ...first, 'Tailscale-User-Login': null }, 'POST'))).toBe(
        '403 login',
      );
      expect(by(remote(LINK_PAIR, first))).toBe('401 device');
      expect(by(remote('/api/link/board', first))).toBe('401 device');
      expect(by(remote('/api/link/forget', first, 'POST'))).toBe('403 origin');
    });

    test('its refusals name the check, never the key', () => {
      const lines: string[] = [];
      const log = new GateLog({ write: (line) => lines.push(line) });
      const headers = { Host: 'localhost:4747', Authorization: keyHeader(STRANGER, LINK_KEY) };
      const res = gate(
        new Request(`http://localhost:4747${board}`, { headers }),
        { ...context, log },
        '127.0.0.1',
      );
      expect(res?.status).toBe(401);
      expect(lines).toEqual(['vitrine: gate refused GET /api/link/board: 401 computer (none)']);
      expect(refusalSummary(log.summary())).toContain('linked computer (1)');
    });

    test('what it holds open ends with its link; Off ends what came through the proxy alone', () => {
      const held = new RemoteSwitch({ name: TAILNET, login: OWNER });
      const ended: string[] = [];
      held.hold(LINKED, () => ended.push('proxy'));
      held.hold(LINKED, () => ended.push('loopback'), { direct: true });
      held.off();
      expect(ended).toEqual(['proxy']);
      held.hold(LINKED, () => ended.push('late'), { direct: true });
      held.endDevice(LINKED);
      expect(ended).toEqual(['proxy', 'loopback', 'late']);
      held.letBack(LINKED);
      held.hold(LINKED, () => ended.push('anew'), { direct: true });
      expect(ended).toHaveLength(3);
    });
  });

  test('3 proxy: through the proxy naming localhost; from this machine naming the remote name', () => {
    expect(
      by(remote('/api/sessions', { Host: 'localhost:4747', 'X-Forwarded-Host': 'localhost:4747' })),
    ).toBe('403 proxy');
    expect(by(local('/api/sessions', { Host: TAILNET }))).toBe('403 proxy');
    // A proxy header from a peer beyond loopback (a listen address beyond it).
    const away = decide(
      new Request(`http://${TAILNET}/api/sessions`, {
        headers: {
          Host: TAILNET,
          'X-Forwarded-For': '100.64.0.9',
          'X-Forwarded-Host': TAILNET,
          'X-Forwarded-Proto': 'https',
          'Tailscale-User-Login': OWNER,
          Cookie: `${DEVICE_COOKIE}=paired-token`,
        },
      }),
      context,
      '192.0.2.4',
    );
    expect(by(away)).toBe('403 proxy');
    expect(by(remote('/api/sessions'))).toBe('device');
  });

  test("4 remote: the proxy's shape, HTTPS and the Host it forwarded", () => {
    expect(by(remote('/api/sessions', { 'X-Forwarded-Proto': 'http' }))).toBe('403 remote');
    expect(by(remote('/api/sessions', { 'X-Forwarded-Host': 'elsewhere.example' }))).toBe(
      '403 remote',
    );
    expect(by(remote('/api/sessions', { 'X-Forwarded-Proto': null }))).toBe('403 remote');
    expect(by(remote('/api/sessions'))).toBe('device');
  });

  test("5 login: another person's, or none (a tagged machine)", () => {
    expect(by(remote('/api/sessions', { 'Tailscale-User-Login': 'someone@example.com' }))).toBe(
      '403 login',
    );
    expect(by(remote('/api/sessions', { 'Tailscale-User-Login': null }))).toBe('403 login');
    // Exactly the login recorded at On: not another case, not with a space inside.
    expect(by(remote('/api/sessions', { 'Tailscale-User-Login': OWNER.toUpperCase() }))).toBe(
      '403 login',
    );
    expect(by(remote('/api/sessions', { 'Tailscale-User-Login': 'owner @example.com' }))).toBe(
      '403 login',
    );
    expect(by(remote('/api/sessions'))).toBe('device');
    // A GitHub sign-in's login is no e-mail address (`<name>@github`): taken as it is.
    const github = new RemoteSwitch({ name: TAILNET, login: 'someone@github' });
    expect(github.on?.login).toBe('someone@github');
    const headers = {
      Host: TAILNET,
      'X-Forwarded-For': '100.64.0.9',
      'X-Forwarded-Host': TAILNET,
      'X-Forwarded-Proto': 'https',
      'Tailscale-User-Login': 'someone@github',
    };
    const asked = new Request(`http://${TAILNET}/`, { headers });
    expect(by(decide(asked, { ...context, remote: github }, '127.0.0.1'))).toBe('unpaired');
  });

  test('10 off: what a device holds after Off, or after its own Revoke, ends at once', () => {
    const remote = new RemoteSwitch({ name: TAILNET, login: OWNER }, { keepOpen: SKIP.has('off') });
    const ended: string[] = [];
    remote.endDevice('phone-1');
    remote.hold('phone-1', () => ended.push('revoked'));
    remote.hold('phone-2', () => ended.push('another'));
    expect(ended).toEqual(['revoked']);
    remote.off();
    remote.hold('phone-2', () => ended.push('after off'));
    expect(ended).toEqual(['revoked', 'another', 'after off']);
  });

  test("6 origin: another site's page; through the proxy, a write without one or a cross-site read", () => {
    expect(by(local('/api/sessions', { Origin: 'http://localhost:5173' }, 'POST'))).toBe(
      '403 origin',
    );
    expect(by(remote('/api/sessions', { Origin: 'https://evil.example' }, 'POST'))).toBe(
      '403 origin',
    );
    expect(by(remote('/api/sessions', { Origin: `http://${TAILNET}` }, 'POST'))).toBe('403 origin');
    expect(by(remote('/api/sessions', { Origin: null }, 'POST'))).toBe('403 origin');
    expect(by(remote('/api/sessions', { 'Sec-Fetch-Site': 'cross-site' }))).toBe('403 origin');
    // A link opened from another site is a navigation: its page loads; the API reads do not.
    expect(
      by(remote('/sessions', { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' })),
    ).toBe('device');
    for (const site of ['same-site', 'cross-site']) {
      const link = { 'Sec-Fetch-Site': site, 'Sec-Fetch-Mode': 'navigate' };
      expect(by(remote('/sessions', link))).toBe('device');
      for (const path of ['/api/sessions', '/API/sessions', '/files/a/b.png']) {
        expect(`${site} ${path} ${by(remote(path, link))}`).toBe(`${site} ${path} 403 origin`);
      }
    }
    // Typed into the address bar, or the page's own link: goes on.
    const typed = { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate' };
    expect(by(remote('/files/a/b.png', typed))).toBe('device');
    // From this machine a write needs no Origin (the hooks, the vault command), as before.
    expect(by(local('/api/sessions', {}, 'POST'))).toBe('local');
    expect(by(remote('/api/sessions', {}, 'POST'))).toBe('device');
  });

  test('7 device: no cookie, an unknown or revoked one, or one paired under another login', () => {
    for (const cookie of [null, `${DEVICE_COOKIE}=gone`, `${DEVICE_COOKIE}=other-login-token`]) {
      expect(by(remote('/api/sessions', { Cookie: cookie }))).toBe('401 device');
    }
    // The cookie twice: neither counts.
    expect(
      by(
        remote('/api/sessions', {
          Cookie: `${DEVICE_COOKIE}=paired-token; ${DEVICE_COOKIE}=paired-token`,
        }),
      ),
    ).toBe('401 device');
    for (const path of ['/files/x', '/api/events', '/%61pi/sessions', '//api/sessions', '/API/x']) {
      expect(`${path} ${by(remote(path, { Cookie: null }))}`).toBe(`${path} 401 device`);
    }
    // Only the app's empty shell loads without one.
    expect(by(remote('/', { Cookie: null }))).toBe('unpaired');
    expect(by(remote('/assets/x.js', { Cookie: null }))).toBe('unpaired');
    expect(by(remote('/api/sessions'))).toBe('device');
  });

  test('8 mac-only: a paired device on the Mac-only list, in any spelling; this machine passes', () => {
    for (const [method, path] of [
      ['GET', '/api/backup'],
      ['GET', '/api//backup'],
      ['GET', '/api/backup/'],
      ['GET', '/API/Backup'],
      ['GET', '/api/%62ackup'],
      ['POST', '/api/data/query'],
      ['PUT', '/api/hosted-sessions/x/auto-accept'],
      ['POST', '/api/hosted-sessions/x/backing'],
      ['POST', '/api/hosted-sessions/chat/hooks/install'],
      ['POST', '/api/skills/x/switch'],
      ['PATCH', '/api/slot/config'],
      ['POST', '/api/vault/unlock'],
      ['PUT', '/api/connections/composio'],
      ['POST', '/api/remote/on'],
      ['POST', '/api/remote/pair-code'],
      ['POST', '/api/computers/code'],
      ['POST', '/api/computers'],
      ['POST', '/api/hosted-sessions/remove-preview'],
      ['POST', '/api/hosted-sessions/remove'],
      ['DELETE', '/api/work-items/0190a0b0-0000-7000-8000-000000000001'],
      ['DELETE', '/api/trash'],
      ['DELETE', '/api/trash/7'],
    ] as const) {
      expect(`${method} ${path} ${by(remote(path, {}, method))}`).toBe(
        `${method} ${path} 403 mac-only`,
      );
    }
    expect(by(remote('/api/skills'))).toBe('device');
    expect(by(remote('/api/slot/config'))).toBe('device');
    // Any of them cuts a device or a computer off, or gives a computer less; none adds one.
    for (const path of [
      '/api/remote/devices/x/revoke',
      '/api/computers/x/revoke',
      '/api/computers/x/level',
    ]) {
      const token = { 'X-Vitrine-Token': 'terminal-token' };
      expect(`${path} ${by(remote(path, token, 'POST'))}`).toBe(`${path} device`);
    }
    expect(by(remote('/api/remote/devices'))).toBe('device');
    // The trash is a device's to read; what is in it goes back from there too.
    expect(by(remote('/api/trash'))).toBe('device');
    expect(by(remote('/api/items/7/restore', {}, 'POST'))).toBe('device');
    expect(by(local('/api/backup'))).toBe('local');
  });

  test('9 token: a bridge route without the terminal token, from anyone', () => {
    const path = '/api/hosted-sessions/x/stop';
    expect(by(local(path, {}, 'POST'))).toBe('403 token');
    expect(by(remote(path, {}, 'POST'))).toBe('403 token');
    expect(by(local(path, { 'X-Vitrine-Token': 'wrong' }, 'POST'))).toBe('403 token');
    expect(by(local(path, { 'X-Vitrine-Token': 'terminal-token' }, 'POST'))).toBe('local');
    expect(by(remote(path, { 'X-Vitrine-Token': 'terminal-token' }, 'POST'))).toBe('device');
    // The one route that hands it out needs none.
    expect(by(local('/api/hosted-sessions/token'))).toBe('local');
  });

  test('10 off: the remote name is forgotten at once and every held answer ends', () => {
    const remote = new RemoteSwitch({ name: TAILNET, login: OWNER }, { keepOpen: SKIP.has('off') });
    const ended: string[] = [];
    remote.hold('phone-1', () => ended.push('stream'));
    const release = remote.hold('phone-1', () => ended.push('released'));
    release();
    remote.hold('phone-1', () => ended.push('socket'));
    const ask = () =>
      decide(
        new Request(`http://${TAILNET}/api/sessions`, {
          headers: {
            Host: TAILNET,
            'X-Forwarded-For': '100.64.0.9',
            'X-Forwarded-Host': TAILNET,
            'X-Forwarded-Proto': 'https',
            'Tailscale-User-Login': OWNER,
            Cookie: `${DEVICE_COOKIE}=paired-token`,
          },
        }),
        { ...context, remote },
        '127.0.0.1',
      );
    expect(by(ask())).toBe('device');
    remote.off();
    expect(remote.on).toBeNull();
    expect(ended).toEqual(['stream', 'socket']);
    expect(by(ask())).toBe('421 host');
  });

  test('remote access off: a request through a proxy is outside, as before the gate', () => {
    const off: GateContext = { ...context, remote: new RemoteSwitch(null) };
    const proxied = (headers: Record<string, string>) =>
      decide(new Request('http://localhost:4747/api/sessions', { headers }), off, '127.0.0.1');
    expect(by(proxied({ Host: 'localhost:4747', 'X-Forwarded-For': '203.0.113.9' }))).toBe(
      'outside',
    );
    expect(by(proxied({ Host: 'localhost:4747', 'Tailscale-User-Login': OWNER }))).toBe('outside');
    // The remote name is no name of this server's while off.
    expect(by(proxied({ Host: TAILNET, 'X-Forwarded-For': '100.64.0.9' }))).toBe('421 host');
    expect(by(proxied({ Host: 'localhost:4747' }))).toBe('local');
    // No peer known (a test calling the gate alone): not this machine.
    expect(
      by(decide(new Request('http://localhost/x', { headers: { Host: 'localhost' } }), off)),
    ).toBe('outside');
    expect(isProxied(new Headers({ 'Tailscale-Headers-Info': 'x' }))).toBe(true);
  });

  test('10 off: a route still at work for a device is not waited for after Off or its Revoke', async () => {
    const remote = new RemoteSwitch({ name: TAILNET, login: OWNER }, { keepOpen: SKIP.has('off') });
    const slow = () => {
      const answer = Promise.withResolvers<Response | undefined>();
      return { ...answer, late: Bun.sleep(1000).then(() => 'waiting' as const) };
    };
    const [revoked, other, off] = [slow(), slow(), slow()];
    const first = answerWhileOn(remote, 'phone-1', revoked.promise);
    const second = answerWhileOn(remote, 'phone-2', other.promise);
    remote.endDevice('phone-1');
    expect(await Promise.race([first, revoked.late])).toBeNull();
    // Another device's goes on to its own answer.
    other.resolve(new Response('hello'));
    expect(await (await second)?.text()).toBe('hello');
    const third = answerWhileOn(remote, 'phone-2', off.promise);
    remote.off();
    expect(await Promise.race([third, off.late])).toBeNull();
    // What the route answers later is let go of, so a stream behind it stops.
    const cancelled: string[] = [];
    const late = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled.push('late');
      },
    });
    off.resolve(new Response(late));
    await Bun.sleep(0);
    expect(cancelled).toEqual(['late']);
    expect(endedAnswer().status).toBe(401);
  });

  test("a device's answer ends when remote access goes off", async () => {
    const remote = new RemoteSwitch({ name: TAILNET, login: OWNER }, { keepOpen: SKIP.has('off') });
    const endless = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: 1\n\n'));
        },
      }),
    );
    const held = heldAnswer(remote, 'phone-1', endless);
    const reader = held.body?.getReader();
    expect(new TextDecoder().decode((await reader?.read())?.value)).toBe('data: 1\n\n');
    remote.off();
    const ended = await Promise.race([
      reader?.read().then(
        (r) => (r.done ? 'done' : 'more'),
        () => 'ended',
      ),
      Bun.sleep(1000).then(() => 'open'),
    ]);
    expect(ended).toBe('ended');
  });

  test("a device's JSON is read whole while it is held, and sent in one piece", async () => {
    const remote = new RemoteSwitch({ name: TAILNET, login: OWNER }, { keepOpen: SKIP.has('off') });
    const json = { 'Content-Type': 'application/json; charset=utf-8', ETag: '"a"' };
    const sent = await sentWhileOn(remote, 'phone-1', new Response('{"a":1}', { headers: json }));
    // Nothing of it is open any more, so there is nothing to end.
    remote.endDevice('phone-1');
    expect([await sent.json(), sent.headers.get('etag')]).toEqual([{ a: 1 }, '"a"']);
    remote.letBack('phone-1');
    // One whose body is still on its way when the device is revoked is not sent.
    const slow = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"a":'));
      },
    });
    const late = sentWhileOn(remote, 'phone-1', new Response(slow, { headers: json }));
    remote.endDevice('phone-1');
    expect((await late).status).toBe(401);
    remote.letBack('phone-1');
    // A stream, and a body that declares its length, are ended as they are sent.
    for (const headers of [
      { 'Content-Type': 'text/event-stream' },
      { 'Content-Type': 'application/json', 'Content-Length': '100' },
    ]) {
      const open = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new Uint8Array(1)) });
      const held = await sentWhileOn(remote, 'phone-1', new Response(open, { headers }));
      remote.endDevice('phone-1');
      expect(await held.text().catch(() => 'ended')).toBe('ended');
      remote.letBack('phone-1');
    }
    // No body, nothing to hold.
    const none = new Response(null, { status: 304, headers: json });
    expect(await sentWhileOn(remote, 'phone-1', none)).toBe(none);
  });
});

describe('the Mac-only list', () => {
  test('every setting is Mac-only or says why a device may change it, never both', () => {
    const answers = SETTINGS.map(({ key }) => [
      key,
      [MAC_ONLY_SETTINGS.has(key), DEVICE_MAY_SETTINGS.has(key)].filter(Boolean).length,
    ]);
    expect(answers.filter(([, n]) => n !== 1)).toEqual([]);
    expect(MAC_ONLY_SETTINGS.size + DEVICE_MAY_SETTINGS.size).toBe(SETTINGS.length);
    for (const [key, why] of DEVICE_MAY_SETTINGS) {
      expect(`${key} ${why.length > 20}`).toBe(`${key} true`);
    }
  });

  test('what loosens a check or lifts a budget is the Mac’s; what a phone sets every day is not', () => {
    for (const key of [
      'mailboxes',
      'sessionSelfControl',
      'askSpendUsd',
      'askSpendDayUsd',
      'masterActs',
      'composioCallsPerDay',
    ] as const) {
      expect(`${key} ${MAC_ONLY_SETTINGS.has(key)}`).toBe(`${key} true`);
    }
    // Every budget, by its unit; the floor of the heavy-use notice spends nothing.
    const budgets = SETTINGS.filter((s) => s.type === 'number' && s.unit === 'USD' && s.helper);
    expect(budgets.length).toBeGreaterThan(7);
    expect(budgets.filter((s) => !MAC_ONLY_SETTINGS.has(s.key)).map((s) => s.key)).toEqual([]);
    for (const { key, group } of SETTINGS) {
      if (['mode', 'appearance', 'terminal', 'layout', 'board', 'retention'].includes(group)) {
        expect(`${key} ${DEVICE_MAY_SETTINGS.has(key)}`).toBe(`${key} true`);
      }
    }
    for (const key of [
      'voiceInput',
      'inboxMuted',
      'inboxQuiet',
      'inboxMutedSessions',
      'inboxFinishedAfterMinutes',
      'schedulerRuns',
      'wakePerDay',
    ] as const) {
      expect(`${key} ${DEVICE_MAY_SETTINGS.has(key)}`).toBe(`${key} true`);
    }
  });

  test('every Mac-only setting is one the helper never changes either, but one', () => {
    for (const key of MAC_ONLY_SETTINGS) {
      // The helper turns it off or on for the owner at the Mac; a device's words it refuses.
      if (key === 'sessionSelfControl') continue;
      expect(`${key} ${SETTINGS.find((s) => s.key === key)?.helper}`).toBe(`${key} never`);
    }
  });

  test('a rule names a route as Hono registers it', () => {
    expect(macOnlyRoute('GET', '/api/data/tables/x/rows')).toBe(true);
    expect(macOnlyRoute('HEAD', '/api/backup')).toBe(true);
    expect(macOnlyRoute('GET', '/api/skills/x')).toBe(false);
    expect(macOnlyRoute('DELETE', '/api/skills/x')).toBe(true);
    expect(macOnlyRoute('GET', '/api/projects/x/sections')).toBe(false);
    expect(macOnlyRoute('PUT', '/api/projects/x/sections/order')).toBe(true);
    expect(macOnlyRoute('GET', '/api/sessions')).toBe(false);
    // Applying improvements and Undo write Claude Code's files here; deciding does not.
    expect(macOnlyRoute('POST', '/api/improve/apply')).toBe(true);
    expect(macOnlyRoute('POST', '/api/improve/apply/ia-00000001/undo')).toBe(true);
    expect(macOnlyRoute('POST', '/api/improve/apply/batch/ab-00000001/undo')).toBe(true);
    expect(macOnlyRoute('POST', '/api/improve/changes/sg-00000001')).toBe(false);
    expect(MAC_ONLY_SETTINGS.has('improveApply')).toBe(true);
    // The loop's rules read this machine's instruction files; Prune now spends the owner's usage.
    expect(macOnlyRoute('GET', '/api/improve/rules')).toBe(true);
    expect(macOnlyRoute('POST', '/api/improve/prune')).toBe(true);
    expect(MAC_ONLY_SETTINGS.has('improvePrune')).toBe(true);
    // Audit now is a device's, as Review now is; whether audits run by themselves is not.
    expect(routeAnswer('POST', '/api/improve/audit')).toBe('device');
    expect(MAC_ONLY_SETTINGS.has('promptAudit')).toBe(true);
    // The master's check-ins: Check in now and their two settings; the chat itself is a device's.
    expect(routeAnswer('POST', '/api/master/check-in')).toBe('mac-only');
    expect(routeAnswer('GET', '/api/master')).toBe('device');
    expect(MAC_ONLY_SETTINGS.has('masterCheckIns')).toBe(true);
    expect(MAC_ONLY_SETTINGS.has('masterCheckInTimes')).toBe(true);
    // The vault's Vaultwarden accesses: their routes, under the vault's, and bw's path.
    expect(macOnlyRoute('POST', '/api/vault/vaultwarden')).toBe(true);
    expect(macOnlyRoute('POST', '/api/vault/vaultwarden/:id/test')).toBe(true);
    expect(macOnlyRoute('GET', '/api/vault/vaultwarden/entries')).toBe(true);
    expect(MAC_ONLY_SETTINGS.has('vaultBw')).toBe(true);
    expect(routeAnswer('PATCH', '/api/slot/config')).toBe('mac-only');
    expect(routeAnswer('GET', '/api/slot/config')).toBe('device');
    // Keep this Mac awake: a device reads what it does; its settings are Mac-only.
    expect(routeAnswer('GET', '/api/settings/keep-awake')).toBe('device');
    // What this computer is: a device reads it; the setting is Mac-only.
    expect(routeAnswer('GET', '/api/machine')).toBe('device');
    expect(MAC_ONLY_SETTINGS.has('thisComputer')).toBe(true);
    // The terminal's unsent text: a device reads it, so its box says that both are sent together.
    expect(routeAnswer('GET', '/api/hosted-sessions/:id/chat/draft')).toBe('device');
    expect(macOnlyRoute('GET', '/api/hosted-sessions/h1/chat/draft')).toBe(false);
    // ...and never takes it out of the Mac's box: taking it is the Mac's own.
    expect(routeAnswer('POST', '/api/hosted-sessions/:id/chat/draft/take')).toBe('mac-only');
    expect(macOnlyRoute('POST', '/api/hosted-sessions/h1/chat/draft/take')).toBe(true);
    // Taking a queued message back, as sending one: a device's too.
    expect(routeAnswer('DELETE', '/api/hosted-sessions/:id/chat/queued/:uuid')).toBe('device');
    expect(macOnlyRoute('DELETE', '/api/hosted-sessions/h1/chat/queued/u-1')).toBe(false);
    // The owner's Cancel of a sleep or an archive a session asked for itself: a device's too, as a
    // wake-up's Cancel. Asking for one is no route at all: only the session's own command does.
    expect(routeAnswer('POST', '/api/hosted-sessions/self-control/:id/cancel')).toBe('device');
    expect(macOnlyRoute('POST', '/api/hosted-sessions/self-control/s-1/cancel')).toBe(false);
    // An Agent SDK session's mode and model, and a prompt with images: a device's too. The route
    // itself refuses it a mode that asks less (tests/sdk-control-routes.test.ts).
    for (const what of ['control', 'send']) {
      expect(routeAnswer('POST', `/api/hosted-sessions/:id/sdk/${what}`)).toBe('device');
      expect(macOnlyRoute('POST', `/api/hosted-sessions/h1/sdk/${what}`)).toBe(false);
    }
    // Branch starts a session, as New session does: a device may, never looser than the defaults.
    expect(routeAnswer('POST', '/api/hosted-sessions/:id/branch')).toBe('device');
    expect(macOnlyRoute('POST', '/api/hosted-sessions/h1/branch')).toBe(false);
    // Ask is a prompt's kin: a device that may send a session one may ask it, read the answers and
    // stop it. What one may cost is the owner's setting.
    for (const [method, what] of [
      ['POST', 'ask'],
      ['POST', 'ask/stop'],
      ['GET', 'asks'],
    ] as const) {
      expect(routeAnswer(method, `/api/hosted-sessions/:id/${what}`)).toBe('device');
      expect(macOnlyRoute(method, `/api/hosted-sessions/h1/${what}`)).toBe(false);
    }
    // Rewind to before this and Restore files type into a session a device may prompt.
    for (const what of ['rewind', 'restore-files', 'sdk/files']) {
      expect(routeAnswer('POST', `/api/hosted-sessions/:id/${what}`)).toBe('device');
      expect(macOnlyRoute('POST', `/api/hosted-sessions/h1/${what}`)).toBe(false);
    }
    // Saved prompts are the owner's own texts: a device lists, uses, saves, changes and deletes them.
    const saved = '/api/hosted-sessions/chat/saved-prompts';
    expect(routeAnswer('GET', saved)).toBe('device');
    expect(routeAnswer('POST', saved)).toBe('device');
    expect(routeAnswer('PATCH', `${saved}/:id`)).toBe('device');
    expect(routeAnswer('DELETE', `${saved}/:id`)).toBe('device');
    expect(routeAnswer('POST', `${saved}/:id/used`)).toBe('device');
    expect(macOnlyRoute('DELETE', `${saved}/sp-1`)).toBe(false);
    // What follows the owner: a device marks sessions read, and reads and saves a draft, as it may
    // send a prompt to that session.
    expect(routeAnswer('POST', '/api/hosted-sessions/read-marks')).toBe('device');
    expect(macOnlyRoute('POST', '/api/hosted-sessions/read-marks')).toBe(false);
    for (const method of ['GET', 'PUT']) {
      expect(routeAnswer(method, '/api/hosted-sessions/:id/chat/kept-draft')).toBe('device');
      expect(macOnlyRoute(method, '/api/hosted-sessions/h1/chat/kept-draft')).toBe(false);
      // The Master page's draft, on the same route.
      expect(macOnlyRoute(method, '/api/hosted-sessions/master/chat/kept-draft')).toBe(false);
    }
    expect(routeAnswer('GET', '/api/nothing-like-it')).toBeNull();
    for (const [, path] of [...MAC_ONLY, ...DEVICE_MAY]) {
      expect(path === '*' || path.startsWith('/')).toBe(true);
    }
  });
});

/** What turns a device's request into one from this machine, with its terminal token. */
const LOOPBACK: Record<string, string | null> = {
  Host: 'localhost',
  'X-Forwarded-For': null,
  'X-Forwarded-Host': null,
  'X-Forwarded-Proto': null,
  'Tailscale-User-Login': null,
  Cookie: null,
  Origin: null,
};

/** A JSON answer over 1 kB on an empty store: every setting with its value. */
const LONG_ANSWER = '/api/settings';

/**
 * The real server with remote access on (test only): every route meets the gate, a paired device
 * passes but on the Mac-only list, and no answer hands a remote caller a secret. Before 'the
 * server' below, which starts its own.
 */
describe('the server with remote access on (test only)', () => {
  let running: Running;
  let base = '';
  let token = '';
  let terminal = '';
  /** The key of a linked computer, and its id. */
  let linkKey = '';
  let tracedAccounts = 0;

  beforeAll(() => {
    running = serve({
      host: '127.0.0.1',
      port: 0,
      remote: { name: TAILNET, login: OWNER },
      gateSkip: SKIP,
      // The remote proxy's process belongs to another account (on a Mac, to the system), as every
      // device's connection then does: it changes nothing for a device, paired or not.
      findAccount: async () => {
        tracedAccounts++;
        return 'other';
      },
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
      improve: { claude: async () => ({ ok: false, why: 'no claude in this test' }) },
    });
    base = `http://127.0.0.1:${running.server.port}`;
    const db = open();
    token = createDevice(db, { name: 'Test phone', login: OWNER }).token;
    linkKey = makeKey();
    saveComputer(db, {
      computer: { id: LINKED, name: 'Second', kind: 'server', url: null },
      selfId: computerId(),
      key: linkKey,
    });
    db.sqlite.close();
    terminal = terminalToken();
  });

  afterAll(async () => {
    await running?.stop();
  });

  const device = (method: string, path: string, change: Record<string, string | null> = {}) => {
    const headers: Record<string, string> = {
      Host: TAILNET,
      'X-Forwarded-For': '100.64.0.9',
      'X-Forwarded-Host': TAILNET,
      'X-Forwarded-Proto': 'https',
      'Tailscale-User-Login': OWNER,
      Cookie: `${DEVICE_COOKIE}=${token}`,
      Origin: `https://${TAILNET}`,
      'X-Vitrine-Token': terminal,
    };
    for (const [key, value] of Object.entries(change)) {
      if (value === null) delete headers[key];
      else headers[key] = value;
    }
    const bodyless = method === 'GET' || method === 'OPTIONS';
    return fetch(`${base}${path}`, {
      method,
      redirect: 'manual',
      headers: bodyless ? headers : { 'Content-Type': 'application/json', ...headers },
      body: bodyless ? undefined : '{',
    });
  };

  /** What an answer says, its headers and at most a moment of its body (a stream never ends). */
  const peek = async (res: Response) => {
    let text = [...res.headers].map(([k, v]) => `${k}: ${v}`).join('\n');
    const reader = res.body?.getReader();
    if (!reader) return text;
    const until = Date.now() + 300;
    for (;;) {
      const next = await Promise.race([
        reader.read(),
        Bun.sleep(until - Date.now()).then(() => null),
      ]);
      if (next === null || next.done) break;
      text += new TextDecoder().decode(next.value);
      if (Date.now() >= until) break;
    }
    await reader.cancel().catch(() => {});
    return text;
  };

  /** One request per registered route, params filled (as 'the server' below does). */
  const inventory = () => {
    const seen = new Map<string, { method: string; path: string }>();
    for (const route of running.routes) {
      const method = route.method === 'ALL' ? 'GET' : route.method;
      const path = route.path.replace(/:\w+(\{[^}]*\})?\??/g, 'x').replace(/\*/g, 'x');
      seen.set(`${method} ${path}`, { method, path });
    }
    return [...seen.values()];
  };

  /** What a linked computer sends, through the proxy and over loopback: its key, and no page's header. */
  const asLinked = () => ({
    proxy: {
      Cookie: null,
      Origin: null,
      'X-Vitrine-Token': null,
      Authorization: keyHeader(LINKED, linkKey),
    },
    loopback: {
      ...LOOPBACK,
      'X-Vitrine-Token': null,
      Authorization: keyHeader(LINKED, linkKey),
    },
  });

  /** Every route that answers one method: no `app.use`, and `app.all` has its own test. */
  const own = () => running.routes.filter((r) => r.method !== 'ALL');
  const named = (r: { method: string; path: string }) => `${r.method} ${r.path}`;

  test('app.all answers "not found" and nothing else', () => {
    const all = running.routes.filter((r) => r.method === 'ALL' && !r.before).map((r) => r.path);
    const undecided = all.filter((path) => !EVERY_METHOD.includes(path));
    expect(undecided.map((path) => `${path}: ${DECIDE_ALL}`)).toEqual([]);
    expect(EVERY_METHOD.filter((path) => !all.includes(path))).toEqual([]);
  });

  test('every read is named as one a session may make, or one it may not', () => {
    const reads = [
      ...new Set(
        own()
          .filter((r) => isRead(r.method))
          .map((r) => r.path),
      ),
    ];
    const undecided = reads.filter(
      (path) => !SESSION_READS.includes(path) && !SESSION_NEVER_READS.includes(path),
    );
    expect(undecided.map((path) => `GET ${path}: ${DECIDE_READ}`)).toEqual([]);
    // The table says the same, and each name is a route's, once.
    const lists = [...SESSION_READS, ...SESSION_NEVER_READS];
    expect(lists.filter((path) => !reads.includes(path))).toEqual([]);
    expect(lists.filter((path, i) => lists.indexOf(path) !== i)).toEqual([]);
    expect(SESSION_READS.filter((path) => sessionRefusal('GET', path) !== null)).toEqual([]);
    expect(SESSION_NEVER_READS.filter((path) => sessionRefusal('GET', path) === null)).toEqual([]);
  });

  test('every write a device reaches through a wide area is named', () => {
    const writes = own()
      .filter((r) => !isRead(r.method) && routeAnswer(r.method, r.path) === 'device')
      // A rule of its own names the method and the path: that is a decision already.
      .filter((r) => !DEVICE_MAY.some(([how, path]) => how === r.method && path === r.path))
      .map(named);
    const undecided = writes.filter((route) => !DEVICE_WRITES.includes(route));
    expect(undecided.map((route) => `${route}: ${DECIDE_DEVICE}`)).toEqual([]);
    expect(DEVICE_WRITES.filter((route) => !writes.includes(route))).toEqual([]);
  });

  test('every route is answered for: Mac-only, or an area a device may use', () => {
    const gaps = own()
      .filter((r) => routeAnswer(r.method, r.path) === null)
      .map((r) => `${r.method} ${r.path}`);
    expect(gaps).toEqual([]);
    // Each Mac-only rule names a route that exists.
    const stale = MAC_ONLY.filter(
      ([, rule]) =>
        !running.routes.some(
          (r) => r.path === rule || (rule.endsWith('/*') && r.path.startsWith(rule.slice(0, -1))),
        ),
    );
    expect(stale).toEqual([]);
  });

  test('every route that is no read is answered for: the owner’s, a session’s, or one with its own proof', () => {
    // A new route needs a row in src/server/owner-table.ts: `owner` when in doubt.
    const routes = own();
    const gaps = routes
      .filter((r) => !isRead(r.method) && sessionAnswer(r.method, r.path) === null)
      .map((r) => `${r.method} ${r.path}`);
    expect(gaps).toEqual([]);
    // One answer each: no two rows name the same route.
    const twice = routes
      .filter(
        (r) =>
          SESSION_TABLE.filter(({ rule }) => rule[1] === r.path && covers(rule, r.method, r.path))
            .length > 1,
      )
      .map((r) => `${r.method} ${r.path}`);
    expect(twice).toEqual([]);
    // Each row names a route that exists, and one a session may use names it alone.
    const stale = SESSION_TABLE.filter(
      ({ rule }) => !routes.some((r) => covers(rule, r.method, r.path)),
    );
    expect(stale).toEqual([]);
    const wide = SESSION_TABLE.filter(({ who, rule }) => who !== 'owner' && rule[1].endsWith('*'));
    // A linked computer's relay: each route behind it has its own answer (the test of the levels).
    expect(wide.map(({ who, rule }) => [who, ...rule])).toEqual([
      ['secret', 'writes', `${RELAY_PREFIX}/*`],
    ]);
  });

  test('every route meets the gate: without a paired device, only the shell and pairing answer', async () => {
    const open: string[] = [];
    for (const { method, path } of inventory()) {
      const res = await device(method, path, { Cookie: null });
      // Pairing's two routes answer an unpaired caller themselves (tests/remote-pairing.test.ts).
      const pairing = PAIRING_OPEN.includes(`${method} ${path}`);
      const shell = pairing || (!path.startsWith('/api') && !path.startsWith('/files'));
      const text = await peek(res);
      if (shell ? res.status === 401 : res.status !== 401 || !text.endsWith('Unauthorized.\n')) {
        open.push(`${method} ${path} ${res.status}`);
      }
    }
    expect(open).toEqual([]);
  }, 60_000);

  test('a paired device passes everywhere but the Mac-only list; no answer hands it a secret', async () => {
    const secrets = { hook: hookSecret(), board: BOARD, terminal };
    const wrong: string[] = [];
    const leaked: string[] = [];
    // Forgetting itself would revoke the device the later tests use (tests/remote-pairing.test.ts).
    for (const { method, path } of inventory().filter((r) => r.path !== '/api/remote/forget')) {
      const res = await device(method, path);
      const text = await peek(res);
      const refused = res.status === 403 && text.endsWith(JSON.stringify({ error: ONLY_ON_MAC }));
      if (macOnlyRoute(method, path) !== refused) wrong.push(`${method} ${path} ${res.status}`);
      // A device is no caller from outside: it needs no board token.
      if (text.includes(OUTSIDE_READS)) wrong.push(`${method} ${path} as from outside`);
      for (const [name, value] of Object.entries(secrets)) {
        // The terminal token's own route hands it to a paired device's page, by design.
        if (name === 'terminal' && path === '/api/hosted-sessions/token' && !refused) continue;
        if (text.includes(value)) leaked.push(`${method} ${path} ${name}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(leaked).toEqual([]);
    // Whose process carries it is not even asked (src/server/account.ts).
    expect(tracedAccounts).toBe(0);
  }, 60_000);

  test('may a linked computer? No, on every route but those its table names', async () => {
    const wrong: string[] = [];
    const allowed = COMPUTER_MAY.map(([, method, path]) => `${method} ${path}`);
    for (const { method, path } of inventory()) {
      if (allowed.includes(`${method} ${path}`)) continue;
      for (const [way, headers] of Object.entries(asLinked())) {
        const res = await device(method, path, headers);
        const text = await res.text();
        if (res.status !== 403 || text !== 'Forbidden.\n') wrong.push(`${way} ${method} ${path}`);
      }
    }
    expect(wrong).toEqual([]);
    // Each row names a route that exists; linking itself takes the code instead of the key.
    const registered = own().map(named);
    expect([...allowed, `POST ${LINK_PAIR}`].filter((r) => !registered.includes(r))).toEqual([]);
    expect(own().filter((r) => r.path.startsWith('/api/link')).length).toBe(
      allowed.length + 1 + RELAYED_METHODS.length,
    );
  }, 60_000);

  test('may a computer at Look, Work, Host have it run here? Every route is answered for', async () => {
    const routes = own();
    // By the path it is registered under: a row for `:id` answers for no fixed path beside it, though
    // a request for that one looks the same (computer-may.ts, relayAnswer).
    const undecided = (of: readonly { method: string; path: string }[]) =>
      of.filter((r) => relayAnswer(r.method, r.path) === null).map(named);
    expect(undecided(routes).map((route) => `${route}: ${DECIDE_COMPUTER}`)).toEqual([]);
    const later = [
      { method: 'GET', path: '/api/sessions/export' },
      { method: 'GET', path: '/api/projects/logins' },
      { method: 'POST', path: '/api/reminders/import' },
    ];
    expect(undecided(later)).toEqual(later.map(named));
    // What a level gives is a route that exists, by the name it is registered under.
    const given = RELAY_MAY.filter(({ may }) => may !== 'never').flatMap(({ rules }) => rules);
    const names = routes.map(named);
    expect(given.map(([how, path]) => `${how} ${path}`).filter((r) => !names.includes(r))).toEqual(
      [],
    );
    const never = COMPUTER_NEVER.flatMap(([, those]) => those);
    expect(never.filter((route) => !names.includes(route))).toEqual([]);

    const secrets = { hook: hookSecret(), board: BOARD, terminal, key: linkKey };
    const wrong: string[] = [];
    const refusedAt = new Map<string, string[]>();
    const db = open();
    try {
      for (const level of LEVELS) {
        setComputerLevel(db, LINKED, level);
        for (const route of routes) {
          const path = route.path.replace(/:\w+(\{[^}]*\})?\??/g, 'x').replace(/\*/g, 'x');
          const reach = relayReach(route.method, route.path);
          const may = reach === level || (reach === 'work' && level === 'host');
          // Refused, a route is asked for both ways; one it may have run, over loopback alone.
          const { loopback, proxy } = asLinked();
          for (const headers of may ? [loopback] : [loopback, proxy]) {
            const res = await device(route.method, `${RELAY_PREFIX}${path}`, {
              ...headers,
              [ONCE_HEADER]: crypto.randomUUID(),
            });
            const text = await peek(res);
            const refused = res.status === 403 && text.endsWith('Forbidden.\n');
            if (refused === may) wrong.push(`${level} ${named(route)} ${res.status}`);
            if (refused)
              refusedAt.set(named(route), [...(refusedAt.get(named(route)) ?? []), level]);
            if (may && !text.includes('x-vitrine-relayed: 1'))
              wrong.push(`${named(route)} unmarked`);
            for (const [name, value] of Object.entries(secrets)) {
              if (text.includes(value)) wrong.push(`${named(route)} hands over ${name}`);
            }
          }
        }
      }
    } finally {
      setComputerLevel(db, LINKED, 'look');
      db.sqlite.close();
    }
    expect(wrong).toEqual([]);
    for (const [what, those] of COMPUTER_NEVER) {
      for (const route of those) {
        expect([what, route, new Set(refusedAt.get(route))]).toEqual([
          what,
          route,
          new Set(LEVELS),
        ]);
      }
    }
  }, 120_000);

  test('a write over a link has a one-time id, and none of it runs without', async () => {
    const db = open();
    try {
      setComputerLevel(db, LINKED, 'work');
      const res = await device('POST', `${RELAY_PREFIX}/api/todo/close`, asLinked().loopback);
      expect([res.status, await res.json()]).toEqual([
        400,
        { error: 'A write over a link carries a one-time id.' },
      ]);
    } finally {
      setComputerLevel(db, LINKED, 'look');
      db.sqlite.close();
    }
  });

  test("a device's stored file answers a Range request in part, through the held body", async () => {
    mkdirSync(join(HOME, 'files', 'gate'), { recursive: true });
    writeFileSync(join(HOME, 'files', 'gate', 'clip.txt'), '0123456789');
    const part = await device('GET', '/files/gate/clip.txt', { Range: 'bytes=2-5' });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await part.text()).toBe('2345');
    const whole = await device('GET', '/files/gate/clip.txt');
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe('0123456789');
  });

  test('a device’s long JSON is sent compressed and its version still answers 304; its event stream is not', async () => {
    // Bun's fetch asks for gzip by itself and unpacks the answer; Vary and the weak version tell.
    const board = await device('GET', LONG_ANSWER);
    expect(board.status).toBe(200);
    expect(board.headers.get('vary')).toBe('Accept-Encoding');
    const etag = board.headers.get('etag') ?? '';
    expect(etag).toStartWith('W/"');
    expect(await board.json()).toHaveProperty('settings');
    const again = await device('GET', LONG_ANSWER, { 'If-None-Match': etag });
    expect(again.status).toBe(304);
    // At the Mac the same answer goes as it is.
    const here = await fetch(`${base}${LONG_ANSWER}`);
    expect(here.headers.get('vary')).toBeNull();
    expect(here.headers.get('etag')).toBe(etag.slice(2));
    await here.body?.cancel();
    const stream = await device('GET', '/api/events');
    expect(stream.headers.get('content-encoding')).toBeNull();
    expect(stream.headers.get('content-type')).toStartWith('text/event-stream');
    const reader = (stream.body as ReadableStream<Uint8Array>).getReader();
    const piece = await reader.read();
    const opening = new TextDecoder().decode(piece.value);
    expect(opening).toContain(': connected');
    // The heartbeat a device's page watches for reaches it at once and as it is.
    expect(opening).toContain('event: beat\ndata: ');
    await reader.cancel();
  });

  test('the terminal token reaches a device from its own route only', async () => {
    // Its own route hands it to a paired device's page; the walk above finds it in no other answer.
    const res = await device('GET', '/api/hosted-sessions/token');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(terminal);
  });

  test('no refused answer carries a secret, whichever check refused', async () => {
    const secrets = [hookSecret(), BOARD, terminal];
    const changes: Record<string, string | null>[] = [
      { Cookie: null },
      { 'Tailscale-User-Login': 'someone@example.com' },
      { 'X-Forwarded-Proto': 'http' },
      { 'Tailscale-Funnel-Request': '?1' },
      { Origin: 'https://evil.example' },
      { 'X-Vitrine-Token': null },
    ];
    for (const change of changes) {
      for (const path of ['/api/hosted-sessions/token', '/api/chat/hooks', '/api/settings']) {
        const res = await device('GET', path, change);
        // Let in (the token's own route needs no token): what a device may read, checked above.
        if (res.ok) {
          await res.body?.cancel();
          continue;
        }
        const text = await peek(res);
        for (const secret of secrets)
          expect(`${path} ${text.includes(secret)}`).toBe(`${path} false`);
      }
    }
  });

  test('settings: a device changes an ordinary one, never a Mac-only one; its writes are recorded', async () => {
    const patch = (body: unknown) =>
      fetch(`${base}/api/settings`, {
        method: 'PATCH',
        headers: {
          Host: TAILNET,
          'X-Forwarded-For': '100.64.0.9',
          'X-Forwarded-Host': TAILNET,
          'X-Forwarded-Proto': 'https',
          'Tailscale-User-Login': OWNER,
          Cookie: `${DEVICE_COOKIE}=${token}`,
          Origin: `https://${TAILNET}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    const refused = await patch({ autoAccept: 'everything', theme: 'dark' });
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: string }).error).toContain('autoAccept');
    const loose = await patch({ mailboxes: true, askSpendUsd: 50 });
    expect(loose.status).toBe(403);
    expect(((await loose.json()) as { error: string }).error).toBe(
      'mailboxes, askSpendUsd change only on this machine',
    );
    expect((await patch({ theme: 'dark' })).status).toBe(200);
    const db = open();
    const rows = db.sqlite
      .query(
        "SELECT method, path, status FROM device_actions WHERE path = '/api/settings' ORDER BY at",
      )
      .all();
    db.sqlite.close();
    expect(rows).toContainEqual({ method: 'PATCH', path: '/api/settings', status: 403 });
    expect(rows).toContainEqual({ method: 'PATCH', path: '/api/settings', status: 200 });
  });

  test('the user guide: a device reads its pages and searches it', async () => {
    for (const path of ['', '/search?q=pair', '/page?id=remote/pair-a-device']) {
      expect((await device('GET', `/api/guide${path}`)).status).toBe(200);
    }
  });

  test('Keep this Mac awake: a device reads what it does, never changes its settings', async () => {
    const read = await device('GET', '/api/settings/keep-awake');
    expect(read.status).toBe(200);
    expect(((await read.json()) as KeepAwakeResponse).keepAwake).toMatchObject({
      choice: 'off',
      holding: false,
      why: 'off',
    });
    for (const body of [{ keepMacAwake: 'always' }, { keepAwakeOnBattery: true }]) {
      const res = await fetch(`${base}/api/settings`, {
        method: 'PATCH',
        headers: {
          Host: TAILNET,
          'X-Forwarded-For': '100.64.0.9',
          'X-Forwarded-Host': TAILNET,
          'X-Forwarded-Proto': 'https',
          'Tailscale-User-Login': OWNER,
          Cookie: `${DEVICE_COOKIE}=${token}`,
          Origin: `https://${TAILNET}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toContain(Object.keys(body)[0] ?? '');
    }
  });

  test("10 off: a device's event stream ends, and the remote name is refused at once", async () => {
    const events = await device('GET', '/api/events');
    expect(events.status).toBe(200);
    expect(events.headers.get('content-type')).toStartWith('text/event-stream');
    const reader = events.body?.getReader();
    await reader?.read();
    running.remote.off();
    const ended = await Promise.race([
      (async () => {
        try {
          for (;;) if ((await reader?.read())?.done !== false) return 'ended';
        } catch {
          return 'ended';
        }
      })(),
      Bun.sleep(2000).then(() => 'open'),
    ]);
    if (ended === 'open') await reader?.cancel();
    expect(ended).toBe('ended');
    const after = await device('GET', '/api/sessions');
    expect(after.status).toBe(421);
    // This machine is unchanged.
    const mine = await fetch(`${base}/api/sessions`);
    expect(mine.status).toBe(200);
  });
});

/** The real server, every request of which comes from below a Claude Code session. */
describe('the server asked by a Claude Code session', () => {
  let running: Running;
  let base = '';

  beforeAll(() => {
    running = serve({
      host: '127.0.0.1',
      port: 0,
      findAccount: async () => 'this',
      findSession: async () => ({
        sessionId: 'c0ffee00-0000-4000-8000-000000000002',
        cwd: null,
        pid: 300,
      }),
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
      improve: { claude: async () => ({ ok: false, why: 'no claude in this test' }) },
    });
    base = `http://127.0.0.1:${running.server.port}`;
  });

  afterAll(async () => {
    await running?.stop();
  });

  test('each route that is no read refuses it in the table’s words, but those left to it', async () => {
    const headers = {
      'Content-Type': 'application/json',
      'Sec-Fetch-Site': 'same-origin',
      'X-Vitrine-Token': terminalToken(),
    };
    const wrong: string[] = [];
    for (const { method, path } of running.routes) {
      if (method === 'ALL' || isRead(method)) continue;
      const row = sessionAnswer(method, path);
      const asked = path.replace(/:\w+(\{[^}]*\})?\??/g, 'x').replace(/\*/g, 'x');
      const res = await fetch(`${base}${asked}`, { method, headers, body: '{' });
      const text = await res.text();
      const right =
        row?.who === 'owner'
          ? res.status === 403 && text === JSON.stringify({ error: toPage(row.why) })
          : !text.includes('A Claude Code session asked for this. Only the owner');
      if (!right) wrong.push(`${method} ${path} ${res.status} ${text.slice(0, 80)}`);
    }
    expect(wrong).toEqual([]);
    // A write no route answers is refused before `app.all` says "not found".
    for (const path of ['/api/no-such/route', '/no-such/route', '/api/hosted-sessions/x/no/such']) {
      const res = await fetch(`${base}${path}`, { method: 'POST', headers, body: '{' });
      expect([path, res.status]).toEqual([path, 403]);
      await res.body?.cancel();
    }
    // Each read it may not make is refused in the table's words; a WebSocket's upgrade is below.
    for (const path of SESSION_NEVER_READS.filter((p) => !p.endsWith('/terminal'))) {
      const res = await fetch(`${base}${path.replace(/:\w+/g, 'x')}`, { headers });
      expect([path, res.status, await res.json()]).toEqual([
        path,
        403,
        { error: toPage(sessionRefusal('GET', path) ?? '') },
      ]);
    }
    // It reads the board, and not the owner's conversations.
    expect((await fetch(`${base}/api/sessions`)).status).toBe(200);
    const chat = await fetch(`${base}/api/master`, { headers });
    expect(await chat.json()).toEqual({ error: toPage(NO_SESSION_READS) });
    // A terminal is no route of an app: its upgrade asks for itself, before it looks for the session.
    const terminal = await fetch(`${base}/api/hosted-sessions/x/terminal?wake=1`, { headers });
    expect(terminal.status).toBe(403);
    expect(await terminal.json()).toEqual({ error: toPage(NO_SESSION_TERMINALS) });
  }, 30_000);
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
      improve: { claude: async () => ({ ok: false, why: 'no claude in this test' }) },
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
      // Nor does this machine need the board token.
      const asOutside = res.status === 403 && (await res.clone().text()).includes(OUTSIDE_READS);
      if (asOutside || (await fromGate(res))) stopped.push(`${method} ${path} ${res.status}`);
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

  // Three answers, each read for the 1.5 s that `raw` keeps a connection: 4.5 s of waiting alone.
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
  }, 20_000);

  test('the event streams: refused for a foreign name, open for this server', async () => {
    for (const path of [
      '/api/events',
      '/api/sessions/x/chat/events',
      '/api/helper/stream',
      '/api/master/stream',
      '/api/map/previews',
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
      expect(((await away.json()) as { error: string }).error).toContain(
        method === 'GET' ? 'only from this machine' : OUTSIDE_READS,
      );
    }
  });

  test('from outside, every route that is no read needs the board token', async () => {
    // The bridge's own token too: without it the gate refuses its writes before anybody is asked.
    const proxied = {
      Host: own,
      'X-Forwarded-For': '203.0.113.9',
      'X-Vitrine-Token': terminalToken(),
    };
    const words = JSON.stringify({ error: OUTSIDE_READS });
    const wrong: string[] = [];
    for (const { method, path } of inventory()) {
      if (isRead(method)) continue;
      const answers = [
        await send(method, path, proxied),
        await send(method, path, { ...proxied, 'X-Vitrine-Board-Token': `${BOARD}x` }),
        await send(method, path, { ...proxied, 'X-Vitrine-Board-Token': BOARD }),
      ];
      const said = await Promise.all(
        answers.map(async (res) => res.status === 403 && (await res.text()) === words),
      );
      if (said.join() !== 'true,true,false') wrong.push(`${method} ${path} ${said}`);
    }
    expect(wrong).toEqual([]);
    const read = await send('GET', '/api/sessions', proxied);
    expect(read.status).toBe(200);
    await read.body?.cancel();
  }, 60_000);

  test('the vitrine command reaches the server; doctor names the extra host names', async () => {
    const cli = makeCli('vitrine-gate-cli-', 'gate-cli');
    try {
      const env = {
        VITRINE_HOST: '127.0.0.1',
        VITRINE_PORT: String(port),
        VITRINE_URL: '',
        VITRINE_ALLOWED_HOSTS: 'proxy.example,Bad/Entry',
      };
      const plain = await cli.run(['doctor'], { env, deadlineMs: 30_000 });
      // The timings are asked for; without the flag their line says how.
      expect(plain.out).not.toMatch(/^(busiest|parts) /m);
      expect(plain.out).toMatch(/^load .*; what took longest: vitrine doctor --timings$/m);
      const ran = await cli.run(['doctor', '--timings'], { env, deadlineMs: 30_000 });
      expect(ran.out).toContain(`up at http://localhost:${port}`);
      expect(ran.out).toMatch(
        /host names +localhost, 127\.0\.0\.1, \[::1\]; extra: proxy\.example/,
      );
      expect(ran.out).toContain('ignored in allowed hosts: Bad/Entry');
      // The requests the tests above sent under a foreign name, counted since the server started.
      expect(ran.out).toMatch(
        new RegExp(
          `gate +\\d+ refused since the server started .+ ago: .*${REBOUND}:\\d+ \\(Host, \\d+\\)`,
        ),
      );
      // What kept the server busy (src/server/load-log.ts), from the same answer.
      expect(ran.out).toMatch(
        /load +\d+ slow requests? \(over 1000 ms\), \d+ loop lags? \(over 500 ms\), \d+ slow tasks? \(over 250 ms\) since the server started/,
      );
      // What each route and task took in all: routes by their pattern, no path of a request.
      expect(ran.out).toMatch(/busiest +\S.* in \d+ runs?, [\d.]+ ms each/);
    } finally {
      rmSync(cli.home, { recursive: true, force: true });
    }
  }, 40_000);
});
