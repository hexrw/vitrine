// The linked computers' routes for this computer's page (src/server/computer-routes.ts), through the
// real serve() with a way in that is a fake: who may make a code, link, look and end a link; that
// the code is a computer's alone and goes with remote access; and that nothing runs while no
// computer is linked. Linking itself is tests/link-pairing.test.ts's.
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computerFile, computerId } from '../src/core/computer.ts';
import { keyHeader, linksFile, makeKey, saveComputer } from '../src/core/computers.ts';
import { open } from '../src/core/db.ts';
import { createDevice } from '../src/core/devices.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { COMPUTERS_PAGE_ONLY } from '../src/server/computer-routes.ts';
import { DEVICE_COOKIE, ONLY_ON_MAC } from '../src/server/gate.ts';
import { linksFolder } from '../src/server/link/heard.ts';
import { NO_SESSION_LINKS, toPage } from '../src/server/owner-table.ts';
import { NOT_TOLD } from '../src/server/peers.ts';
import type { WayIn } from '../src/server/remote/way-in.ts';
import { type Running, serve } from '../src/server/serve.ts';
import type {
  ComputerCodeResponse,
  ComputerRevokeResponse,
  ComputersResponse,
  RemotePairCodeResponse,
} from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-computer-routes-'));
const NAME = 'mac.tailnet.example';
const LOGIN = 'owner@example.com';
const OTHER = '22222222-2222-4222-8222-222222222222';
const THIRD = '33333333-3333-4333-8333-333333333333';
const ENV = {
  VITRINE_HOME: HOME,
  CLAUDE_CONFIG_DIR: join(HOME, 'claude'),
  VITRINE_PROVIDER_SYNC: 'off',
  VITRINE_TOKEN_HELPERS: 'off',
  VITRINE_TAILSCALE_BIN: join(HOME, 'no-such-program'),
};
const before = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
Object.assign(process.env, ENV);

const ready = { ok: true, value: { name: NAME, login: LOGIN } } as const;
let served = false;
const way: WayIn = {
  label: 'a fake way in',
  offByHand: 'none',
  check: async () => ready,
  on: async () => {
    served = true;
    return ready;
  },
  off: async () => {
    served = false;
    return { ok: true, value: null };
  },
  status: async () => (served ? { state: 'ours', name: NAME } : { state: 'none' }),
};
const none = {
  sdk: async () => {
    throw new Error('no agent runs in this test');
  },
  claude: async () => ({ ok: false, why: 'no claude in this test' }) as const,
};

let running: Running;
let base = '';
let token = '';
/** Whose process makes the requests: the owner's, or a Claude Code session's. */
let session = false;
/** How many of the next looks at who asks tell nothing: the trace failed though the caller is here. */
let blind = 0;

beforeAll(() => {
  running = serve({
    host: '127.0.0.1',
    port: 0,
    way,
    findSession: async () => {
      if (blind > 0) {
        blind--;
        return 'gone';
      }
      return session ? { sessionId: 'c1', cwd: null, pid: 1 } : null;
    },
    findAccount: async () => 'this',
    helper: none,
    master: none,
    improve: { claude: none.claude },
  });
  base = `http://127.0.0.1:${running.server.port}`;
  token = terminalToken();
});

afterAll(async () => {
  await running?.stop();
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(HOME, { recursive: true, force: true });
});

