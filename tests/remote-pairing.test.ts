// Pairing (src/server/remote/pairing.ts, routes.ts): the code's rules, the cookie, and through the
// real serve() with remote access on (test only): what an unpaired remote caller reaches, pairing
// with the Mac's code, Revoke ending that device's stream and not another's, a device forgetting
// itself, and what a device may never call. The Inbox says each pairing and revocation.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { createDevice, deviceActions } from '../src/core/devices.ts';
import { listInbox } from '../src/core/inbox.ts';
import { listenPort } from '../src/core/paths.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { DEVICE_COOKIE } from '../src/server/gate.ts';
import {
  AT_ONCE,
  AT_ONCE_IN_ALL,
  CODE_ALPHABET,
  CODE_MS,
  deviceCookie,
  deviceName,
  FREE_TRIES,
  makeCode,
  Pairing,
  TRIES_KEPT_MS,
  WAIT_FIRST_MS,
  WAIT_MOST_MS,
  WRONG_TRIES,
} from '../src/server/remote/pairing.ts';
import { type Running, serve } from '../src/server/serve.ts';
import { localZone } from '../src/shared/repeat.ts';
import type {
  RemoteDevicesResponse,
  RemotePairCodeResponse,
  RemoteStatusResponse,
  RemoteWhoamiResponse,
} from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-remote-pairing-'));
const NAME = 'mac.example.ts.net';
const LOGIN = 'ana@example.com';
const ENV = {
  VITRINE_HOME: HOME,
  CLAUDE_CONFIG_DIR: join(HOME, 'claude'),
  VITRINE_PROVIDER_SYNC: 'off',
  VITRINE_TOKEN_HELPERS: 'off',
  VITRINE_TAILSCALE_BIN: join(HOME, 'no-such-program'),
};
const before = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
Object.assign(process.env, ENV);

afterAll(() => {
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(HOME, { recursive: true, force: true });
});

