// Remote access's switch (src/server/remote/switch.ts, routes.ts) with a fake way in: On, the
// certificate logs' warning once, refusals, Off ending what a device holds open before the way in
// stops, and a restart believing a stored On only while the way in still serves this server for
// the same login. Through the real serve(): only this board's own page on this Mac reaches the
// switch; a command (a hosted session's own call) and a paired device are refused.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { createDevice } from '../src/core/devices.ts';
import { listInbox } from '../src/core/inbox.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { DEVICE_COOKIE, RemoteSwitch } from '../src/server/gate.ts';
import { NO_SESSION_REMOTE, toPage } from '../src/server/owner-table.ts';
import { askedFrom } from '../src/server/remote/routes.ts';
import { RemoteAccess, readStored } from '../src/server/remote/switch.ts';
import {
  type Outcome,
  type Ready,
  refusal,
  type Serving,
  type WayIn,
} from '../src/server/remote/way-in.ts';
import { type Running, serve } from '../src/server/serve.ts';
import type { RemoteStatusResponse } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-remote-switch-'));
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

/** A way in that keeps what was asked of it; what it serves and finds can be changed. */
function fakeWay() {
  const calls: string[] = [];
  const state = {
    serving: { state: 'none' } as Serving,
    ready: { ok: true, value: { name: NAME, login: LOGIN } } as Outcome<Ready>,
  };
  const way: WayIn = {
    label: 'Fake way',
    offByHand: 'fake-way off',
    async check() {
      calls.push('check');
      return state.ready;
    },
    async status() {
      calls.push('status');
      return state.serving;
    },
    async on(port) {
      calls.push(`on ${port}`);
      if (!state.ready.ok) return state.ready;
      state.serving = { state: 'ours', name: NAME };
      return state.ready;
    },
    async off() {
      calls.push('off');
      if (state.serving.state === 'ours') state.serving = { state: 'none' };
      return { ok: true, value: null };
    },
  };
  return { way, calls, state };
}

let files = 0;
const freshFile = () => join(HOME, `remote-${++files}.json`);

