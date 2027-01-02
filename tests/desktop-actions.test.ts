// The saved actions in the desktop app's menu (docs/desktop.md, "Saved actions"): what it lists, and
// the owner's click on one. No session daemon and no server here: the routes alone, on a store of
// the test's own.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import {
  addSaved,
  listSaved,
  MENU_MAX,
  menuMark,
  ranSaved,
  removeSaved,
} from '../src/core/saved-actions.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { desktopKey, proofOf } from '../src/server/desktop-key.ts';
import { desktopRoutes } from '../src/server/desktop-routes.ts';
import type {
  DesktopActionsResponse,
  DesktopWorkResponse,
  SavedAction,
  SavedDraft,
} from '../src/shared/types.ts';
import { asApp, NONCE } from './desktop-proof.ts';

const dir = mkdtempSync(join(tmpdir(), 'vda-'));
process.env.VITRINE_HOME = join(dir, 'data');
const db = open();
const chat = new ChatLive();
afterAll(() => {
  chat.close();
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

// As the server gives it: a caller on this computer (peerOf in src/server/gate.ts).
const env = { requestIP: () => ({ address: '127.0.0.1' }) };
const app = new Hono();
desktopRoutes(app, db, {
  live: chat,
  lease: { take: () => {}, closed: () => {} },
  socket: join(dir, 'none.sock'),
});

test('the saved actions in its menu, and a click on one, which it then takes as work', async () => {
  const post = (path: string, extra: Record<string, string> = {}) =>
    app.request(path, { method: 'POST', headers: { ...asApp('POST', path), ...extra } }, env);
  const list = async () => {
    const headers = { 'X-Vitrine-Nonce': NONCE };
    const res = await app.request('/api/desktop/actions', { headers }, env);
    const body = await res.text();
    expect(res.headers.get('X-Vitrine-Proof')).toBe(
      proofOf(desktopKey(), NONCE, '/api/desktop/actions', body),
    );
    return (JSON.parse(body) as DesktopActionsResponse).actions;
  };
  const mark = () => menuMark(db);
  const make = (name: string, args: SavedDraft['args'] = []) => {
    const text = ['/bin/echo', ...args.map((arg) => `{${arg.name}}`)].join('\n');
    const draft = { name, kind: 'command', about: '', text, args } as const;
    return addSaved(db, { ...draft, sessions: false, whileAway: false }) as SavedAction;
  };
  expect(await list()).toEqual([]);
  const plain = make('b plain');
  const asks = make('a asks', [{ name: 'x', type: 'text' }]);
  const first = mark();
  expect(first).toMatch(/^[0-9a-f]{16}$/);
  expect(await list()).toEqual([
    { id: asks.id, name: 'a asks', asks: true, failed: null },
    { id: plain.id, name: 'b plain', asks: false, failed: null },
  ]);

  expect((await post(`/api/desktop/actions/${asks.id}/run`)).status).toBe(409);
  expect((await post('/api/desktop/actions/none/run')).status).toBe(404);
  const outside = { 'X-Forwarded-For': '100.64.0.9' };
  expect((await post(`/api/desktop/actions/${plain.id}/run`, outside)).status).toBe(403);
  expect((await post(`/api/desktop/actions/${plain.id}/run`)).status).toBe(202);
  const { work } = (await (await post('/api/desktop/work/claim')).json()) as DesktopWorkResponse;
  expect(work).toMatchObject({ action: 'run', text: '/bin/echo', args: [], session: false });

  // How its last run failed stands under it, in one line, and the app hears that the list changed.
  ranSaved(db, plain.id, { outcome: 'failed', say: `No\nsuch ${'x'.repeat(200)}` });
  expect((await list())[1]?.failed).toBe(`No such ${'x'.repeat(72)}`);
  expect(mark()).not.toBe(first);
  for (const n of [1, 2, 3, 4]) make(`c ${n}`);
  expect(await list()).toHaveLength(MENU_MAX);
  for (const { id } of listSaved(db)) removeSaved(db, id);
  expect(mark()).toBeNull();
});