describe('the code', () => {
  const clock = () => {
    let now = 1_000_000;
    return { now: () => now, pass: (ms: number) => (now += ms) };
  };

  test('8 characters, none of them a look-alike, each drawn from the whole alphabet', () => {
    for (let i = 0; i < 200; i++) {
      const code = makeCode();
      expect(code).toMatch(/^[A-Z0-9]{8}$/);
      expect(code).not.toMatch(/[0O1IL2Z5S8BU]/);
    }
    expect(CODE_ALPHABET).not.toMatch(/[0O1IL2Z5S8BU]/);
    const picked: number[] = [];
    makeCode((n) => {
      picked.push(n);
      return 0;
    });
    expect(picked).toEqual(Array(8).fill(CODE_ALPHABET.length));
  });

  test('it works once; typed in lower case or with a dash it is the same code', () => {
    const pairing = new Pairing();
    const { code } = pairing.issue('K7MPQ4RW');
    expect(code).toBe('K7MPQ4RW');
    expect(pairing.redeem('k7mp-q4rw', 'a')).toBe('ok');
    expect(pairing.redeem('K7MPQ4RW', 'a')).toBe('wrong');
  });

  test('it works for 5 minutes only', () => {
    const c = clock();
    const pairing = new Pairing({ now: c.now });
    pairing.issue('K7MPQ4RW');
    c.pass(CODE_MS);
    expect(pairing.redeem('K7MPQ4RW', 'a')).toBe('wrong');
  });

  test("one caller's wrong tries never spend the code for another; a new code replaces it", () => {
    const pairing = new Pairing();
    pairing.issue('K7MPQ4RW');
    // Many callers, each with every try it has at a code: the code still works.
    for (let caller = 0; caller < 20; caller++) {
      for (let i = 0; i < WRONG_TRIES; i++) {
        expect(pairing.redeem('K7MPQ4RX', `other-${caller}`)).toBe('wrong');
      }
    }
    expect(pairing.state).toMatchObject({
      live: true,
      wrongTries: 20 * WRONG_TRIES,
    });
    expect(pairing.redeem('K7MPQ4RW', 'phone')).toBe('ok');
    expect(pairing.state?.live).toBe(false);
    pairing.issue('CCCCCCCC');
    pairing.issue('DDDDDDDD');
    expect(pairing.state?.wrongTries).toBe(0);
    expect(pairing.redeem('CCCCCCCC', 'phone')).toBe('wrong');
    expect(pairing.redeem('DDDDDDDD', 'phone')).toBe('ok');
    pairing.forget();
    expect(pairing.state).toBeNull();
  });

  test('one caller, far past a person’s mistakes, spends the code for itself alone', () => {
    const pairing = new Pairing();
    pairing.issue('K7MPQ4RW');
    // Seven right characters do not end the comparison early or count differently.
    for (let i = 0; i < WRONG_TRIES; i++) expect(pairing.redeem('K7MPQ4RX', 'a')).toBe('wrong');
    // The right code is one more wrong try from it, and still works for another device.
    expect(pairing.redeem('K7MPQ4RW', 'a')).toBe('wrong');
    expect(pairing.state).toMatchObject({ live: true, wrongTries: WRONG_TRIES + 1 });
    expect(pairing.redeem('K7MPQ4RW', 'phone')).toBe('ok');
    // A new code counts anew.
    pairing.issue('CCCCCCCC');
    expect(pairing.redeem('CCCCCCCC', 'a')).toBe('ok');
  });

  test('a caller waits longer after each try past the free ones; another does not wait', () => {
    const c = clock();
    const pairing = new Pairing({ now: c.now });
    for (let i = 0; i < FREE_TRIES; i++) expect(pairing.waitFor('a')).toBe(0);
    expect(pairing.waitFor('a')).toBe(WAIT_FIRST_MS);
    expect(pairing.waitFor('b')).toBe(0);
    c.pass(WAIT_FIRST_MS - 1);
    // Asking too soon costs nothing more.
    expect(pairing.waitFor('a')).toBe(1);
    c.pass(1);
    expect(pairing.waitFor('a')).toBe(0);
    expect(pairing.waitFor('a')).toBe(2 * WAIT_FIRST_MS);
    for (let i = 0; i < 10; i++) {
      c.pass(WAIT_MOST_MS);
      expect(pairing.waitFor('a')).toBe(0);
    }
    expect(pairing.waitFor('a')).toBe(WAIT_MOST_MS);
    c.pass(TRIES_KEPT_MS);
    for (let i = 0; i < FREE_TRIES; i++) expect(pairing.waitFor('a')).toBe(0);
  });

  test('with the waits, a right code works after wrong ones, and one caller gets few tries at a code', () => {
    const c = clock();
    const pairing = new Pairing({ now: c.now });
    const from = c.now();
    const typed = (code: string) => {
      const wait = pairing.waitFor('a');
      if (wait > 0) {
        c.pass(wait);
        expect(pairing.waitFor('a')).toBe(0);
      }
      return pairing.redeem(code, 'a');
    };
    pairing.issue('K7MPQ4RW');
    for (let i = 0; i < FREE_TRIES + 2; i++) expect(typed('AAAAAAAA')).toBe('wrong');
    expect(typed('K7MPQ4RW')).toBe('ok');
    c.pass(TRIES_KEPT_MS);
    const { expiresAt } = pairing.issue('CCCCCCCC');
    let tries = 0;
    while (pairing.live) {
      typed('AAAAAAAA');
      tries++;
    }
    expect(c.now()).toBeGreaterThanOrEqual(expiresAt);
    expect(tries).toBeLessThanOrEqual(WRONG_TRIES + 2);
    expect(c.now() - from).toBeGreaterThan(TRIES_KEPT_MS);
  });

  test('only so many of one caller are answered at once, and only so many in all', () => {
    const pairing = new Pairing();
    const leave = Array.from({ length: AT_ONCE }, () => pairing.enter('a'));
    expect(leave.every((l) => l !== null)).toBe(true);
    expect(pairing.enter('a')).toBeNull();
    leave[0]?.();
    leave[0] = pairing.enter('a');
    expect(leave[0]).not.toBeNull();
    let others = 0;
    while (pairing.enter(`other-${others}`)) others++;
    expect(others).toBe(AT_ONCE_IN_ALL - AT_ONCE);
    leave[0]?.();
    expect(pairing.enter('phone')).not.toBeNull();
  });

  test("the cookie: HttpOnly, Secure, SameSite=Strict, the __Host- prefix's rules", () => {
    const cookie = deviceCookie(DEVICE_COOKIE, 'tok');
    expect(cookie).toStartWith('__Host-vitrine-device=tok;');
    for (const part of ['Path=/', 'Max-Age=7776000', 'Secure', 'HttpOnly', 'SameSite=Strict']) {
      expect(cookie.split('; ')).toContain(part);
    }
    expect(cookie).not.toContain('Domain');
  });

  test("a device's name from its browser when none is typed", () => {
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    expect(deviceName(iphone)).toBe('iPhone, Safari');
    expect(deviceName('Mozilla/5.0 (iPhone) CriOS/120 Safari/604.1')).toBe('iPhone, Chrome');
    expect(deviceName(null)).toBe('Device');
  });
});

