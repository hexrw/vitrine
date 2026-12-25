// What only the owner does with a session, by the routes (src/server/owner-only.ts), and the
// settings that hold sessions (settings-routes.ts): a request made below a Claude Code session is
// refused in words on each, and so is one whose caller hung up before it was looked at; the owner
// at this Mac and a paired device go through. The walk itself is tests/remote-own-page.test.ts's.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { createHosted, updateHosted } from '../src/core/hosted.ts';
import { getSettings } from '../src/core/settings.ts';
import type { FindSession, ProcessSession } from '../src/core/vault/caller.ts';
import { SDK_FEATURE } from '../src/daemon/protocol.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { helperRoutes } from '../src/server/helper/routes.ts';
import type { Helper } from '../src/server/helper/service.ts';
import { improveRoutes } from '../src/server/improve/routes.ts';
import type { Reviewer } from '../src/server/improve/service.ts';
import { MAC_ONLY_SETTINGS, macOnlyRoute, sessionMayChange } from '../src/server/mac-only.ts';
import { masterRoutes } from '../src/server/master/routes.ts';
import type { Master } from '../src/server/master/service.ts';
import {
  NO_SESSION_ASKS,
  NO_SESSION_DRAFTS,
  NO_SESSION_READS,
  OWNER_DOES,
  OWNER_RECORDS,
  ownerOnlyRoutes,
  rememberOwners,
} from '../src/server/owner-only.ts';
import { CALLER_GONE, CALLER_GONE_STATUS, KNOWN_MS } from '../src/server/peers.ts';
import { routineRoutes } from '../src/server/routine-routes.ts';
import type { Scheduler } from '../src/server/scheduler.ts';
import { noSessionSets } from '../src/server/settings-routes.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import { SETTINGS } from '../src/shared/settings-registry.ts';
import { deviceRequest, LOOPBACK } from './device-request.ts';
import { SdkDaemonFake } from './sdk-daemon-fake.ts';

const SESSION: ProcessSession = {
  sessionId: 'c0ffee00-0000-4000-8000-000000000002',
  cwd: null,
  pid: 300,
};

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-owner-only-')));
const home = process.env.VITRINE_HOME;
const claude = process.env.CLAUDE_CONFIG_DIR;
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
const TOKEN = 'owner-only-token';
const daemon = new SdkDaemonFake(join(root, 'fake.sock'));
const chat = new ChatLive();
/** What each request's process is found below; null: no session; `gone`: it left before that. */
let above: ProcessSession | 'gone' | null = null;

const hub = new ChangeHub(1);
const app = createApp({ db, hub, webRoot: join(root, 'web'), findSession: async () => above });

/** The bridge, new for each test: a connection it found no session behind is remembered. */
const makeBridge = () =>
  new TerminalBridge({
    db,
    host: '127.0.0.1',
    socket: daemon.socket,
    token: () => TOKEN,
    boardToken: () => undefined,
    chat,
    ownFeatures: [SDK_FEATURE],
    vaultFindSession: async () => above,
  });
let bridge = makeBridge();

const made = createHosted(db, { cwd: root, state: 'running', origin: 'new' });
const row = updateHosted(db, made.id, { backing: 'chat' }) ?? made;
daemon.add(row);

beforeEach(() => {
  bridge.close();
  bridge = makeBridge();
  above = null;
  daemon.asked.length = 0;
});

