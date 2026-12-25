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
import { type CountSetting, defaultConfig } from '../src/core/slot-config.ts';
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
/** The count the slot's configuration gives; the tests of several slots set it. */
let count: CountSetting = 'auto';
const on = () => ({ ...defaultConfig(), enabled: true, count });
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
    vaultFindSession: async () => null,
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

  test('the state file made while a page listens: its first hold is a change too', () => {
    const fresh = join(home, 'slot-fresh');
    const first = new ServerSlot(
      () => new Slot({ dir: fresh, config: on }),
      () => existsSync(join(fresh, 'slot.db')),
    );
    // No file yet: nothing to tell, and nothing made by asking.
    expect(first.changed()).toBe(false);
    expect(existsSync(join(fresh, 'slot.db'))).toBe(false);
    const other = new Slot({ dir: fresh, config: on });
    other.request(
      { session: 'claude-e', label: 'e', cwd: null, pid: process.pid },
      { kind: 'build', phrase: 'a build' },
      'npm run build',
    );
    expect(first.changed()).toBe(true);
    expect(first.changed()).toBe(false);
    other.close();
    first.close();
  });

  test('a change before the first look is a change: the server takes its first look as it starts', async () => {
    const primed = join(home, 'slot-primed');
    const other = new Slot({ dir: primed, config: on });
    other.request(
      { session: 'claude-f', label: 'f', cwd: null, pid: process.pid },
      { kind: 'build', phrase: 'a build' },
      'npm run build',
    );
    const server = new ServerSlot(
      () => new Slot({ dir: primed, config: on }),
      () => existsSync(join(primed, 'slot.db')),
    );
    const told: number[] = [];
    server.start(() => told.push(1), 60_000);
    // Taken after the server started, before anything asked: the first poll tells it.
    await other.release(null, 'done');
    expect(server.changed()).toBe(true);
    expect(told).toEqual([]);
    other.close();
    server.close();
  });

  test('the pages hear a change of the slot as the slot alone', async () => {
    const hub = new ChangeHub(5);
    const heard: [string[] | null, string[] | null][] = [];
    const stop = hub.subscribe((_, sessions, only) => heard.push([sessions, only ?? null]));
    hub.notify(undefined, ['slot']);
    await Bun.sleep(20);
    // With anything else in the same burst, it is anything again (as an older page reads it).
    hub.notify(undefined, ['slot']);
    hub.notify(['a']);
    await Bun.sleep(20);
    hub.notify(['a']);
    await Bun.sleep(20);
    stop();
    expect(heard).toEqual([
      [null, ['slot']],
      [null, null],
      [['a'], null],
    ]);
  });

  test('the answer carries its version: asked again unchanged, 304 and no body', async () => {
    const res = await fetch(`${base}/api/hosted-sessions/slot`, {
      headers: { 'X-Vitrine-Token': TOKEN },
    });
    const etag = res.headers.get('ETag');
    expect(etag).toBeTruthy();
    const again = await fetch(`${base}/api/hosted-sessions/slot`, {
      headers: { 'X-Vitrine-Token': TOKEN, 'If-None-Match': etag ?? '' },
    });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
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
    expect(body.kinds.map((k) => k.id)).toEqual([
      'server',
      'e2e',
      'tests',
      'build',
      'install',
      'deploy',
    ]);
    expect(body.kinds.every((k) => !k.edited && k.patterns.length > 0)).toBe(true);
    expect(body.hooks).toEqual({
      settings: join(home, 'claude', 'settings.json'),
      installed: false,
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

describe('several slots on the routes', () => {
  test('every hold with its slot, the count; Release, Keep and Unkeep name one hold', async () => {
    count = 3;
    const other = elsewhere();
    // Whatever earlier tests left: freed first.
    await other.release({ all: true }, 'forced');
    const pid = process.pid;
    other.request(
      { session: 'claude-a', label: 'api', cwd: '/work/api', pid },
      { kind: 'build', phrase: 'a build' },
      'npm run build',
    );
    other.request(
      { session: 'claude-d', label: 'docs', cwd: '/work/docs', pid },
      { kind: 'server', phrase: 'a dev server' },
      'npm run dev',
    );
    const { body } = await call('');
    expect(body.count).toMatchObject({ value: 3, setting: 3, max: 8 });
    expect(body.holders?.map((h) => [h.slot, h.session, h.name])).toEqual([
      [1, 'claude-a', 'Fix the login'],
      [2, 'claude-d', 'docs'],
    ]);
    expect(body.holder?.session).toBe('claude-a');

    const kept = await call('/keep', { minutes: 30, session: 'claude-d' });
    expect(kept.body.holders?.map((h) => h.keptUntil !== null)).toEqual([false, true]);
    expect((await call('/keep', { minutes: 30, session: 'claude-x' })).status).toBe(409);
    const unkept = await call('/unkeep', { session: 'claude-d' });
    expect(unkept.body.holders?.[1]?.keptUntil).toBeNull();

    const released = await call('/release', { session: 'claude-d' });
    expect(released.body.holders?.map((h) => h.session)).toEqual(['claude-a']);
    // A stale page naming a session that holds nothing releases nothing.
    expect((await call('/release', { session: 'claude-d' })).body.holders).toHaveLength(1);
    // An older page sends no session: the first hold, the one it shows.
    expect((await call('/release', {})).body.holders).toEqual([]);
    other.close();
    count = 'auto';
  });
});

describe('the count in the configuration', () => {
  const patch = async (body: unknown) => {
    const res = await app.request('/api/slot/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return {
      status: res.status,
      body: (await res.json()) as SlotConfigResponse & { error?: string },
    };
  };

  test('auto by default, a number set and back, a bad one refused', async () => {
    const shown = (await (await app.request('/api/slot/config')).json()) as SlotConfigResponse;
    expect(shown.count).toMatchObject({ setting: 'auto', max: 8 });
    const two = await patch({ count: 2 });
    expect(two.status).toBe(200);
    expect(two.body.count).toMatchObject({ value: 2, setting: 2 });
    const bad = await patch({ count: 9 });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('count: auto, or a whole number from 1 to 8');
    expect((await patch({ count: 'auto' })).body.count?.setting).toBe('auto');
  });
});