describe('pairing through the server, with remote access on (test only)', () => {
  let running: Running;
  let base = '';
  let token = '';

  beforeAll(() => {
    running = serve({
      host: '127.0.0.1',
      port: 0,
      remote: { name: NAME, login: LOGIN },
      findSession: async () => null,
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
    base = `http://127.0.0.1:${running.server.port}`;
    token = terminalToken();
  });

  afterAll(async () => {
    await running?.stop();
  });

  /** This board's own page on this Mac; `command`: no Sec-Fetch-Site, as a command sends. */
  const page = (method: string, path: string, { command = false } = {}) => {
    const own = `127.0.0.1:${running.server.port}`;
    return fetch(`${base}${path}`, {
      method,
      headers: {
        Host: own,
        Origin: `http://${own}`,
        ...(command ? {} : { 'Sec-Fetch-Site': 'same-origin' }),
        'X-Vitrine-Token': token,
      },
    });
  };

  /** A remote caller through the way in; `cookie` null for an unpaired one. */
  const remote = (
    method: string,
    path: string,
    cookie: string | null,
    body?: unknown,
    more: Record<string, string> = {},
  ) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        Host: NAME,
        'X-Forwarded-For': '100.64.0.9',
        'X-Forwarded-Host': NAME,
        'X-Forwarded-Proto': 'https',
        'Tailscale-User-Login': LOGIN,
        Origin: `https://${NAME}`,
        'Sec-Fetch-Site': 'same-origin',
        'X-Vitrine-Token': token,
        ...(cookie ? { Cookie: `${DEVICE_COOKIE}=${cookie}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        'User-Agent': 'Mozilla/5.0 (iPhone) Safari/604.1',
        ...more,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const newCode = async () => {
    const res = await page('POST', '/api/remote/pair-code');
    expect(res.status).toBe(200);
    return (await res.json()) as RemotePairCodeResponse;
  };

  test('an unpaired caller reaches the shell, "who am I" and pairing; nothing else', async () => {
    const who = (await (
      await remote('GET', '/api/remote/whoami', null)
    ).json()) as RemoteWhoamiResponse;
    // That it is unpaired, and nothing more: no name, login, list or count.
    expect(who).toEqual({ caller: 'unpaired', device: null, macOnlySettings: [] });
    for (const [method, path] of [
      ['GET', '/api/sessions'],
      ['GET', '/api/remote'],
      ['POST', '/api/remote/pair-code'],
      ['GET', '/api/remote/devices'],
      ['POST', '/api/remote/forget'],
      ['GET', '/api/remote/Whoami'],
      ['POST', '/api/remote//pair'],
    ] as const) {
      const res = await remote(method, path, null);
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 401`);
    }
  });

  test("a command's call (as a hosted session makes it) gets no pairing code", async () => {
    expect((await page('POST', '/api/remote/pair-code', { command: true })).status).toBe(403);
    // A page of another site, even holding the token it cannot read: refused before the route.
    const own = `127.0.0.1:${running.server.port}`;
    for (const path of ['/api/remote/pair-code', '/api/remote/on']) {
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: {
          Host: own,
          Origin: 'https://elsewhere.example',
          'Sec-Fetch-Site': 'cross-site',
          'X-Vitrine-Token': token,
        },
      });
      expect(`${path} ${res.status}`).toBe(`${path} 403`);
    }
  });

  test('the right code pairs: the cookie, the device in Settings, the Inbox; a wrong one takes as long', async () => {
    const { code } = await newCode();
    const wrongAt = Date.now();
    const wrong = await remote('POST', '/api/remote/pair', null, { code: 'AAAAAAAA', name: 'x' });
    const wrongMs = Date.now() - wrongAt;
    expect(wrong.status).toBe(403);
    expect(wrong.headers.get('set-cookie')).toBeNull();
    const rightAt = Date.now();
    const right = await remote('POST', '/api/remote/pair', null, { code, name: '' });
    const rightMs = Date.now() - rightAt;
    expect(right.status).toBe(200);
    expect(wrongMs).toBeGreaterThanOrEqual(390);
    expect(rightMs).toBeGreaterThanOrEqual(390);
    const set = right.headers.get('set-cookie') ?? '';
    expect(set).toContain('HttpOnly');
    expect(set).toContain('Secure');
    expect(set).toContain('SameSite=Strict');
    const cookie = /^__Host-vitrine-device=([^;]+);/.exec(set)?.[1] ?? '';
    expect(cookie).not.toBe('');
    expect((await remote('GET', '/api/sessions', cookie)).status).toBe(200);
    const who = (await (
      await remote('GET', '/api/remote/whoami', cookie)
    ).json()) as RemoteWhoamiResponse;
    expect(who.caller).toBe('device');
    expect(who.device?.name).toBe('iPhone, Safari');
    expect(who.macOnlySettings).toContain('autoAccept');
    // The page tells its own `localhost` links from another server's by it.
    expect(who.port).toBe(listenPort());
    expect(who.zone).toBe(localZone());
    // Used once.
    expect((await remote('POST', '/api/remote/pair', null, { code })).status).toBe(403);
    const listed = (await (
      await page('GET', '/api/remote/devices')
    ).json()) as RemoteDevicesResponse;
    expect(listed.devices.map((d) => d.name)).toContain('iPhone, Safari');
    const db = open();
    const titles = listInbox(db).notifications.map((n) => `${n.kind} ${n.title}`);
    // The pairing is the device's first write in its record.
    const actions = deviceActions(db, who.device?.id ?? '').map((a) => `${a.method} ${a.path}`);
    db.sqlite.close();
    expect(actions).toEqual(['POST /api/remote/pair']);
    expect(titles).toContain('remote-access A device was paired: iPhone, Safari');
  });

  test('a device never calls the switch or the code; it forgets itself', async () => {
    const db = open();
    const mine = createDevice(db, { name: 'Mine', login: LOGIN });
    const other = createDevice(db, { name: 'Other', login: LOGIN });
    db.sqlite.close();
    for (const [method, path] of [
      ['GET', '/api/remote'],
      ['POST', '/api/remote/on'],
      ['POST', '/api/remote/off'],
      ['POST', '/api/remote/pair-code'],
    ] as const) {
      const res = await remote(method, path, mine.token);
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 403`);
    }
    expect((await remote('POST', '/api/remote/pair', mine.token, { code: 'x' })).status).toBe(409);
    const stream = (await remote('GET', '/api/events', mine.token)).body?.getReader();
    await stream?.read();
    const forgot = await remote('POST', '/api/remote/forget', mine.token);
    expect(forgot.status).toBe(200);
    expect(forgot.headers.get('set-cookie')).toContain('Max-Age=0');
    // Its own open stream ends at once, and Forget is in its record.
    const end = await Promise.race([
      (async () => {
        try {
          for (;;) if ((await stream?.read())?.done !== false) return 'ended';
        } catch {
          return 'ended';
        }
      })(),
      Bun.sleep(1500).then(() => 'open'),
    ]);
    expect(end).toBe('ended');
    await stream?.cancel().catch(() => {});
    const db2 = open();
    const actions = deviceActions(db2, mine.device.id).map((a) => `${a.method} ${a.path}`);
    db2.sqlite.close();
    expect(actions).toContain('POST /api/remote/forget');
    expect((await remote('GET', '/api/sessions', mine.token)).status).toBe(401);
    expect((await remote('GET', '/api/sessions', other.token)).status).toBe(200);
  });

  test('any paired device cuts another off, and sees them by name; an unpaired one does neither', async () => {
    const db = open();
    const phone = createDevice(db, { name: 'Phone', login: LOGIN });
    const laptop = createDevice(db, { name: 'Laptop', login: LOGIN });
    db.sqlite.close();
    // The laptop did something, which is told at the Mac alone.
    expect(
      (await remote('POST', '/api/inbox/read', laptop.token, { ids: [], read: true })).status,
    ).toBeLessThan(500);
    const list = async (res: Response) => ((await res.json()) as RemoteDevicesResponse).devices;
    const seen = await list(await remote('GET', '/api/remote/devices', phone.token));
    const there = seen.find((d) => d.id === laptop.device.id);
    expect(there).toMatchObject({ name: 'Laptop', actions: [], opened: [] });
    const here = await list(await page('GET', '/api/remote/devices'));
    expect(here.find((d) => d.id === laptop.device.id)?.actions).toHaveLength(1);
    const path = `/api/remote/devices/${laptop.device.id}/revoke`;
    expect((await remote('POST', path, null)).status).toBe(401);
    expect((await page('POST', path, { command: true })).status).toBe(403);
    const done = await remote('POST', path, phone.token);
    expect(done.status).toBe(200);
    expect((await list(done)).find((d) => d.id === laptop.device.id)?.revokedAt).toBeNumber();
    expect((await remote('GET', '/api/sessions', laptop.token)).status).toBe(401);
    expect((await remote('GET', '/api/sessions', phone.token)).status).toBe(200);
    const db2 = open();
    const bodies = listInbox(db2).notifications.map((n) => n.body);
    db2.sqlite.close();
    expect(bodies).toContain('Laptop, from Phone, a paired device');
  });

  test("Revoke ends that device's stream at once and leaves another's open", async () => {
    const db = open();
    const one = createDevice(db, { name: 'One', login: LOGIN });
    const two = createDevice(db, { name: 'Two', login: LOGIN });
    db.sqlite.close();
    const streams = await Promise.all([one, two].map((d) => remote('GET', '/api/events', d.token)));
    const readers = streams.map((s) => s.body?.getReader());
    await Promise.all(readers.map((r) => r?.read()));
    const ends = readers.map((reader) =>
      Promise.race([
        (async () => {
          try {
            for (;;) if ((await reader?.read())?.done !== false) return 'ended';
          } catch {
            return 'ended';
          }
        })(),
        Bun.sleep(1500).then(() => 'open'),
      ]),
    );
    const revoked = await page('POST', `/api/remote/devices/${one.device.id}/revoke`);
    expect(revoked.status).toBe(200);
    expect(await Promise.all(ends)).toEqual(['ended', 'open']);
    for (const r of readers) await r?.cancel().catch(() => {});
    expect((await remote('GET', '/api/sessions', one.token)).status).toBe(401);
    expect((await remote('GET', '/api/sessions', two.token)).status).toBe(200);
    const again = await page('POST', `/api/remote/devices/${one.device.id}/revoke`);
    expect(again.status).toBe(404);
    const db2 = open();
    const titles = listInbox(db2).notifications.map((n) => `${n.kind} ${n.title}`);
    db2.sqlite.close();
    expect(titles).toContain('remote-device A device was revoked');
  });

  test('wrong tries from one address leave the code to another; Settings says how many', async () => {
    const { code, expiresAt } = await newCode();
    const from = (address: string, typed: string) =>
      remote('POST', '/api/remote/pair', null, { code: typed }, { 'X-Forwarded-For': address });
    const tries = await Promise.all(
      Array.from({ length: FREE_TRIES + 1 }, () => from('100.64.0.66', 'AAAAAAAA')),
    );
    const refused = tries.filter((res) => res.status === 429);
    expect(refused).toHaveLength(1);
    expect(Number(refused[0]?.headers.get('retry-after'))).toBeGreaterThan(0);
    const state = (await (await page('GET', '/api/remote')).json()) as RemoteStatusResponse;
    expect(state.code).toEqual({ expiresAt, live: true, wrongTries: FREE_TRIES });
    expect(JSON.stringify(state)).not.toContain(code);
    expect((await from('100.64.0.67', code)).status).toBe(200);
  });

  test('a body over 4 KiB is not read: no code in it counts', async () => {
    const { code } = await newCode();
    const padded = { code, name: 'x'.repeat(5000) };
    const from = { 'X-Forwarded-For': '100.64.0.55' };
    expect((await remote('POST', '/api/remote/pair', null, padded, from)).status).toBe(403);
    expect((await remote('POST', '/api/remote/pair', null, { code }, from)).status).toBe(200);
  });

  test('the tries are counted by the address the way in gave, whatever came before it', async () => {
    const statuses = await Promise.all(
      Array.from({ length: FREE_TRIES + 1 }, (_, i) =>
        remote(
          'POST',
          '/api/remote/pair',
          null,
          { code: 'AAAAAAAA' },
          { 'X-Forwarded-For': `10.0.0.${i}, 100.64.0.77` },
        ).then((res) => res.status),
      ),
    );
    expect(statuses.filter((status) => status === 429)).toHaveLength(1);
  });

  test('remote access off while a request is still being sent: its right code pairs nothing', async () => {
    const { code } = await newCode();
    const { name, login } = running.remote.on ?? { name: '', login: '' };
    const devices = async () =>
      ((await (await page('GET', '/api/remote/devices')).json()) as RemoteDevicesResponse).devices
        .length;
    const before = await devices();
    const headers = [
      'POST /api/remote/pair HTTP/1.1',
      `Host: ${NAME}`,
      'X-Forwarded-For: 100.64.0.88',
      `X-Forwarded-Host: ${NAME}`,
      'X-Forwarded-Proto: https',
      `Tailscale-User-Login: ${LOGIN}`,
      `Origin: https://${NAME}`,
      'Content-Type: application/json',
    ];
    const body = JSON.stringify({ code });
    let said = '';
    const answered = Promise.withResolvers<void>();
    const socket = await Bun.connect({
      hostname: '127.0.0.1',
      port: Number(running.server.port),
      socket: {
        data: (_, chunk) => {
          said += chunk.toString();
          answered.resolve();
        },
        close: () => answered.resolve(),
      },
    });
    // The gate lets the request in by its headers; its body follows after Off.
    socket.write(`${headers.join('\r\n')}\r\nContent-Length: ${body.length}\r\n\r\n`);
    await Bun.sleep(100);
    running.remote.off();
    socket.write(body);
    await answered.promise;
    socket.end();
    expect(said).toStartWith('HTTP/1.1 403');
    expect(await devices()).toBe(before);
    expect(running.remote.turnOn({ name, login })).toBe(true);
  });

  test('remote access off: the code no longer reaches pairing; the gate refuses the name', async () => {
    const { code } = await newCode();
    running.remote.off();
    expect((await remote('POST', '/api/remote/pair', null, { code })).status).toBe(421);
  });
});
