// The two sides of what a session asks the desktop app to do (src/server/system-routes.ts), behind
// the owner's guard as the server has it: a session asks, reads its own and takes one back, and
// nothing else; the owner allows, remembers, denies and revokes; an app that is a stand-in claims
// the work once and says what came of it (src/server/desktop-routes.ts).
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { NOTHING_READ } from '../src/core/machine.ts';
import { MachineReader } from '../src/core/machine-reads.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession, listSessions } from '../src/core/store.ts';
import { APP_CLOSED, NO_APP, NO_SCREEN } from '../src/core/system-requests.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { desktopKey, proofOf } from '../src/server/desktop-key.ts';
import { desktopRoutes } from '../src/server/desktop-routes.ts';
import { ownerOnlyRoutes } from '../src/server/owner-only.ts';
import { NO_SESSION_ALLOWS } from '../src/server/owner-table.ts';
import { savedRoutes } from '../src/server/saved-routes.ts';
import { SavedRuns } from '../src/server/saved-runs.ts';
import { NO_SESSION_HERE, systemRoutes } from '../src/server/system-routes.ts';
import { needsYou } from '../src/shared/needs-you.ts';
import type {
  DesktopStatusResponse,
  DesktopWorkResponse,
  SystemAgentResponse,
  SystemRequestsResponse,
  SystemRulesResponse,
} from '../src/shared/types.ts';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'vsr-')));
process.env.VITRINE_HOME = join(dir, 'data');
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude');
const db = open();
const chat = new ChatLive();
afterAll(() => {
  chat.close();
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});
const shop = join(dir, 'shop');
mkdirSync(shop);

/** Who the process at the far end is: a session's, or the owner's (null). */
let caller: string | null = null;
let app = { open: true, installed: true };
/** A person's own computer, last touched this long ago; null: a server's reads. */
let idle: number | null = 0;
let changed: (readonly string[] | undefined)[] = [];

const server = new Hono();
const findSession = async () => (caller ? { sessionId: caller, cwd: shop, pid: 42 } : null);
const machine = () =>
  new MachineReader(async () =>
    idle === null
      ? { ...NOTHING_READ, container: true }
      : { ...NOTHING_READ, battery: true, idleSeconds: idle },
  );
const options = {
  notify: (ids?: readonly string[]) => void changed.push(ids),
  get machine() {
    return machine();
  },
};
ownerOnlyRoutes(server, findSession);
const reader = { read: () => machine().read() } as MachineReader;
systemRoutes(server, db, {
  findSession,
  machine: reader,
  app: { open: () => app.open, installed: () => app.installed },
  own: () => ({ port: 4747, names: [] }),
  notify: options.notify,
});
savedRoutes(server, db, {
  machine: reader,
  app: { open: () => app.open, installed: () => app.installed },
  runs: new SavedRuns(),
});
desktopRoutes(server, db, {
  live: chat,
  lease: { take: () => {}, closed: () => {} },
  machine: reader,
  notify: options.notify,
  socket: join(dir, 'none.sock'),
});

let port = 50_000;
const call = async (
  who: string | null,
  method: string,
  path: string,
  payload?: object,
  headers: Record<string, string> = {},
) => {
  caller = who;
  // A connection of its own each time: the guard remembers whose one was.
  const from = { address: '127.0.0.1', port: ++port };
  const res = await server.request(
    path,
    {
      method,
      headers: { ...(payload ? { 'content-type': 'application/json' } : {}), ...headers },
      body: payload ? JSON.stringify(payload) : undefined,
    },
    { requestIP: () => from, port: 4747 },
  );
  const text = await res.text();
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the answer it asked for.
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any, res, text };
};
const ASK = '/api/system/agent/request';
const URL_5173 = { action: 'open-url', target: 'http://localhost:5173/cart', why: 'the cart' };
const asks = async (who: string, what: object = URL_5173) =>
  (await call(who, 'POST', ASK, what)).body as SystemAgentResponse;