describe('the switch', () => {
  test('the first On asks for the warning first; with it, on: the gate learns the name', async () => {
    const { way, calls } = fakeWay();
    const gate = new RemoteSwitch();
    const file = freshFile();
    const access = new RemoteAccess({ way, gate, port: () => 4747, file });
    const asked = await access.turnOn();
    expect(asked.on).toBe(false);
    expect(asked.warnCertificates).toBe(true);
    expect(asked.refusal?.code).toBe('certificates');
    expect(asked.refusal?.words).toContain('public certificate logs');
    expect(calls).not.toContain('on 4747');
    expect(gate.on).toBeNull();
    const on = await access.turnOn(true);
    expect(on).toMatchObject({ on: true, address: `https://${NAME}`, login: LOGIN, refusal: null });
    expect(on.warnCertificates).toBe(false);
    expect(gate.on).toEqual({ name: NAME, login: LOGIN });
    expect(readStored(file)).toMatchObject({ on: true, name: NAME, login: LOGIN, warned: true });
    // Off, then On again: no second warning.
    await access.turnOff();
    expect((await access.turnOn()).on).toBe(true);
  });

  test("the way in's refusal is shown, and the gate stays off", async () => {
    const { way, state } = fakeWay();
    state.ready = {
      ok: false,
      refusal: { code: 'no-https', words: 'HTTPS is off.', todo: 'Turn it on.' },
    };
    const gate = new RemoteSwitch();
    const access = new RemoteAccess({ way, gate, port: () => 1, file: freshFile() });
    const status = await access.turnOn(true);
    expect(status).toMatchObject({ on: false, ready: false, address: null });
    expect(status.refusal).toEqual({
      code: 'no-https',
      words: 'HTTPS is off.',
      todo: 'Turn it on.',
    });
    expect(gate.on).toBeNull();
  });

  test('Off: the gate forgets the name and ends held answers before the way in stops', async () => {
    const { way, calls } = fakeWay();
    const gate = new RemoteSwitch();
    const file = freshFile();
    const access = new RemoteAccess({ way, gate, port: () => 1, file });
    await access.turnOn(true);
    const order: string[] = [];
    gate.hold('a-device', () => order.push(`closed, calls ${calls.length}`));
    const callsBefore = calls.length;
    const off = await access.turnOff();
    expect(order).toEqual([`closed, calls ${callsBefore}`]);
    expect(calls.slice(callsBefore)).toContain('off');
    expect(gate.on).toBeNull();
    expect(off.on).toBe(false);
    expect(readStored(file).on).toBe(false);
  });

  test('a restart keeps On only while the way in still serves this server, for the same login', async () => {
    const file = freshFile();
    {
      const { way } = fakeWay();
      await new RemoteAccess({ way, gate: new RemoteSwitch(), port: () => 1, file }).turnOn(true);
    }
    // Still served, same login: on again.
    const kept = fakeWay();
    kept.state.serving = { state: 'ours', name: NAME };
    const gate = new RemoteSwitch();
    await new RemoteAccess({ way: kept.way, gate, port: () => 1, file }).start();
    expect(gate.on).toEqual({ name: NAME, login: LOGIN });
    // No longer served: off, with the reason, and the way in is not touched.
    const gone = fakeWay();
    const offGate = new RemoteSwitch();
    const access = new RemoteAccess({ way: gone.way, gate: offGate, port: () => 1, file });
    await access.start();
    expect(offGate.on).toBeNull();
    expect(gone.calls).not.toContain('off');
    expect((await access.status()).offReason).toContain('no longer served Vitrine');
    expect(readStored(file).on).toBe(false);
  });

  test('a restart before the way in answers: it waits, then goes on by itself, or off at last', async () => {
    const file = freshFile();
    const options = { port: () => 1, startAgainMs: 5 };
    await new RemoteAccess({
      ...options,
      way: fakeWay().way,
      gate: new RemoteSwitch(),
      file,
    }).turnOn(true);
    const until = async (done: () => boolean) => {
      for (let i = 0; i < 200 && !done(); i++) await Bun.sleep(5);
      expect(done()).toBe(true);
    };
    const later = fakeWay();
    later.state.serving = { state: 'unknown' };
    const gate = new RemoteSwitch();
    const access = new RemoteAccess({ ...options, way: later.way, gate, file });
    await access.start();
    expect(gate.on).toBeNull();
    expect(await access.status()).toMatchObject({ on: false, waiting: true, offReason: null });
    expect(readStored(file).on).toBe(true);
    // Served again, but the app is still connecting: it waits on; then it is on.
    later.state.serving = { state: 'ours', name: NAME };
    later.state.ready = { ok: false, refusal: refusal('not-running', 'Not connected.') };
    await Bun.sleep(30);
    expect(gate.on).toBeNull();
    later.state.ready = { ok: true, value: { name: NAME, login: LOGIN } };
    await until(() => gate.on !== null);
    expect((await access.status()).waiting).toBe(false);
    // It never answers: off, with the reason, and told.
    const said: string[] = [];
    const silent = fakeWay();
    silent.state.serving = { state: 'unknown' };
    const last = new RemoteAccess({
      ...options,
      way: silent.way,
      gate: new RemoteSwitch(),
      file,
      startWaitMs: 40,
      wentOff: (reason) => said.push(reason),
    });
    await last.start();
    await until(() => said.length > 0);
    expect(said[0]).toContain('could not read');
    expect(readStored(file).on).toBe(false);
    expect((await last.status()).waiting).toBe(false);
  });

  test('Off while the start waits: it does not go on again', async () => {
    const file = freshFile();
    const options = { port: () => 1, file, startAgainMs: 5 };
    const first = new RemoteAccess({ ...options, way: fakeWay().way, gate: new RemoteSwitch() });
    await first.turnOn(true);
    const later = fakeWay();
    later.state.serving = { state: 'unknown' };
    const gate = new RemoteSwitch();
    const access = new RemoteAccess({ ...options, way: later.way, gate });
    await access.start();
    await access.turnOff();
    later.state.serving = { state: 'ours', name: NAME };
    await Bun.sleep(30);
    expect(gate.on).toBeNull();
    expect(readStored(file).on).toBe(false);
  });

  test('a restart with another login, or an answer not understood in time: off', async () => {
    for (const [serving, login, offRuns] of [
      [{ state: 'ours', name: NAME }, 'someone@example.com', true],
      [{ state: 'unknown' }, LOGIN, false],
      [{ state: 'public' }, LOGIN, true],
    ] as const) {
      const file = freshFile();
      await new RemoteAccess({
        way: fakeWay().way,
        gate: new RemoteSwitch(),
        port: () => 1,
        file,
      }).turnOn(true);
      const later = fakeWay();
      later.state.serving = serving;
      later.state.ready = { ok: true, value: { name: NAME, login } };
      const gate = new RemoteSwitch();
      const access = new RemoteAccess({
        way: later.way,
        gate,
        port: () => 1,
        file,
        startWaitMs: 0,
      });
      await access.start();
      expect(gate.on).toBeNull();
      expect(later.calls.includes('off')).toBe(offRuns);
      expect((await access.status()).offReason).toBeTruthy();
    }
  });
});

