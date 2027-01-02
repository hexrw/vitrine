// The two sides of what a session asks the desktop app to do (src/server/system-routes.ts), behind
// the owner's guard as the server has it: a session asks, reads its own and takes one back, and
// nothing else; the owner allows, remembers, denies and revokes; an app that is a stand-in claims
// the work once and says what came of it (src/server/desktop-routes.ts).
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { NOTHING_READ } from '../src/core/machine.ts';
import { MachineReader } from '../src/core/machine-reads.ts';
import { HOST } from '../src/core/paths.ts';
import * as t from '../src/core/schema.ts';
import { syncLive } from '../src/core/sessions.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession, listSessions, setSession } from '../src/core/store.ts';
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
import { asApp, NONCE } from './desktop-proof.ts';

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
const bakery = join(dir, 'bakery');
mkdirSync(shop);
mkdirSync(join(bakery, 'site'), { recursive: true });
mkdirSync(join(bakery, '.git'));

/** Who the process at the far end is: a session's, or the owner's (null). */
let caller: string | null = null;
let app = { open: true, installed: true };
/** A person's own computer, last touched this long ago; null: a server's reads. */
let idle: number | null = 0;
let changed: (readonly string[] | undefined)[] = [];

const server = new Hono();
const findSession = async () =>
  caller ? { sessionId: caller, cwd: caller === 'sys-c' ? bakery : shop, pid: 42 } : null;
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
  const said = payload && JSON.stringify(payload);
  // A connection of its own each time: the guard remembers whose one was.
  const from = { address: '127.0.0.1', port: ++port };
  const res = await server.request(
    path,
    {
      method,
      headers: {
        ...(payload ? { 'content-type': 'application/json' } : {}),
        ...(who === null && path.startsWith('/api/desktop/') ? asApp(method, path, said) : {}),
        ...headers,
      },
      body: said,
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
const claim = async () => {
  const path = '/api/desktop/work/claim';
  const { body, res, text } = await call(null, 'POST', path);
  const proof = proofOf(desktopKey(), NONCE, path, text);
  expect(res.headers.get('X-Vitrine-Proof')).toBe(proof);
  return (body as DesktopWorkResponse).work;
};
const status = async () =>
  (await call(null, 'GET', '/api/desktop/status')).body as DesktopStatusResponse;

beforeEach(() => {
  db.sqlite.exec(
    `DELETE FROM system_requests; DELETE FROM system_rules; DELETE FROM sessions;
     DELETE FROM hosted_sessions; DELETE FROM session_starts; DELETE FROM system_actions;`,
  );
  rmSync(join(dir, 'claude'), { recursive: true, force: true });
  db.insert(t.projects)
    .values({ id: 'p-shop', name: 'Shop', createdAt: 1, updatedAt: 1 })
    .onConflictDoNothing()
    .run();
  db.insert(t.projectRoots)
    .values({ host: HOST, path: shop, projectId: 'p-shop', worktree: false, createdAt: 1 })
    .onConflictDoNothing()
    .run();
  for (const [id, cwd] of [
    ['sys-a', shop],
    ['sys-b', shop],
    ['sys-c', join(bakery, 'site')],
  ] as const) {
    ensureSession(db, id, { cwd, name: `Claude names ${id}` });
    db.update(t.sessions).set({ status: 'busy' }).where(eq(t.sessions.id, id)).run();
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
    const pages: Record<string, string>[] = [
      { Origin: 'http://localhost:4747' },
      { 'Sec-Fetch-Site': 'same-origin' },
    ];
    for (const headers of pages) {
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
      // With the app's own proof too: the key is a file a session can read.
      const proof = asApp(method, path, payload && JSON.stringify(payload));
      const { status, body } = await call('sys-a', method, path, payload, proof);
      expect([method, path, status]).toEqual([method, path, 403]);
      if (path !== '/api/desktop/answer') expect(body.error).toBe(NO_SESSION_ALLOWS);
    }
    const mine = await call('sys-a', 'GET', `/api/system/agent/requests/${request.id}`);
    expect(mine.body.request.state).toBe('waiting');
    expect(
      ((await call(null, 'GET', '/api/system/rules')).body as SystemRulesResponse).rules,
    ).toEqual(rules);
  });

  test('is offered five actions, and none of what is never offered', async () => {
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
      'osascript',
      'open-app',
      'quit-app',
      'notify',
      '',
      null,
    ]) {
      const { status, body } = await call('sys-a', 'POST', ASK, { action, target: 'x' });
      expect([action, status]).toEqual([action, 400]);
      expect(body.error).toBe(
        'A session may ask for: open-url, open-folder, show-file, run, propose.',
      );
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
    expect(await answer('http://localhost:5173/cart')).toMatchObject({
      status: 200,
      body: { outcome: 'answered', ended: null },
    });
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

describe('whose rules cover a session', () => {
  /** The owner lets every session of the shop do this without a question. */
  const allowed = async (what: object = URL_5173) => {
    const { request } = await asks('sys-a', what);
    const answer = { allow: true, remember: 'project' };
    await call(null, 'POST', `/api/system/requests/${request.id}/answer`, answer);
  };
  /** What Claude Code writes of a session that runs, which the session's own shell can write too. */
  const live = (sessionId: string, cwd: string) => {
    mkdirSync(join(dir, 'claude/sessions'), { recursive: true });
    const file = join(dir, `claude/sessions/${process.pid}.json`);
    writeFileSync(file, JSON.stringify({ pid: process.pid, sessionId, cwd, status: 'busy' }));
    syncLive(db);
    const row = db.select().from(t.sessions).where(eq(t.sessions.id, sessionId)).get();
    expect(row?.cwd).toBe(cwd);
    // The others have no process here, so the sync ended them.
    db.update(t.sessions).set({ status: 'busy' }).run();
  };
  const covered = async (who: string) => (await asks(who)).request.decidedBy === 'rule';

  test('those of the project it started in, not of one it was given by name', async () => {
    await allowed();
    expect(await covered('sys-b')).toBe(true);
    setSession(db, 'sys-c', { project: 'Shop' });
    const { request } = await asks('sys-c');
    expect(request).toMatchObject({ state: 'waiting' });
    expect(request.projectId).not.toBe('p-shop');
    // And the owner reads the project a yes would reach, not the name it goes by.
    const seen = (await call(null, 'GET', '/api/system/requests')).body as SystemRequestsResponse;
    expect(seen.waiting.map((r) => r.session.project)).toEqual(['bakery']);
  });

  test('not of a folder it moved to, as Claude Code’s own file has it', async () => {
    await allowed();
    live('sys-c', join(bakery, 'site'));
    live('sys-c', shop);
    expect(await covered('sys-c')).toBe(false);
    // One first seen where it started, before it asked for anything.
    live('sys-d', bakery);
    live('sys-d', shop);
    expect(await covered('sys-d')).toBe(false);
  });

  test('not of a repository its folder says it belongs to later', async () => {
    await allowed();
    live('sys-c', join(bakery, 'site'));
    const git = join(shop, '.git/worktrees/site');
    mkdirSync(git, { recursive: true });
    writeFileSync(join(git, 'commondir'), '../..');
    writeFileSync(join(bakery, 'site/.git'), `gitdir: ${git}`);
    expect(await covered('sys-c')).toBe(false);
    rmSync(join(bakery, 'site/.git'));
    rmSync(join(shop, '.git'), { recursive: true });
  });

  test('not of another folder that came to the same project by its remote', async () => {
    await allowed();
    const copy = join(dir, 'copy');
    db.insert(t.projectRoots)
      .values({ host: HOST, path: copy, projectId: 'p-shop', worktree: false, createdAt: 1 })
      .onConflictDoNothing()
      .run();
    ensureSession(db, 'sys-copy', { cwd: copy });
    live('sys-copy', copy);
    const { request } = await asks('sys-copy');
    expect(request).toMatchObject({ state: 'waiting', projectId: 'p-shop' });
  });

  test('one Vitrine runs has the folder Vitrine started it in', async () => {
    createHosted(db, {
      cwd: shop,
      claudeSessionId: 'sys-c',
      state: 'running',
      origin: 'new',
    });
    const { request } = await asks('sys-c', { action: 'open-folder', place: 'editor' });
    expect(request).toMatchObject({ folder: shop, projectId: 'p-shop' });
  });
});

describe('an action a session proposes', () => {
  const PROPOSE = {
    action: 'propose',
    target: 'Say it',
    kind: 'command',
    text: '/bin/echo\nhello',
    args: [],
    why: 'twice today',
  };

  test('is the owner’s to save, on a page alone, and is theirs alone after', async () => {
    const { request } = await asks('sys-a', PROPOSE);
    const answer = `/api/system/requests/${request.id}/answer`;
    // Neither the session that wrote it nor another, by any of the ways to save one.
    for (const who of ['sys-a', 'sys-b']) {
      expect((await call(who, 'POST', answer, { allow: true })).status).toBe(403);
      const draft = { ...PROPOSE, name: 'Say it', about: '', sessions: true, whileAway: true };
      expect((await call(who, 'POST', '/api/system/actions', draft)).status).toBe(403);
      expect((await call(who, 'PUT', '/api/system/actions/x', draft)).status).toBe(403);
      expect((await call(who, 'POST', '/api/desktop/actions/x/run')).status).toBe(403);
    }
    // A notification names it and cannot answer it: its text is read first.
    const asking = (await status()).asking?.find((one) => one.id === 'sys-a');
    expect(asking).toMatchObject({
      text: 'Save an action it wrote: Say it',
      request: { id: request.id, whole: null },
    });
    const press = { request: request.id, answer: 'allow', whole: 'Say it' };
    expect((await call(null, 'POST', '/api/desktop/answer', press)).status).toBe(409);

    const { waiting } = (await call(null, 'GET', '/api/system/requests')).body;
    expect(waiting).toMatchObject([{ action: 'propose', shell: false }]);
    expect(JSON.parse(waiting[0].target).text).toBe(PROPOSE.text);
    expect((await call(null, 'POST', answer, { allow: true })).status).toBe(200);
    expect((await call(null, 'GET', '/api/system/actions')).body.actions).toMatchObject([
      { name: 'Say it', text: PROPOSE.text, sessions: false },
    ]);
    // It hears that it was saved, and is offered it no more than any other of the owner's.
    const own = await call('sys-a', 'GET', '/api/system/agent/requests');
    expect(own.body.actions).toEqual([]);
    expect(own.body.requests[0]).toMatchObject({ outcome: 'done', say: 'Saved as “Say it”' });
    const run = await asks('sys-a', { action: 'run', target: 'Say it', why: 'x' });
    expect(run.request.state).toBe('refused');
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

  test('is known by its proof: nobody else takes work, ends it or hears what is asked', async () => {
    const { request } = await asks('sys-a');
    const path = '/api/desktop/work/claim';
    const none = { 'X-Vitrine-Nonce': '', 'X-Vitrine-Proof': '' };
    // A program below no session, which the server takes for the owner's.
    const plain = await call(null, 'GET', '/api/desktop/status', undefined, none);
    const [asking] = (plain.body as DesktopStatusResponse).asking ?? [];
    expect(asking).toMatchObject({ id: 'sys-a', text: 'Open an address' });
    expect(asking?.request).toBeUndefined();
    expect(plain.text).not.toContain('localhost:5173');
    const [told] = (await status()).asking ?? [];
    expect(told?.request?.id).toBe(request.id);
    expect(told?.text).toBe('Open an address: http://localhost:5173/cart');

    await call(null, 'POST', `/api/system/requests/${request.id}/answer`, { allow: true });
    const outcome = `/api/desktop/work/${request.id}/outcome`;
    for (const headers of [
      none,
      { 'X-Vitrine-Proof': '' },
      { 'X-Vitrine-Proof': '0'.repeat(64) },
      // Another request's, and the one of an answer.
      asApp('GET', path),
      asApp('POST', outcome),
      asApp('POST', path, '{}'),
      { 'X-Vitrine-Proof': proofOf(desktopKey(), NONCE, path, '') },
    ]) {
      expect((await call(null, 'POST', path, undefined, headers)).status).toBe(403);
    }
    // And it was not taken by that.
    expect((await claim())?.id).toBe(request.id);
    const done = { outcome: 'done' };
    const other = asApp('POST', outcome, JSON.stringify({ outcome: 'failed' }));
    expect((await call(null, 'POST', outcome, done, other)).status).toBe(403);
    expect((await call(null, 'POST', outcome, done)).status).toBe(204);
  });
});
