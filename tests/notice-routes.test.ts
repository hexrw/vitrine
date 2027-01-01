// The system notifications' endpoints (src/server/notice-routes.ts and the desktop app's in
// desktop-routes.ts): the page that claims one, the test from Settings, and the app's read of what it
// shows and its press of a button, with each refusal: no proof, from outside, a card that is
// answered. No server: the routes alone, on a store of the test's own.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import type { NoticeFacts } from '../src/core/notices.ts';
import { ensureSession } from '../src/core/store.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { desktopRoutes } from '../src/server/desktop-routes.ts';
import { DEVICE_COOKIE } from '../src/server/gate.ts';
import { macOnlyRoute } from '../src/server/mac-only.ts';
import { noticeRoutes } from '../src/server/notice-routes.ts';
import type { Shown } from '../src/server/notices.ts';
import { ownersRead, sessionRefusal } from '../src/server/owner-table.ts';
import type { DesktopNotices, DesktopStatusResponse, SystemNotice } from '../src/shared/types.ts';
import { asApp } from './desktop-proof.ts';
import { deviceRequest, LOOPBACK } from './device-request.ts';

const dir = mkdtempSync(join(tmpdir(), 'vnr-'));
process.env.VITRINE_HOME = join(dir, 'data');
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude');
const db = open();
const chat = new ChatLive();
afterAll(() => {
  chat.close();
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const local = { requestIP: () => ({ address: '127.0.0.1' }) };
const outside = { requestIP: () => ({ address: '192.168.1.20' }) };
const notice = { id: 'ask:a:1', title: 'Session a' } as SystemNotice;
const forApp: DesktopNotices = { show: [notice], open: [notice.id] };
let waiting: string | null = notice.id;
let told: Omit<NoticeFacts, 'id' | 'at'>[] = [];
let way: Shown = 'fallback';
let pressed: unknown[] = [];
let leases: unknown[] = [];

const app = new Hono();
noticeRoutes(app, db, {
  claim: (id) => {
    if (id !== waiting) return null;
    waiting = null;
    return notice;
  },
  tell: async (facts) => {
    told.push(facts);
    return way;
  },
  forPhone: (id) => (id === waiting ? notice : null),
  describe: (facts) => ({ id: 'test:1', ...facts }) as unknown as SystemNotice,
});
desktopRoutes(app, db, {
  live: chat,
  lease: { take: (...said) => void leases.push(said), closed: () => {} },
  notices: {
    forApp: () => forApp,
    press: async (...of) => {
      pressed.push(of);
      return of[1] === 'allow' ? 'done' : 'gone';
    },
  },
  socket: join(dir, 'none.sock'),
});
const post = (path: string, body: unknown, { proof = false, env = local } = {}) => {
  const text = JSON.stringify(body);
  const headers = {
    'Content-Type': 'application/json',
    ...(proof ? asApp('POST', path, text) : {}),
  };
  return app.request(path, { method: 'POST', body: text, headers }, env);
};

beforeEach(() => {
  waiting = notice.id;
  told = [];
  way = 'fallback';
  pressed = [];
  leases = [];
});

test('the first page that claims one gets it, the next does not', async () => {
  const path = `/api/notices/${encodeURIComponent(notice.id)}/claim`;
  const first = await post(path, {});
  expect([first.status, await first.json()]).toEqual([200, { notice }]);
  expect((await post(path, {})).status).toBe(404);
});

test('a test looks like the session that moved last, and says which way it went', async () => {
  expect(await (await post('/api/notices/test', {})).json()).toEqual({ way: 'fallback' });
  // Not the page it is asked for on: one about the page in front is not shown.
  const to = '/settings?group=notifications';
  expect(told[0]).toMatchObject({ kind: 'test', session: null, title: 'Vitrine', to });
  ensureSession(db, 'a', { cwd: '/Users/me/shop' });
  createHosted(db, {
    cwd: '/Users/me/shop',
    claudeSessionId: 'a',
    origin: 'new',
    state: 'running',
  });
  way = 'none';
  expect(await (await post('/api/notices/test', {})).json()).toEqual({ way: 'off' });
  expect(told[1]).toMatchObject({ kind: 'test', session: { id: 'a' } });
});

test('neither is for a caller from outside, and no session may claim or test', async () => {
  for (const path of ['/api/notices/x/claim', '/api/notices/test']) {
    expect((await post(path, {}, { env: outside })).status).toBe(403);
    expect(sessionRefusal('POST', path)).toBeTruthy();
  }
  expect(sessionRefusal('POST', '/api/desktop/notices/x/press')).toBeTruthy();
  expect([told, waiting]).toEqual([[], notice.id]);
});

test('a paired phone reads one as often as it asks, until it is over, and a test', async () => {
  const read = (path: string) => app.fetch(deviceRequest(path), LOOPBACK);
  const path = `/api/phone-notices/${encodeURIComponent(notice.id)}`;
  for (let n = 0; n < 2; n++) expect(await (await read(path)).json()).toEqual({ notice });
  waiting = null;
  expect((await read(path)).status).toBe(404);
  expect(await (await read('/api/phone-notices/test')).json()).toMatchObject({
    notice: { id: 'test:1', kind: 'test' },
  });
  expect(told).toEqual([]);
});

test('what a phone reads is for no page here, no caller from outside, no session and no change', async () => {
  for (const path of [`/api/phone-notices/${notice.id}`, '/api/phone-notices/test']) {
    expect((await app.request(path, {}, local)).status).toBe(403);
    expect((await app.request(path, {}, outside)).status).toBe(403);
    expect(ownersRead(path)).toBe(true);
  }
  expect(sessionRefusal('GET', '/api/phone-notices/:id')).toBeTruthy();
  // And those of this computer are no phone's: the gate's own list, which the request meets first.
  expect(macOnlyRoute('POST', '/api/notices/x/claim')).toBe(true);
  expect(macOnlyRoute('GET', '/api/phone-notices/x')).toBe(false);
});

test('the iPhone app sends the pairing cookie by the name it has here', () => {
  // No CI compiles the app; it asks for a session's picture with that cookie.
  const file = '../ios/VitrineKit/Sources/VitrineKit/NativeMessage.swift';
  const rules = readFileSync(join(import.meta.dir, file), 'utf8');
  expect(rules).toContain(`static let pairing = "${DEVICE_COOKIE}"`);
});

test('the app reads what it shows with its proof alone', async () => {
  const path = '/api/desktop/status';
  const read = async (headers: Record<string, string>) =>
    (await (await app.request(path, { headers }, local)).json()) as DesktopStatusResponse;
  expect((await read(asApp('GET', path))).notices).toEqual(forApp);
  expect((await read({})).notices).toBeUndefined();
});

test('the app says that it shows them as it takes its lease; an older one does not', async () => {
  const path = '/api/desktop/lease';
  await post(path, { notifying: true, notices: true }, { proof: true });
  await post(path, { notifying: true }, { proof: true });
  expect(leases).toEqual([
    [true, true],
    [true, false],
  ]);
});

test('a press is the app’s with its proof, and 409 when it answers nothing any more', async () => {
  const path = `/api/desktop/notices/${encodeURIComponent(notice.id)}/press`;
  expect((await post(path, { action: 'allow' })).status).toBe(403);
  expect((await post(path, { action: 'allow' }, { proof: true, env: outside })).status).toBe(403);
  expect(pressed).toEqual([]);
  expect((await post(path, { action: 'allow' }, { proof: true })).status).toBe(204);
  expect((await post(path, { action: 'reply', text: 'red' }, { proof: true })).status).toBe(409);
  expect((await post(path, { text: 'red' }, { proof: true })).status).toBe(400);
  expect(pressed).toEqual([
    [notice.id, 'allow', null],
    [notice.id, 'reply', 'red'],
  ]);
});
