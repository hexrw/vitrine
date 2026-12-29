// The owner's routes for their saved actions (src/server/saved-routes.ts), and how a run goes to the
// desktop app and back (src/server/saved-runs.ts, desktop-routes.ts), with a stand-in for the app: a
// run is handed out once and with a proof, what it answered comes back whole to who waits for it,
// and a computer where nothing can run says so in one sentence.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { NOTHING_READ } from '../src/core/machine.ts';
import type { MachineReader } from '../src/core/machine-reads.ts';
import { NAME_TAKEN } from '../src/core/saved-actions.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession } from '../src/core/store.ts';
import { APP_CLOSED, SILENT_MS } from '../src/core/system-requests.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { desktopKey, proofOf } from '../src/server/desktop-key.ts';
import { desktopRoutes } from '../src/server/desktop-routes.ts';
import { NO_APP_RUNS_NONE, SERVER_RUNS_NONE, savedRoutes } from '../src/server/saved-routes.ts';
import { OUTPUT_MAX, RUNS_MAX, SavedRuns, TAKEN_WITHIN_MS } from '../src/server/saved-runs.ts';
import { systemRoutes } from '../src/server/system-routes.ts';
import type { DesktopWorkResponse, SavedAction, SavedWork } from '../src/shared/types.ts';
import { asApp, NONCE } from './desktop-proof.ts';
import { deviceRequest } from './device-request.ts';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'vsvr-')));
process.env.VITRINE_HOME = join(dir, 'data');
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude');
mkdirSync(join(dir, 'data'), { recursive: true });
const db = open();
const chat = new ChatLive();
afterAll(() => {
  chat.close();
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

let app = { open: true, installed: true };
let container = false;
let clock = 0;
const now = () => Date.now() + clock;
const machine = {
  read: async () => ({
    at: Date.now(),
    reads: { ...NOTHING_READ, container, ...(container ? {} : { battery: true, idleSeconds: 0 }) },
  }),
} as unknown as MachineReader;
const desktop = { open: () => app.open, installed: () => app.installed };
const runs = new SavedRuns(now);
const server = new Hono();
systemRoutes(server, db, {
  findSession: async () => ({ sessionId: 'svr-a', cwd: dir, pid: 42 }),
  machine,
  app: desktop,
  own: () => ({ port: 4747, names: [] }),
  runs,
});
savedRoutes(server, db, { machine, app: desktop, runs, platform: 'darwin' });
desktopRoutes(server, db, {
  live: chat,
  lease: { take: () => {}, closed: () => {} },
  machine,
  runs,
  socket: join(dir, 'none.sock'),
});

const call = async (method: string, path: string, payload?: object, headers = {}) => {
  const said = payload && JSON.stringify(payload);
  const res = await server.request(
    path,
    {
      method,
      headers: {
        ...(payload ? { 'content-type': 'application/json' } : {}),
        ...(path.startsWith('/api/desktop/') ? asApp(method, path, said) : {}),
        ...headers,
      },
      body: said,
    },
    { requestIP: () => ({ address: '127.0.0.1', port: 50_001 }), port: 4747 },
  );
  const text = await res.text();
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the answer it asked for.
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any, res, text };
};
const claim = async () => {
  const path = '/api/desktop/work/claim';
  const { body, res, text } = await call('POST', path);
  const proof = proofOf(desktopKey(), NONCE, path, text);
  expect(res.headers.get('X-Vitrine-Proof')).toBe(proof);
  return (body as DesktopWorkResponse).work;
};
const ends = (id: string | undefined, said: object) =>
  call('POST', `/api/desktop/work/${id}/outcome`, said);

const ACTIONS = '/api/system/actions';
const HELLO = {
  name: 'Say hello',
  kind: 'applescript',
  about: '',
  text: 'on run argv\n\treturn item 1 of argv\nend run',
  args: [{ name: 'to', type: 'text' }],
  sessions: true,
};
const added = async (more: object = {}): Promise<SavedAction> =>
  (await call('POST', ACTIONS, { ...HELLO, ...more })).body.action;

beforeEach(() => {
  db.sqlite.exec(
    'DELETE FROM system_requests; DELETE FROM system_rules; DELETE FROM system_actions',
  );
  ensureSession(db, 'svr-a', { cwd: dir });
  db.update(t.sessions).set({ status: 'busy' }).where(eq(t.sessions.id, 'svr-a')).run();
  app = { open: true, installed: true };
  container = false;
  // What a test left has lapsed and is forgotten.
  clock += 60 * 60_000;
});

describe('the owner', () => {
  test('writes, reads, changes and removes one', async () => {
    const { status, body } = await call('POST', ACTIONS, HELLO);
    expect([status, body.action.name]).toEqual([201, 'Say hello']);
    expect((await call('POST', ACTIONS, HELLO)).body.error).toBe(NAME_TAKEN);
    const at = `${ACTIONS}/${body.action.id}`;
    expect((await call('PUT', at, { ...HELLO, text: 'x' })).status).toBe(400);
    expect((await call('PUT', at, { ...HELLO, about: 'Greets.' })).body.action).toMatchObject({
      about: 'Greets.',
      hash: body.action.hash,
    });
    const listed = (await call('GET', ACTIONS)).body;
    expect(listed.actions).toHaveLength(1);
    expect(listed).toMatchObject({ kinds: expect.arrayContaining(['jxa']), note: null });
    expect((await call('DELETE', at)).status).toBe(204);
    for (const [method, payload] of [
      ['DELETE', undefined],
      ['PUT', HELLO],
    ] as const) {
      expect((await call(method, at, payload)).status).toBe(404);
    }
    expect((await call('POST', `${at}/run`, { values: { to: 'x' } })).status).toBe(404);
  });

  test('runs one: it goes to the app once, and its answer comes back whole', async () => {
    const { id } = await added();
    const { status, body } = await call('POST', `${ACTIONS}/${id}/run`, {
      values: { to: '-c "x"' },
    });
    expect([status, body.run.outcome]).toEqual([202, null]);
    expect((await call('GET', '/api/desktop/status')).body.work).toBe(1);
    const work = await claim();
    expect(work).toMatchObject({
      id: body.run.id,
      action: 'run',
      text: HELLO.text,
      args: [{ name: 'to', type: 'text', value: '-c "x"' }],
      session: false,
    });
    expect(await claim()).toBeNull();
    const output = 'a\n'.repeat(400);
    expect((await ends(work?.id, { outcome: 'done', output })).status).toBe(204);
    expect((await ends(work?.id, { outcome: 'failed' })).status).toBe(409);
    expect((await call('GET', `/api/system/runs/${work?.id}?wait=5`)).body.run).toEqual({
      id: work?.id,
      outcome: 'done',
      say: null,
      output,
    });
    const [action] = (await call('GET', ACTIONS)).body.actions;
    expect(action.lastRun).toMatchObject({ outcome: 'done' });
    // The owner's own run is no request of a session.
    expect(db.select().from(t.systemRequests).all()).toEqual([]);
  });

  test('tries a text that is not saved, with made-up values', async () => {
    const { kind, text, args } = HELLO;
    const { status } = await call('POST', `${ACTIONS}/test`, { kind, text, args });
    expect(status).toBe(202);
    const work = await claim();
    expect(work).toMatchObject({ args: [{ value: 'Example "text", with quotes' }] });
    await ends(work?.id, { outcome: 'failed', say: 'Not allowed.' });
    expect((await call('GET', `/api/system/runs/${work?.id}`)).body.run).toMatchObject({
      outcome: 'failed',
      say: 'Not allowed.',
    });
    expect((await call('GET', ACTIONS)).body.actions).toEqual([]);
    expect((await call('POST', `${ACTIONS}/test`, { kind, text: '' })).status).toBe(400);
  });

  test('is told in one sentence where nothing can run', async () => {
    const { id } = await added();
    const run = async () => {
      const { status, body } = await call('POST', `${ACTIONS}/${id}/run`, { values: { to: 'x' } });
      expect((await call('GET', ACTIONS)).body.note).toBe(body.error);
      return [status, body.error];
    };
    app = { open: false, installed: true };
    expect(await run()).toEqual([409, APP_CLOSED]);
    app = { open: false, installed: false };
    expect(await run()).toEqual([409, NO_APP_RUNS_NONE]);
    container = true;
    expect(await run()).toEqual([409, SERVER_RUNS_NONE]);
    expect(runs.waiting()).toBe(0);
    container = false;
    app = { open: true, installed: true };
    const text = 'session\na.b\n/a\na.b.C';
    const other = await added({ name: 'Bus', kind: 'dbus', text, args: [] });
    expect((await call('POST', `${ACTIONS}/${other.id}/run`, {})).body.error).toBe(
      'D-Bus call runs on Linux only.',
    );
  });

  test('at another device has none of it', async () => {
    const { id } = await added();
    for (const [method, path] of [
      ['GET', ACTIONS],
      ['POST', ACTIONS],
      ['PUT', `${ACTIONS}/${id}`],
      ['DELETE', `${ACTIONS}/${id}`],
      ['POST', `${ACTIONS}/${id}/run`],
      ['POST', `${ACTIONS}/test`],
      ['GET', '/api/system/runs/x'],
    ] as const) {
      // The gate stops it before any route (src/server/mac-only.ts).
      expect(() => deviceRequest(path, { method })).toThrow(`refused ${method} ${path}: 403`);
    }
  });
});

describe('a run', () => {
  const work: SavedWork = { kind: 'command', text: 'id', args: [], session: false };

  test('that nobody took, or that went silent, has failed and never starts later', () => {
    const lost = runs.start(work);
    clock += TAKEN_WITHIN_MS + 1000;
    expect(runs.get(lost?.id ?? '')).toMatchObject({ outcome: 'failed' });
    expect(runs.claim()).toBeNull();
    const silent = runs.start(work);
    expect(runs.claim()?.id).toBe(silent?.id);
    clock += SILENT_MS + 1000;
    expect(runs.get(silent?.id ?? '')?.say).toContain('never said');
  });

  test('waits with a few others at most, and its answer is cut', () => {
    for (let i = 0; i < RUNS_MAX; i++) expect(runs.start(work)).not.toBeNull();
    expect(runs.start(work)).toBeNull();
    const id = runs.claim()?.id ?? '';
    const output = 'x'.repeat(OUTPUT_MAX + 5);
    expect(runs.end(id, { outcome: 'done', say: null, output })).toEqual({ actionId: null });
    expect(runs.get(id)?.output).toHaveLength(OUTPUT_MAX);
  });
});

describe('a session', () => {
  const AGENT = '/api/system/agent';

  test('hears names and inputs, never a kind or a text', async () => {
    await added();
    await added({ name: 'Private', sessions: false });
    const { body, text } = await call('GET', `${AGENT}/requests`);
    expect(body.actions).toEqual([{ name: 'Say hello', args: HELLO.args }]);
    expect(text).not.toContain('argv');
    expect(text).not.toContain('Private');
  });

  test('asks for one whose script runs shell commands, and the owner reads that', async () => {
    const text = 'on run argv\n\tdo shell script "id " & quoted form of (item 1 of argv)\nend run';
    await added({ text });
    await added({ name: 'Plain' });
    for (const target of ['Say hello', 'Plain']) {
      const asked = { action: 'run', target, values: { to: 'you' }, why: 'x' };
      await call('POST', `${AGENT}/request`, asked);
    }
    const { waiting } = (await call('GET', '/api/system/requests')).body;
    expect(waiting.map((ask: { shell: boolean }) => ask.shell)).toEqual([true, false]);
  });

  test('asks for one by its name, and gets its whole answer once the owner let it', async () => {
    await added();
    const asked = { action: 'run', target: 'Say hello', values: { to: 'you' }, why: 'x' };
    const { request } = (await call('POST', `${AGENT}/request`, asked)).body;
    expect(request.state).toBe('waiting');
    expect(await claim()).toBeNull();
    await call('POST', `/api/system/requests/${request.id}/answer`, { allow: true });
    expect(await claim()).toMatchObject({ id: request.id, session: true });
    const output = 'hello'.repeat(100);
    await ends(request.id, { outcome: 'done', output });
    const { body, text } = await call('GET', `${AGENT}/requests/${request.id}`);
    expect(body.output).toBe(output);
    expect(body.request.say).toHaveLength(200);
    expect(text).not.toContain('argv');
  });
});