/** This board's own page here; `command`: without what a browser sends. */
const page = (method: string, path: string, body?: unknown, { command = false } = {}) => {
  const own = `127.0.0.1:${running.server.port}`;
  return fetch(`${base}${path}`, {
    method,
    // Whose a connection is stands for a while (peers.ts): each request has its own.
    keepalive: false,
    headers: {
      Host: own,
      ...(command ? {} : { Origin: `http://${own}`, 'Sec-Fetch-Site': 'same-origin' }),
      'Content-Type': 'application/json',
      'X-Vitrine-Token': token,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
};
/** A request through the way in, as a paired device's page sends it. */
const remote = (method: string, path: string, cookie: string | null, body?: unknown) =>
  fetch(`${base}${path}`, {
    method,
    headers: {
      Host: NAME,
      'X-Forwarded-For': '100.64.0.9',
      'X-Forwarded-Host': NAME,
      'X-Forwarded-Proto': 'https',
      'Tailscale-User-Login': LOGIN,
      'X-Vitrine-Token': token,
      'Content-Type': 'application/json',
      ...(cookie === null
        ? {}
        : {
            Cookie: `${DEVICE_COOKIE}=${cookie}`,
            Origin: `https://${NAME}`,
            'Sec-Fetch-Site': 'same-origin',
          }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;
const list = async () => (await (await page('GET', '/api/computers')).json()) as ComputersResponse;
const link = (id = OTHER) => {
  const db = open();
  const key = makeKey();
  saveComputer(db, {
    computer: { id, name: 'Second', kind: 'server', url: null },
    selfId: computerId(),
    key,
  });
  db.sqlite.close();
  return key;
};

describe('the linked computers, for the page', () => {
  test('none linked: an open page has nothing asked, and no file is made', async () => {
    const asked = spyOn(globalThis, 'fetch');
    const ending = new AbortController();
    try {
      const events = await fetch(`${base}/api/events`, { signal: ending.signal });
      expect(events.status).toBe(200);
      expect(await list()).toMatchObject({
        self: { id: null, url: null },
        code: null,
        computers: [],
      });
      await Bun.sleep(300);
      const outside = asked.mock.calls
        .map(([to]) => String(to))
        .filter((to) => !to.startsWith(base));
      expect(outside).toEqual([]);
      expect(asked.mock.calls.filter(([to]) => String(to).includes('/api/link'))).toEqual([]);
    } finally {
      ending.abort();
      asked.mockRestore();
    }
    expect([computerFile(), linksFile(), linksFolder()].filter((p) => existsSync(p))).toEqual([]);
  });

  test('an unchanged list is a 304', async () => {
    const first = await page('GET', '/api/computers');
    const again = await fetch(`${base}/api/computers`, {
      headers: { 'X-Vitrine-Token': token, 'If-None-Match': String(first.headers.get('etag')) },
    });
    expect(again.status).toBe(304);
  });

  test('a code is made only while another computer can reach this one', async () => {
    const res = await page('POST', '/api/computers/code');
    expect([res.status, await errorOf(res)]).toEqual([
      409,
      expect.stringContaining('turn Remote access on first'),
    ]);
    expect((await page('POST', '/api/remote/on', { acknowledged: true })).status).toBe(200);
    const made = (await (await page('POST', '/api/computers/code')).json()) as ComputerCodeResponse;
    expect(made).toMatchObject({ level: 'look', url: `https://${NAME}` });
    expect(made.code).toMatch(/^[A-Z0-9]{8}$/);
    const said = await list();
    expect(said.code).toMatchObject({ live: true, wrongTries: 0 });
    expect(JSON.stringify(said)).not.toContain(made.code);
  });

  test('a code is of its own kind, and goes as remote access goes off', async () => {
    const mine = (await (await page('POST', '/api/computers/code')).json()) as ComputerCodeResponse;
    const devices = (await (
      await page('POST', '/api/remote/pair-code')
    ).json()) as RemotePairCodeResponse;
    // A device with the computers' code, a computer with the devices'.
    const device = await remote('POST', '/api/remote/pair', '', { code: mine.code });
    expect(device.status).toBe(403);
    const computer = {
      id: OTHER,
      name: 'Second',
      kind: 'server',
      url: null,
      vitrine: '1',
      link: 1,
    };
    const pair = (code: string) =>
      remote('POST', '/api/link/pair', null, { code, computer, keyForYou: null });
    expect((await pair(devices.code)).status).toBe(403);
    expect((await list()).code?.live).toBe(true);
    expect((await page('POST', '/api/remote/off')).status).toBe(200);
    expect((await list()).code).toBeNull();
    expect((await page('POST', '/api/remote/on', {})).status).toBe(200);
    expect((await pair(mine.code)).status).toBe(403);
  });

  test('making a code and linking are this board’s own page’s alone', async () => {
    const db = open();
    const { token: cookie } = createDevice(db, { name: 'Phone', login: LOGIN });
    db.sqlite.close();
    const typed = { url: 'second.tailnet.example', code: 'AAAAAAAA' };
    for (const [path, body] of [
      ['/api/computers/code', undefined],
      ['/api/computers', typed],
    ] as const) {
      const command = await page('POST', path, body, { command: true });
      expect([path, command.status, await errorOf(command)]).toEqual([
        path,
        403,
        expect.stringContaining(COMPUTERS_PAGE_ONLY.slice(0, 40)),
      ]);
      const device = await remote('POST', path, cookie, body);
      expect([path, device.status, await errorOf(device)]).toEqual([path, 403, ONLY_ON_MAC]);
    }
  });

  test('a session makes no code, links nothing, ends nothing and does not see them', async () => {
    session = true;
    try {
      for (const [method, path] of [
        ['GET', '/api/computers'],
        ['POST', '/api/computers'],
        ['POST', '/api/computers/code'],
        ['POST', `/api/computers/${OTHER}/level`],
        ['POST', `/api/computers/${OTHER}/revoke`],
      ] as const) {
        const res = await page(method, path, method === 'GET' ? undefined : {});
        expect([method, path, res.status, await errorOf(res)]).toEqual([
          method,
          path,
          403,
          toPage(NO_SESSION_LINKS),
        ]);
      }
    } finally {
      session = false;
    }
  });

  test('a code gives the level chosen with it, and look when none is', async () => {
    const made = await page('POST', '/api/computers/code', { level: 'host' });
    expect((await made.json()) as ComputerCodeResponse).toMatchObject({ level: 'host' });
    const wrong = await page('POST', '/api/computers/code', { level: 'owner' });
    expect([wrong.status, await errorOf(wrong)]).toEqual([400, "level: 'look', 'work' or 'host'"]);
    const plain = await page('POST', '/api/computers/code');
    expect((await plain.json()) as ComputerCodeResponse).toMatchObject({ level: 'look' });
  });

  test('more is given on this computer’s own page alone; anyone of the owner’s gives less', async () => {
    const db = open();
    const { token: cookie } = createDevice(db, { name: 'Phone', login: LOGIN });
    db.sqlite.close();
    const key = link(THIRD);
    const path = `/api/computers/${THIRD}/level`;
    const level = async () => (await list()).computers[0]?.level;
    expect(await level()).toBe('look');
    // A paired device, a command, the computer itself over its link.
    const device = await remote('POST', path, cookie, { level: 'work' });
    expect([device.status, await errorOf(device)]).toEqual([403, ONLY_ON_MAC]);
    const command = await page('POST', path, { level: 'work' }, { command: true });
    expect([command.status, await errorOf(command)]).toEqual([
      403,
      expect.stringContaining(COMPUTERS_PAGE_ONLY.slice(0, 40)),
    ]);
    const itself = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { Host: 'localhost', Authorization: keyHeader(THIRD, key) },
      body: JSON.stringify({ level: 'host' }),
    });
    expect(itself.status).toBe(403);
    expect(await level()).toBe('look');
    // This computer's page: and the Inbox says so.
    const raised = await page('POST', path, { level: 'host' });
    expect(((await raised.json()) as ComputersResponse).computers[0]?.level).toBe('host');
    const inbox = await (await fetch(`${base}/api/inbox`)).text();
    expect(inbox).toContain('A linked computer may do more here: Second');
    // Its stream ends as it is given less, by a device too; it may come back at once.
    const headers = { Host: 'localhost', Authorization: keyHeader(THIRD, key) };
    const events = await fetch(`${base}/api/link/events`, { headers });
    const reader = (events.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    const lowered = await remote('POST', path, cookie, { level: 'look' });
    expect(((await lowered.json()) as ComputersResponse).computers[0]?.level).toBe('look');
    const over = await Promise.race([
      reader.read().then(
        ({ done }) => done,
        () => true,
      ),
      Bun.sleep(2000).then(() => false),
    ]);
    expect(over).toBe(true);
    const board = await fetch(`${base}/api/link/board`, { headers });
    expect([board.status, board.headers.get('x-vitrine-level')]).toEqual([200, 'look']);
    expect((await page('POST', path, { level: 'all' })).status).toBe(400);
    expect(
      (await page('POST', `/api/computers/${computerId()}/level`, { level: 'look' })).status,
    ).toBe(404);
    expect((await page('POST', `/api/computers/${THIRD}/revoke`)).status).toBe(200);
  });

  test('what cannot be linked is said in words', async () => {
    const tried = async (body: unknown) => {
      const res = await page('POST', '/api/computers', body);
      return `${res.status} ${await errorOf(res)}`;
    };
    expect(await tried({ url: 'http://second.tailnet.example', code: 'AAAAAAAA' })).toMatch(
      /^400 That is no address/,
    );
    expect(await tried({ url: 'second.tailnet.example', code: 'AAAA' })).toMatch(/^400 A code has/);
    expect(await tried({ url: NAME, code: 'AAAAAAAA' })).toBe('400 That is this same computer.');
    expect(await tried({ url: 7 })).toMatch(/^400 url/);
  });

  test('a paired device sees them and may end a link; its key is over at once', async () => {
    const db = open();
    const { token: cookie } = createDevice(db, { name: 'Phone', login: LOGIN });
    db.sqlite.close();
    const key = link();
    const board = () =>
      fetch(`${base}/api/link/board`, {
        headers: { Host: 'localhost', Authorization: keyHeader(OTHER, key) },
      });
    expect((await board()).status).toBe(200);
    const here = (await list()).computers[0];
    expect(here).toMatchObject({ id: OTHER, state: 'inward', callsHere: true, level: 'look' });
    expect(here?.actions.map((x) => `${x.direction} ${x.path}`)).toEqual(['in /api/link/board']);
    const seen = (await (
      await remote('GET', '/api/computers', cookie)
    ).json()) as ComputersResponse;
    expect(seen.computers).toMatchObject([{ id: OTHER, actions: [] }]);
    // Its stream ends with the link.
    const events = await fetch(`${base}/api/link/events`, {
      headers: { Host: 'localhost', Authorization: keyHeader(OTHER, key) },
    });
    const reader = (events.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    const revoked = await remote('POST', `/api/computers/${OTHER}/revoke`, cookie);
    expect(revoked.status).toBe(200);
    expect((await revoked.json()) as ComputerRevokeResponse).toMatchObject({
      told: false,
      computers: [],
    });
    const over = await Promise.race([
      reader.read().then(
        ({ done }) => done,
        () => true,
      ),
      Bun.sleep(2000).then(() => false),
    ]);
    expect(over).toBe(true);
    expect((await board()).status).toBe(401);
    expect((await page('POST', `/api/computers/${OTHER}/revoke`)).status).toBe(404);
  });
});

describe('what gives another computer something here', () => {
  test('is refused while it cannot be told who asks, though it reads as this page’s', async () => {
    link(THIRD);
    const level = async () => (await list()).computers.find((one) => one.id === THIRD)?.level;
    const { code: was } = await list();
    const raise = () => page('POST', `/api/computers/${THIRD}/level`, { level: 'host' });
    expect((await page('POST', '/api/remote/on', { acknowledged: true })).status).toBe(200);
    try {
      for (const ask of [
        () => page('POST', '/api/computers/code', { level: 'host' }),
        () => page('POST', '/api/computers', { url: 'https://x.example', code: 'ABCDEFGH' }),
        raise,
      ]) {
        blind = Number.POSITIVE_INFINITY;
        const res = await ask();
        blind = 0;
        expect([res.status, await errorOf(res)]).toEqual([409, NOT_TOLD]);
      }
      expect([(await list()).code, await level()]).toEqual([was, 'look']);
      // Busy for a moment is no refusal: it is looked at once more.
      blind = 1;
      expect([(await raise()).status, await level()]).toEqual([200, 'host']);
      // What takes away is never held up by it.
      blind = Number.POSITIVE_INFINITY;
      const lower = await page('POST', `/api/computers/${THIRD}/level`, { level: 'work' });
      const end = await page('POST', `/api/computers/${THIRD}/revoke`);
      expect([lower.status, end.status]).toEqual([200, 200]);
    } finally {
      blind = 0;
    }
  });
});