describe('a forward to this server', () => {
  test('a restart while something else forwards to this server: off, with that reason', async () => {
    const file = freshFile();
    await new RemoteAccess({
      way: fakeWay().way,
      gate: new RemoteSwitch(),
      port: () => 1,
      file,
    }).turnOn(true);
    const later = fakeWay();
    later.state.serving = {
      state: 'ours',
      name: NAME,
      forwarded: refusal(
        'forwarded',
        "Fake way also forwards TCP port 8443 to this server's port 1.",
        'Remove it with `fake-way off 8443`, then try again.',
      ),
    };
    const gate = new RemoteSwitch();
    const access = new RemoteAccess({ way: later.way, gate, port: () => 1, file });
    await access.start();
    expect(gate.on).toBeNull();
    // Ours is stopped, so nothing serves this server unseen; the forward is left to the owner.
    expect(later.calls).toContain('off');
    expect((await access.status()).offReason).toBe(
      "Fake way also forwards TCP port 8443 to this server's port 1. Remove it with `fake-way off 8443`, then try again.",
    );
    expect(readStored(file).on).toBe(false);
  });
});

describe('while on, the way in is read again', () => {
  const forwarded = refusal(
    'forwarded',
    "Fake way also forwards TCP port 8443 to this server's port 1.",
    'Remove it with `fake-way off 8443`, then try again.',
  );
  /** Remote access on over a fake way in, and what it said as it went off by itself. */
  const turnedOn = async () => {
    const fake = fakeWay();
    const gate = new RemoteSwitch();
    const file = freshFile();
    const said: string[] = [];
    const access = new RemoteAccess({
      way: fake.way,
      gate,
      port: () => 1,
      file,
      wentOff: (reason) => said.push(reason),
    });
    await access.turnOn(true);
    expect(gate.on).not.toBeNull();
    fake.calls.length = 0;
    return { ...fake, gate, file, said, access };
  };

  test('a forward made since then: off at once, with the reason kept and told', async () => {
    const { state, calls, gate, file, said, access } = await turnedOn();
    await access.look();
    expect(gate.on).not.toBeNull();
    expect(said).toEqual([]);
    const ended: string[] = [];
    gate.hold('phone-1', () => ended.push('phone-1'));
    state.serving = { state: 'ours', name: NAME, forwarded };
    await access.look();
    const reason =
      "Fake way also forwards TCP port 8443 to this server's port 1. Remove it with `fake-way off 8443`, then try again.";
    expect(gate.on).toBeNull();
    expect(ended).toEqual(['phone-1']);
    expect(calls).toContain('off');
    expect(said).toEqual([reason]);
    expect((await access.status()).offReason).toBe(reason);
    expect(readStored(file).on).toBe(false);
  });

  test('opened to the internet: off; an answer not read, or served no more: left as it is', async () => {
    const { state, gate, said, access } = await turnedOn();
    for (const serving of [{ state: 'unknown' }, { state: 'none' }, { state: 'other' }] as const) {
      state.serving = serving;
      await access.look();
      expect(gate.on).not.toBeNull();
    }
    state.serving = { state: 'public' };
    await access.look();
    expect(gate.on).toBeNull();
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('internet');
  });

  test('while off it asks nothing; watch looks by itself until it is stopped', async () => {
    const { state, calls, gate, said, access } = await turnedOn();
    await access.turnOff();
    calls.length = 0;
    await access.look();
    expect(calls).toEqual([]);
    await access.turnOn();
    state.serving = { state: 'ours', name: NAME, forwarded };
    access.watch(10);
    for (let i = 0; i < 100 && gate.on; i++) await Bun.sleep(10);
    access.stop();
    expect(gate.on).toBeNull();
    expect(said).toHaveLength(1);
    // Off by the owner's hand is no notice.
    await access.turnOff();
    expect(said).toHaveLength(1);
  });
});