const NONCE = { 'X-Vitrine-Nonce': 'ab'.repeat(16) };
const claim = async () => {
  const path = '/api/desktop/work/claim';
  const { body, res, text } = await call(null, 'POST', path, undefined, NONCE);
  const proof = proofOf(desktopKey(), NONCE['X-Vitrine-Nonce'], path, text);
  expect(res.headers.get('X-Vitrine-Proof')).toBe(proof);
  return (body as DesktopWorkResponse).work;
};
const status = async () =>
  (await call(null, 'GET', '/api/desktop/status')).body as DesktopStatusResponse;

beforeEach(() => {
  db.sqlite.exec('DELETE FROM system_requests; DELETE FROM system_rules; DELETE FROM sessions;');
  db.insert(t.projects)
    .values({ id: 'p-shop', key: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1 })
    .onConflictDoNothing()
    .run();
  for (const id of ['sys-a', 'sys-b']) {
    ensureSession(db, id, { cwd: shop, name: `Claude names ${id}` });
    db.update(t.sessions)
      .set({ status: 'busy', projectId: 'p-shop' })
      .where(eq(t.sessions.id, id))
      .run();
  }
  app = { open: true, installed: true };
  idle = 0;
  changed = [];
});

describe('a session', () => {
  test('asks, and hears where its request stands; the pages hear of it', async () => {
    const { request, note } = await asks('sys-a');
    expect(request).toMatchObject({ sessionId: 'sys-a', state: 'waiting', why: 'the cart' });
    expect(note).toBeNull();
    expect(changed).toEqual([['sys-a']]);
    const again = await call('sys-a', 'GET', `/api/system/agent/requests/${request.id}`);
    expect(again.body.request).toEqual(request);
    const all = await call('sys-a', 'GET', '/api/system/agent/requests');
    expect(all.body.requests).toEqual([request]);
  });

  test('is who the server finds, whatever it says it is', async () => {
    const headers = { 'x-vitrine-session': 'sys-b' };
    const { body } = await call('sys-a', 'POST', ASK, { ...URL_5173, sessionId: 'sys-b' }, headers);
    expect(body.request.sessionId).toBe('sys-a');
    const none = await call(null, 'POST', ASK, URL_5173, headers);
    expect(none).toMatchObject({ status: 403, body: { error: NO_SESSION_HERE } });
  });

  test('asks by the command alone, never from a page', async () => {
    for (const headers of [
      { Origin: 'http://localhost:4747' },
      { 'Sec-Fetch-Site': 'same-origin' },
    ]) {
      expect((await call('sys-a', 'POST', ASK, URL_5173, headers)).status).toBe(403);
    }
  });

  test('neither reads nor takes back another’s', async () => {
    const { request } = await asks('sys-a');
    const path = `/api/system/agent/requests/${request.id}`;
    expect((await call('sys-b', 'GET', path)).status).toBe(404);
    expect((await call('sys-b', 'POST', `${path}/cancel`)).status).toBe(409);
    expect((await call('sys-a', 'POST', `${path}/cancel`)).body.request.state).toBe('cancelled');
  });

  test('never allows, remembers, lists, revokes, claims or reports', async () => {
    const { request } = await asks('sys-a');
    await call(null, 'POST', `/api/system/requests/${(await asks('sys-b')).request.id}/answer`, {
      allow: true,
      remember: 'session',
    });
    const { rules } = (await call(null, 'GET', '/api/system/rules')).body as SystemRulesResponse;
    for (const [method, path, payload] of [
      ['POST', `/api/system/requests/${request.id}/answer`, { allow: true }],
      ['POST', `/api/system/requests/${request.id}/answer`, { allow: true, remember: 'project' }],
      ['POST', '/api/desktop/answer', { request: request.id, answer: 'allow', whole: 'x' }],
      ['GET', '/api/system/requests', undefined],
      ['GET', '/api/system/rules', undefined],
      ['DELETE', `/api/system/rules/${rules[0]?.id}`, undefined],
      ['GET', '/api/system/actions', undefined],
      ['POST', '/api/system/actions', { name: 'x', kind: 'command', text: 'id' }],
      ['POST', '/api/system/actions/test', { kind: 'command', text: 'id' }],
      ['PUT', '/api/system/actions/a1', { name: 'x', kind: 'command', text: 'id' }],
      ['DELETE', '/api/system/actions/a1', undefined],
      ['POST', '/api/system/actions/a1/run', { values: {} }],
      ['GET', '/api/system/runs/r1', undefined],
      ['POST', '/api/desktop/work/claim', undefined],
      ['POST', `/api/desktop/work/${request.id}/outcome`, { outcome: 'done' }],
    ] as const) {
      const { status, body } = await call('sys-a', method, path, payload, NONCE);
      expect([method, path, status]).toEqual([method, path, 403]);
      if (path !== '/api/desktop/answer') expect(body.error).toBe(NO_SESSION_ALLOWS);
    }
    const mine = await call('sys-a', 'GET', `/api/system/agent/requests/${request.id}`);
    expect(mine.body.request.state).toBe('waiting');
    expect(
      ((await call(null, 'GET', '/api/system/rules')).body as SystemRulesResponse).rules,
    ).toEqual(rules);
  });

  test('is offered four actions, and none of what is never offered', async () => {
    for (const action of [
      'keystroke',
      'click',
      'type',
      'capture',
      'screenshot',
      'clipboard',
      'selection',
      'finder-selection',
      'browser-tab',
      'keychain',
      'password',
      'open-settings',
      'system-settings',
      'sudo',
      'run-saved',
      'propose',
      'osascript',
      'open-app',
      'quit-app',
      'notify',
      '',
      null,
    ]) {
      const { status, body } = await call('sys-a', 'POST', ASK, { action, target: 'x' });
      expect([action, status]).toEqual([action, 400]);
      expect(body.error).toBe('A session may ask for: open-url, open-folder, show-file, run.');
    }
    expect(db.select().from(t.systemRequests).all()).toEqual([]);
  });

  test('is told in one sentence that nothing can be opened here', async () => {
    idle = null;
    expect((await asks('sys-a')).request).toMatchObject({ state: 'refused', say: NO_SCREEN });
    idle = 0;
    app = { open: false, installed: false };
    expect((await asks('sys-a')).request).toMatchObject({ state: 'refused', say: NO_APP });
    app = { open: false, installed: true };
    expect(await asks('sys-a')).toMatchObject({ request: { state: 'waiting' }, note: APP_CLOSED });
  });

  test('has its own folder opened, not one it names', async () => {
    const { request } = await asks('sys-a', { action: 'open-folder', place: 'files', folder: '/' });
    expect(request).toMatchObject({ folder: shop, target: '' });
  });
});