afterAll(() => {
  chat.close();
  bridge.close();
  daemon.stop();
  if (home === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = home;
  if (claude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = claude;
  hub.close();
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const BODIES: Record<string, unknown> = {
  ask: { question: 'What is left?' },
  rewind: { at: 'none' },
  'sdk/control': { method: 'setPermissionMode', value: 'auto' },
  'chat/kept-draft': { page: 'page-1', text: 'Not sent yet', files: [] },
};
const bodyOf = (path: string) => BODIES[path.replace('/api/hosted-sessions/:id/', '')] ?? {};
const at = (path: string) => path.replace(':id', row.id).replace(/:\w+/, 'none-1');

async function answer(req: Request): Promise<{ status: number; error: string | null }> {
  // The chats' streams ask the server not to end a quiet connection.
  const server = { ...LOOPBACK, timeout() {} };
  const res = await bridge.fetch(req, server as unknown as Bun.Server<BridgeSocket>);
  if (!res) throw new Error('upgraded');
  // A route this bridge has no part for (the master's) answers in plain text.
  const text = await res.text();
  const said = text.startsWith('{') ? (JSON.parse(text) as { error?: string }) : {};
  return { status: res.status, error: said.error ?? null };
}

/** As a program on this Mac asks, with the terminal token any of them can fetch. */
const local = (method: string, path: string, signal?: AbortSignal) =>
  answer(
    new Request(`http://localhost:4747${at(path)}`, {
      method,
      signal,
      headers: {
        Host: 'localhost:4747',
        'X-Vitrine-Token': TOKEN,
        'Sec-Fetch-Site': 'same-origin',
        'Content-Type': 'application/json',
      },
      ...(method === 'GET' ? {} : { body: JSON.stringify(bodyOf(path)) }),
    }),
  );

describe('the owner’s own acts on a session', () => {
  test('each is refused in words to a request made below a session, and nothing is done', async () => {
    above = SESSION;
    for (const [method, path, why] of OWNER_DOES) {
      expect({ path, ...(await local(method, path)) }).toEqual({ path, status: 403, error: why });
      expect(why).toContain('Only the owner');
    }
    expect(daemon.asked).toEqual([]);
    expect(db.sqlite.query('SELECT count(*) AS n FROM chat_drafts').get()).toEqual({ n: 0 });
  });

  test('the owner’s page and command go through, and so does a paired device', async () => {
    for (const [method, path, why] of OWNER_DOES) {
      expect({ path, refused: (await local(method, path)).error === why }).toEqual({
        path,
        refused: false,
      });
    }
    // Its mode was changed: the route itself answered.
    expect(daemon.calls('sdkControl')).toHaveLength(1);
    // The way in's own process is on this Mac: a device is never traced through it.
    bridge.close();
    bridge = makeBridge();
    above = SESSION;
    for (const [method, path, why] of OWNER_DOES) {
      // The gate refuses a device the Mac-only ones before any route.
      if (macOnlyRoute(method, at(path))) continue;
      const said = await answer(
        deviceRequest(at(path), {
          method,
          headers: { 'X-Vitrine-Token': TOKEN },
          ...(method === 'GET' ? {} : { body: bodyOf(path) }),
        }),
      );
      expect({ path, refused: said.error === why }).toEqual({ path, refused: false });
    }
  });

  test('a connection that is no session’s is not traced again for a while; a session’s always is', async () => {
    let asked = 0;
    let found: ProcessSession | 'gone' | null = null;
    let now = 1_000_000;
    const find: FindSession = async () => {
      asked += 1;
      return found;
    };
    const remembered = rememberOwners(find, () => now);
    const page = { address: '127.0.0.1', port: 50001 };
    expect(await remembered(page)).toBeNull();
    now += KNOWN_MS - 1;
    expect(await remembered(page)).toBeNull();
    expect(asked).toBe(1);
    found = SESSION;
    expect(await remembered({ ...page, port: 50002 })).toEqual(SESSION);
    expect(await remembered({ ...page, port: 50002 })).toEqual(SESSION);
    expect(asked).toBe(3);
    now += 1;
    expect(await remembered(page)).toEqual(SESSION);
    expect(asked).toBe(4);
    // Kept from when it was found, not from its last use: a port may change hands in between.
    found = null;
    const busy = { ...page, port: 50004 };
    for (let at = 0; at < KNOWN_MS; at += 1000) {
      expect(await remembered(busy)).toBeNull();
      now += 1000;
    }
    found = SESSION;
    expect(await remembered(busy)).toEqual(SESSION);
    // A caller that is gone is not kept either: its port may be anybody's next.
    found = 'gone';
    expect(await remembered({ ...page, port: 50003 })).toBe('gone');
    found = SESSION;
    expect(await remembered({ ...page, port: 50003 })).toEqual(SESSION);
  });

  test('none is done for a caller that hung up before it was looked at, and none is kept', async () => {
    above = 'gone';
    const refused = { status: CALLER_GONE_STATUS, error: CALLER_GONE };
    for (const [method, path] of OWNER_DOES) {
      const said = await local(method, path, AbortSignal.abort());
      expect({ path, ...said }).toEqual({ path, ...refused });
    }
    expect(await local('POST', '/api/master/messages', AbortSignal.abort())).toEqual(refused);
    expect(daemon.asked).toEqual([]);
    expect(db.sqlite.query('SELECT count(*) AS n FROM chat_drafts').get()).toEqual({ n: 0 });
    // The next one on that port is looked at again.
    above = SESSION;
    const path = '/api/hosted-sessions/:id/ask';
    expect(await local('POST', path)).toEqual({ status: 403, error: NO_SESSION_ASKS });
    // Still there though nothing is listed for it: the owner is not locked out.
    above = 'gone';
    expect((await local('POST', path)).error).not.toBe(CALLER_GONE);
  });

  test('the route starts only once the trace is over', async () => {
    let started = 0;
    const looked = Promise.withResolvers<ProcessSession | null>();
    const app = new Hono();
    ownerOnlyRoutes(app, () => looked.promise);
    app.all('*', (c) => {
      started += 1;
      return c.json({});
    });
    const asked = ['/api/hosted-sessions', '/api/master/messages', '/api/routines'].map((path) =>
      app.request(path, { method: 'POST' }, LOOPBACK),
    );
    await Bun.sleep(20);
    expect(started).toBe(0);
    looked.resolve(SESSION);
    for (const res of await Promise.all(asked)) expect(res.status).toBe(403);
    expect(started).toBe(0);
  });
});

describe('the master’s and the helper’s chats, routines and improvements', () => {
  /** Every write to them, as their routes register it. */
  const writes = (() => {
    const app = new Hono();
    const body = async () => ({});
    masterRoutes(app, {} as Master, body);
    helperRoutes(app, {} as Helper, body);
    improveRoutes(app, {} as Reviewer);
    routineRoutes(app, db, {} as Scheduler, () => {}, Date.now);
    return app.routes.filter((r) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method));
  })();
  /** What of the two chats is read, as their routes register it. */
  const reads = (() => {
    const app = new Hono();
    const body = async () => ({});
    masterRoutes(app, {} as Master, body);
    helperRoutes(app, {} as Helper, body);
    return [...new Set(app.routes.filter((r) => r.method === 'GET').map((r) => r.path))];
  })();

  test('a session writes nothing there as the owner, the master’s Off included', async () => {
    const paths = writes.map((r) => r.path);
    for (const path of [
      '/api/master/messages',
      '/api/master/direct',
      '/api/master/off',
      '/api/helper/messages',
      '/api/routines',
      '/api/routines/:id/accept',
      '/api/improve/changes/:id',
      '/api/improve/apply',
    ]) {
      expect(paths).toContain(path);
    }
    above = SESSION;
    for (const { method, path } of writes) {
      const { status, error } = await local(method, path);
      expect([method, path, status]).toEqual([method, path, 403]);
      expect(error).toMatch(/^A Claude Code session asked for this\. Only the owner /);
    }
    // Nor by another spelling, nor the box's text kept for the Master page.
    expect((await local('POST', '/api/master/%6Fn')).status).toBe(403);
    for (const method of ['GET', 'PUT']) {
      expect((await local(method, '/api/hosted-sessions/master/chat/kept-draft')).error).toBe(
        NO_SESSION_DRAFTS,
      );
    }
  });

  test('a session reads neither conversation; the owner’s page and a paired device do', async () => {
    // The streams end only when their reader leaves, and answer the owner on the real server.
    const kept = reads.filter((path) => !path.endsWith('/stream'));
    for (const path of ['/api/master', '/api/helper']) expect(kept).toContain(path);
    above = SESSION;
    for (const path of reads) {
      expect([path, await local('GET', path)]).toEqual([
        path,
        { status: 403, error: NO_SESSION_READS },
      ]);
    }
    // Routines and improvements stay a session's to read: it proposes and suggests there.
    expect((await local('GET', '/api/routines')).status).not.toBe(403);
    for (const path of kept) {
      if (macOnlyRoute('GET', at(path))) continue;
      const said = await answer(deviceRequest(at(path), { headers: { 'X-Vitrine-Token': TOKEN } }));
      expect([path, said.error === NO_SESSION_READS]).toEqual([path, false]);
    }
    bridge.close();
    bridge = makeBridge();
    above = null;
    for (const path of kept) {
      expect([path, (await local('GET', path)).error === NO_SESSION_READS]).toEqual([path, false]);
    }
  });

  test('the owner’s page and a paired device write there as before', async () => {
    const refused = (error: string | null) => error?.startsWith('A Claude Code session') ?? false;
    for (const { method, path } of writes) {
      expect([path, refused((await local(method, path)).error)]).toEqual([path, false]);
    }
    bridge.close();
    bridge = makeBridge();
    above = SESSION;
    for (const { method, path } of writes) {
      if (macOnlyRoute(method, at(path))) continue;
      const init = { method, headers: { 'X-Vitrine-Token': TOKEN }, body: {} };
      const said = await answer(deviceRequest(at(path), init));
      expect([path, refused(said.error)]).toEqual([path, false]);
    }
  });
});

/** The app behind the bridge, asked from this Mac. */
const ask = async (method: string, path: string, body: unknown, signal?: AbortSignal) => {
  const res = await app.request(
    path,
    { method, signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    LOOPBACK,
  );
  const said = (await res.json()) as { error?: string };
  return { status: res.status, error: said.error ?? null };
};

describe('a session’s records, signed as the owner here, and deleting a suggestion', () => {
  test('a session does none of it; the owner and a paired device do', async () => {
    above = SESSION;
    for (const [method, path, why] of OWNER_RECORDS)
      expect({ path, ...(await ask(method, at(path), {})) }).toEqual({
        path,
        status: 403,
        error: why,
      });
    for (const [method, path, why] of OWNER_RECORDS) {
      const res = await app.fetch(deviceRequest(at(path), { method, body: {} }), LOOPBACK);
      expect([path, (await res.text()).includes(why)]).toEqual([path, false]);
    }
    above = 'gone';
    for (const [method, path] of OWNER_RECORDS)
      expect({ path, ...(await ask(method, at(path), {}, AbortSignal.abort())) }).toEqual({
        path,
        status: CALLER_GONE_STATUS,
        error: CALLER_GONE,
      });
    above = null;
    // Another connection: the walk's answer is kept by port.
    for (const [method, path, why] of OWNER_RECORDS)
      expect([path, (await ask(method, at(path), {})).error === why]).toEqual([path, false]);
  });
});

describe('the settings that hold sessions', () => {
  const patch = (body: object) => ask('PATCH', '/api/settings', body);
  const reset = (keys?: string[]) => ask('POST', '/api/settings/reset', keys ? { keys } : {});

  test('a session changes none of them, by a change or a reset; the owner every one', async () => {
    above = SESSION;
    for (const def of SETTINGS) {
      const { status, error } = await reset([def.key]);
      const refused = sessionMayChange(def) ? null : noSessionSets([def.key]);
      expect([def.key, status, error]).toEqual([def.key, refused ? 403 : 200, refused]);
    }
    expect(await patch({ theme: 'dark', autoAccept: 'everything', askSpendUsd: 50 })).toEqual({
      status: 403,
      // In the registry's order.
      error: noSessionSets(['askSpendUsd', 'autoAccept']),
    });
    // Refused whole: what it might change among them is not changed either.
    expect(getSettings(db).theme).not.toBe('dark');
    expect((await patch({ theme: 'dark' })).status).toBe(200);
    expect(await reset()).toEqual({ status: 403, error: noSessionSets([]) });
    // Nor one that hung up before it was looked at.
    above = 'gone';
    const spend = getSettings(db).askSpendUsd;
    expect(await ask('PATCH', '/api/settings', { askSpendUsd: 40 }, AbortSignal.abort())).toEqual({
      status: CALLER_GONE_STATUS,
      error: CALLER_GONE,
    });
    expect(getSettings(db).askSpendUsd).toBe(spend);
    above = null;
    for (const def of SETTINGS)
      expect([def.key, (await reset([def.key])).status]).toEqual([def.key, 200]);
    expect((await patch({ autoAccept: 'edits', askSpendUsd: 2 })).status).toBe(200);
    expect(getSettings(db).askSpendUsd).toBe(2);
    expect((await reset()).status).toBe(200);
  });

  test('those named: what accepts prompts, spends, hides a notice or starts sessions', () => {
    const may = new Set(SETTINGS.filter(sessionMayChange).map((def) => def.key));
    for (const key of [
      'autoAccept',
      'autoAcceptWaitSeconds',
      'inboxMuted',
      'askSpendDayUsd',
      'scheduledSpendDayUsd',
      'wakePerDay',
      'sessionSelfControl',
      'startPermissionMode',
      'mailboxes',
    ] as const) {
      expect([key, may.has(key)]).toEqual([key, false]);
    }
    for (const key of MAC_ONLY_SETTINGS) expect([key, may.has(key)]).toEqual([key, false]);
    expect(may.has('theme')).toBe(true);
  });

  test('a paired device changes one no session may, when it is not the Mac’s alone', async () => {
    above = SESSION;
    const res = await app.fetch(
      deviceRequest('/api/settings', { method: 'PATCH', body: { inboxMuted: ['note'] } }),
      LOOPBACK,
    );
    expect(res.status).toBe(200);
  });
});