describe('the switch through the server', () => {
  let running: Running;
  let base = '';
  let token = '';
  const fake = fakeWay();

  /** The Claude Code session requests are traced to; null for a person's browser. */
  let session: string | null = null;

  const start = (way: WayIn) =>
    serve({
      findSession: async () => (session ? { sessionId: session, cwd: null, pid: 2 } : null),
      host: '127.0.0.1',
      port: 0,
      way,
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

  beforeAll(() => {
    running = start(fake.way);
    base = `http://127.0.0.1:${running.server.port}`;
    token = terminalToken();
  });

  afterAll(async () => {
    await running?.stop();
  });

  /** This board's own page on this Mac. */
  const page = (method: string, path: string, change: Record<string, string | null> = {}) => {
    const own = `127.0.0.1:${running.server.port}`;
    const headers: Record<string, string> = {
      Host: own,
      Origin: `http://${own}`,
      'Sec-Fetch-Site': 'same-origin',
      'X-Vitrine-Token': token,
      'Content-Type': 'application/json',
    };
    for (const [key, value] of Object.entries(change)) {
      if (value === null) delete headers[key];
      else headers[key] = value;
    }
    return fetch(`${base}${path}`, {
      method,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify({ acknowledged: true }),
    });
  };

  const device = (path: string, cookie: string, method = 'GET') =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        Host: NAME,
        'X-Forwarded-For': '100.64.0.9',
        'X-Forwarded-Host': NAME,
        'X-Forwarded-Proto': 'https',
        'Tailscale-User-Login': LOGIN,
        Cookie: `${DEVICE_COOKIE}=${cookie}`,
        Origin: `https://${NAME}`,
        'X-Vitrine-Token': token,
      },
    });

  test("a command's call (no Sec-Fetch-Site), as a hosted session makes it, cannot turn it on", async () => {
    const res = await page('POST', '/api/remote/on', { 'Sec-Fetch-Site': null });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toContain('own page on this Mac');
    expect(fake.calls).not.toContain(`on ${running.server.port}`);
    expect(running.remote.on).toBeNull();
  });

  test('a request made below a Claude Code session turns nothing on and gets no code, whatever it says', async () => {
    session = 'c0ffee00-0000-4000-8000-000000000001';
    try {
      for (const path of ['/api/remote/on', '/api/remote/pair-code']) {
        const res = await page('POST', path);
        expect(`${path} ${res.status}`).toBe(`${path} 403`);
        expect(((await res.json()) as { error: string }).error).toBe(toPage(NO_SESSION_REMOTE));
      }
    } finally {
      session = null;
    }
    expect(running.remote.on).toBeNull();
  });

  test('where a request says it came from: the page, or a command by its name', () => {
    expect(askedFrom('Mozilla/5.0 (Macintosh) Safari/605.1')).toBe(
      'from the Settings page on this Mac',
    );
    expect(askedFrom('curl/8.7.1')).toBe('by a command on this Mac (curl)');
    expect(askedFrom(undefined)).toBe('by a command on this Mac');
  });

  test("On from the page serves this server's port; a device cannot use the switch; Off ends its stream", async () => {
    const status = (await (await page('GET', '/api/remote')).json()) as RemoteStatusResponse;
    expect(status).toMatchObject({ on: false, ready: true, name: NAME, way: 'Fake way' });
    const on = (await (await page('POST', '/api/remote/on')).json()) as RemoteStatusResponse;
    expect(on).toMatchObject({ on: true, address: `https://${NAME}` });
    expect(fake.calls).toContain(`on ${running.server.port}`);
    expect(JSON.parse(readFileSync(join(HOME, 'remote.json'), 'utf8'))).toMatchObject({
      on: true,
      name: NAME,
      login: LOGIN,
    });

    const db = open();
    const cookie = createDevice(db, { name: 'Phone', login: LOGIN }).token;
    // Turning it on is in the Inbox, whoever sent the request.
    const titles = listInbox(db).notifications.map((n) => `${n.kind} ${n.title}`);
    db.sqlite.close();
    expect(titles).toContain('remote-access Remote access was turned on');
    for (const [method, path] of [
      ['GET', '/api/remote'],
      ['POST', '/api/remote/on'],
      ['POST', '/api/remote/off'],
    ] as const) {
      const res = await device(path, cookie, method);
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 403`);
    }

    const events = await device('/api/events', cookie);
    expect(events.status).toBe(200);
    const reader = events.body?.getReader();
    await reader?.read();
    const off = (await (await page('POST', '/api/remote/off')).json()) as RemoteStatusResponse;
    expect(off.on).toBe(false);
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
    expect(fake.calls).toContain('off');
    expect((await device('/api/sessions', cookie)).status).toBe(421);
  });

  test('a restart through the server: off, with the reason, once the way in no longer serves it', async () => {
    await page('POST', '/api/remote/on');
    await running.stop();
    running = start(fake.way);
    base = `http://127.0.0.1:${running.server.port}`;
    // The port changed with the restart: what is served points at the old one, so not ours.
    fake.state.serving = { state: 'none' };
    const settled = async () => {
      for (let i = 0; i < 50; i++) {
        const s = (await (await page('GET', '/api/remote')).json()) as RemoteStatusResponse;
        if (s.on || s.offReason) return s;
        await Bun.sleep(20);
      }
      throw new Error('the start did not settle');
    };
    const after = await settled();
    expect(after.on).toBe(false);
    expect(after.offReason).toContain('no longer served');
    const db = open();
    const titles = listInbox(db).notifications.map((n) => `${n.kind} ${n.title}`);
    db.sqlite.close();
    expect(titles).toContain('remote-access Remote access went off by itself');
    expect(running.remote.on).toBeNull();
  });
});