describe('the owner', () => {
  test('sees what waits with its session, and answers it once', async () => {
    const { request } = await asks('sys-a');
    const seen = (await call(null, 'GET', '/api/system/requests')).body as SystemRequestsResponse;
    expect(seen.waiting).toHaveLength(1);
    expect(seen.waiting[0]).toMatchObject({
      id: request.id,
      session: { id: 'sys-a', title: 'Claude names sys-a', project: 'Shop' },
    });
    expect(seen.record).toEqual([]);
    const path = `/api/system/requests/${request.id}/answer`;
    expect((await call(null, 'POST', path, { allow: 'yes' })).status).toBe(400);
    expect((await call(null, 'POST', path, { allow: true, remember: 'always' })).status).toBe(400);
    expect((await call(null, 'POST', path, { allow: false })).body.request.state).toBe('denied');
    expect((await call(null, 'POST', path, { allow: true })).status).toBe(409);
    expect(await claim()).toBeNull();
    const after = (await call(null, 'GET', '/api/system/requests')).body as SystemRequestsResponse;
    expect(after.waiting).toEqual([]);
    expect(after.record.map((r) => r.id)).toEqual([request.id]);
  });

  test('remembers for the project, and takes it back', async () => {
    const { request } = await asks('sys-a');
    await call(null, 'POST', `/api/system/requests/${request.id}/answer`, {
      allow: true,
      remember: 'project',
    });
    expect((await asks('sys-b')).request).toMatchObject({ state: 'allowed', decidedBy: 'rule' });
    const { rules } = (await call(null, 'GET', '/api/system/rules')).body as SystemRulesResponse;
    expect(rules).toMatchObject([
      { name: 'Shop', reach: 'project', fixed: 'localhost:5173', uses: 2 },
    ]);
    const path = `/api/system/rules/${rules[0]?.id}`;
    expect((await call(null, 'DELETE', path)).status).toBe(204);
    expect((await call(null, 'DELETE', path)).status).toBe(404);
    const other = { ...URL_5173, target: 'http://localhost:5173/2' };
    expect((await asks('sys-b', other)).request.state).toBe('waiting');
  });

  test('what waits counts as the pages count it, and is on the app’s list once', async () => {
    await asks('sys-a');
    await asks('sys-a', { action: 'open-folder', place: 'editor' });
    const said = await status();
    expect(said.count).toBe(2);
    expect(said.count).toBe(needsYou(listSessions(db), []).count);
    expect(said.asking).toHaveLength(1);
    expect(said.asking?.[0]).toMatchObject({
      id: 'sys-a',
      kind: 'permission',
      text: 'Open an address: http://localhost:5173/cart',
      request: { kind: 'permission', whole: 'http://localhost:5173/cart' },
    });
    expect(said.work).toBe(0);
  });

  test('answers from a notification, for this once, only what it showed whole', async () => {
    const { request } = await asks('sys-a');
    const answer = (whole: string) =>
      call(null, 'POST', '/api/desktop/answer', { request: request.id, answer: 'allow', whole });
    expect((await answer('http://localhost:5173/')).status).toBe(409);
    expect((await answer('http://localhost:5173/cart')).status).toBe(200);
    expect((await answer('http://localhost:5173/cart')).status).toBe(409);
    expect((await call(null, 'GET', '/api/system/rules')).body.rules).toEqual([]);
    expect((await status()).work).toBe(1);

    const long = `http://localhost:5173/${'a'.repeat(120)}`;
    await asks('sys-b', { ...URL_5173, target: long });
    setSettings(db, { notificationsHide: true });
    expect((await status()).asking?.[0]?.request?.whole).toBeNull();
    setSettings(db, { notificationsHide: false });
    expect((await status()).asking?.[0]?.request?.whole).toBeNull();
  });
});

