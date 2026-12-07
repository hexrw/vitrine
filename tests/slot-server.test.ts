// The heavy slot on the server: its routes on the terminal bridge (who holds it, under the name
// Vitrine knows; Release, Keep and Unkeep from the page), the configuration routes, and the
// change signal the pages hear when the hook or `vitrine slot` wrote the file.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { Slot } from '../src/core/slot.ts';
import { defaultConfig } from '../src/core/slot-config.ts';
import { ensureSession } from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { ServerSlot } from '../src/server/slot-routes.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type { SlotConfigResponse, SlotResponse } from '../src/shared/types.ts';

const home = mkdtempSync(join(tmpdir(), 'vitrine-slot-server-'));
process.env.VITRINE_HOME = home;
process.env.CLAUDE_CONFIG_DIR = join(home, 'claude');
const dir = join(home, 'slot');
const db = open();
const on = () => ({ ...defaultConfig(), enabled: true });
/** Another process's view of the same file: the hook, or `vitrine slot`. */
const elsewhere = () => new Slot({ dir, config: on });
const serverSlot = new ServerSlot(() => new Slot({ dir, config: on }));
const TOKEN = 'slot-test-token';
let server: Bun.Server<BridgeSocket>;
let base = '';
const app = createApp({ db, hub: new ChangeHub(), webRoot: join(home, 'no-ui') });

beforeAll(() => {
  const bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    token: () => TOKEN,
    url: () => 'http://vitrine.test',
    slot: serverSlot,
  });
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    websocket: bridge.websocket,
    fetch: (req, srv) => bridge.fetch(req, srv),
  });
  base = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server?.stop(true);
  serverSlot.close();
  db.sqlite.close();
  rmSync(home, { recursive: true, force: true });
});

async function call(path: string, body?: unknown, token = TOKEN) {
  const res = await fetch(`${base}/api/hosted-sessions/slot${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'X-Vitrine-Token': token, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as SlotResponse & { error?: string } };
}

describe('the slot routes', () => {
  test('nothing taken yet: free, and no state file made by reading', async () => {
    const { status, body } = await call('');
    expect(status).toBe(200);
    expect(body.holder).toBeNull();
    expect(existsSync(join(dir, 'slot.db'))).toBe(false);
    expect((await call('', undefined, 'wrong')).status).toBe(403);
  });

  test('holder and queue under the names Vitrine knows, Keep, Unkeep, Release', async () => {
    ensureSession(db, 'claude-a', { cwd: '/work/api', name: 'Fix the login' });
    createHosted(db, {
      cwd: '/work/web',
      title: 'Web checkout',
      claudeSessionId: 'claude-b',
      state: 'running',
      origin: 'new',
    });
    const other = elsewhere();
    other.request(
      { session: 'claude-a', label: 'api', cwd: '/work/api', pid: process.pid },
      { kind: 'build', phrase: 'a build' },
      'npm run build',
    );
    other.enqueue({ session: 'claude-b', label: 'web', cwd: '/work/web', pid: null }, process.pid);
    expect(serverSlot.changed()).toBe(false);
    const { body } = await call('');
    expect(body.holder).toMatchObject({
      session: 'claude-a',
      name: 'Fix the login',
      hosted: null,
      phrase: 'a build',
      keptUntil: null,
    });
    expect(body.queue).toEqual([
      expect.objectContaining({
        session: 'claude-b',
        name: 'Web checkout',
        hosted: expect.any(String),
      }),
    ]);

    expect((await call('/keep', { minutes: 'soon' })).status).toBe(400);
    const kept = await call('/keep', { minutes: 30 });
    expect(kept.body.holder?.keptUntil).toBeGreaterThan(Date.now() + 29 * 60_000);
    expect((await call('/keep', { minutes: null })).body.holder?.keptForever).toBe(true);
    expect((await call('/unkeep', {})).body.holder?.keptUntil).toBeNull();

    const released = await call('/release', {});
    expect(released.body.holder).toBeNull();
    expect(released.body.history[0]).toMatchObject({
      what: 'released',
      detail: 'by the owner',
      name: 'Fix the login',
    });
    // Nothing to keep now.
    other.dequeue(other.state().queue[0]?.id ?? 0);
    expect((await call('/keep', { minutes: 30 })).status).toBe(409);
    other.close();
  });

  test('a write by another process changes the signal the pages hear', () => {
    serverSlot.changed();
    expect(serverSlot.changed()).toBe(false);
    const other = elsewhere();
    other.request(
      { session: 'claude-c', label: 'c', cwd: null, pid: process.pid },
      { kind: 'install', phrase: 'an install' },
      'npm ci',
    );
    expect(serverSlot.changed()).toBe(true);
    expect(serverSlot.changed()).toBe(false);
    other.close();
  });
});

describe('the configuration routes', () => {
  const config = async (init?: RequestInit) => {
    const res = await app.request('/api/slot/config', init);
    return {
      status: res.status,
      body: (await res.json()) as SlotConfigResponse & { error?: string },
    };
  };
  const patch = (body: unknown) =>
    config({
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  test('off by default, the defaults shown, the hook not installed', async () => {
    const { body } = await config();
    expect(body.enabled).toBe(false);
    expect(body.kinds.map((k) => k.id)).toEqual(['server', 'e2e', 'tests', 'build', 'install']);
    expect(body.kinds.every((k) => !k.edited && k.patterns.length > 0)).toBe(true);
    expect(body.hooks).toEqual({
      settings: join(home, 'claude', 'settings.json'),
      installed: false,
      foreign: null,
    });
  });

  test('turned on, a kind’s patterns edited, then back to the defaults; bad input refused', async () => {
    const edited = await patch({ enabled: true, kinds: { build: { patterns: ['^make( |$)'] } } });
    expect(edited.status).toBe(200);
    expect(edited.body.enabled).toBe(true);
    expect(edited.body.kinds.find((k) => k.id === 'build')).toMatchObject({
      patterns: ['^make( |$)'],
      edited: true,
    });
    const reset = await patch({ kinds: { build: { patterns: null, on: false } } });
    expect(reset.body.kinds.find((k) => k.id === 'build')).toMatchObject({
      edited: false,
      on: false,
    });
    expect((await patch({ kinds: { build: { patterns: ['(oops'] } } })).status).toBe(400);
    expect((await patch({ kinds: { lint: { on: true } } })).body.error).toContain('unknown kind');
    expect((await patch('nope')).status).toBe(400);
  });
});