describe('the app', () => {
  test('is handed what was allowed once, and its word ends it for the session', async () => {
    const { request } = await asks('sys-a');
    expect(await claim()).toBeNull();
    await call(null, 'POST', `/api/system/requests/${request.id}/answer`, { allow: true });
    expect((await status()).work).toBe(1);
    const outcome = `/api/desktop/work/${request.id}/outcome`;
    expect((await call(null, 'POST', outcome, { outcome: 'done' })).status).toBe(409);
    expect(await claim()).toEqual({
      id: request.id,
      action: 'open-url',
      address: 'http://localhost:5173/cart',
    });
    expect(await claim()).toBeNull();
    expect((await status()).work).toBe(0);
    expect((await call(null, 'POST', outcome, { outcome: 'maybe' })).status).toBe(400);
    expect((await call(null, 'POST', outcome, { outcome: 'done' })).status).toBe(204);
    expect((await call(null, 'POST', outcome, { outcome: 'failed' })).status).toBe(409);
    const own = await call('sys-a', 'GET', `/api/system/agent/requests/${request.id}?wait=8`);
    expect(own.body.request).toMatchObject({ state: 'allowed', outcome: 'done' });
  });

  test('gives no work without its nonce', async () => {
    const { request } = await asks('sys-a');
    await call(null, 'POST', `/api/system/requests/${request.id}/answer`, { allow: true });
    expect((await call(null, 'POST', '/api/desktop/work/claim')).status).toBe(400);
    // And it was not taken by that.
    expect((await claim())?.id).toBe(request.id);
  });
});
