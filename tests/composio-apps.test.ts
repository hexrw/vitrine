// Composio's apps (docs/composio.md, "Apps"): the routes against tests/composio-stub.ts, never the
// real service. Connect through to connected, a sign-in never finished, Reconnect, Remove with the
// service failing in the middle, the three toolkits Vitrine keeps as its own, scope and mode, and
// the list merging the service's accounts with Vitrine's rows.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import {
  APP_WORDS,
  connectedApps,
  forgetManageSessions,
  LINK_WAIT_MS,
  linkAllowed,
  manageSessionBody,
  refusedToolkit,
  stateOf,
} from '../src/core/composio/apps.ts';
import { COMPOSIO_API_VARIABLE } from '../src/core/composio/client.ts';
import { composioDoctorLine } from '../src/core/composio/login.ts';
import {
  composioLogin,
  removeComposioLogin,
  type StoredComposioLogin,
  saveComposioLogin,
} from '../src/core/connections.ts';
import { open } from '../src/core/db.ts';
import { setSettings } from '../src/core/settings.ts';
import { composioAppRoutes } from '../src/server/composio-routes.ts';
import { connectionRoutes } from '../src/server/connection-routes.ts';
import type { ComposioApp } from '../src/shared/types.ts';
import { type FakeComposio, startFakeComposio } from './composio-stub.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-composio-apps-'));
process.env.VITRINE_HOME = HOME;
// Never the machine's gh or glab login.
process.env.VITRINE_TOKEN_HELPERS = 'off';

/** The marker key: it may be found in connections.json and nowhere else. */
const KEY = 'ak_MARKERcomposioKey0123456789xyz';
const USER = 'vitrine_00000000abcd';
const LOGIN: StoredComposioLogin = {
  region: 'us',
  key: KEY,
  userId: USER,
  account: 'project Agents in Example Org',
  problem: null,
  checkedAt: 1,
  connectedAt: 1,
};

let composio: FakeComposio;
let clock = Date.now();
const db = open();
const logged: string[] = [];
const answers: string[] = [];
const app = new Hono();
const body = async (req: Request) => (await req.json()) as Record<string, unknown>;
composioAppRoutes(app, { log: (line) => logged.push(line), now: () => clock }, body, db);

const call = async (method: string, path: string, data?: unknown) => {
  const res = await app.request(`/api/connections/composio${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  const text = await res.text();
  answers.push(text);
  return { status: res.status, json: JSON.parse(text) as Record<string, unknown> };
};

const appOf = (r: { json: Record<string, unknown> }) => r.json.app as ComposioApp;
const appsOf = (r: { json: Record<string, unknown> }) => r.json.apps as ComposioApp[];
const asked = (method: string, ending: string) =>
  composio.requests.filter((r) => r.method === method && r.path.endsWith(ending));

/** Connect gmail and finish its sign-in at the fake: the connected app. */
async function connected(toolkit = 'gmail'): Promise<ComposioApp> {
  const started = await call('POST', '/apps', { toolkit, name: 'Gmail' });
  expect(started.status).toBe(201);
  composio.connect(toolkit);
  const polled = await call('GET', `/apps/${appOf(started).id}`);
  expect(appOf(polled).state).toBe('active');
  return appOf(polled);
}

beforeAll(() => {
  composio = startFakeComposio({ key: KEY });
  process.env[COMPOSIO_API_VARIABLE] = composio.url;
  setSettings(db, { composio: true });
  saveComposioLogin(LOGIN);
  db.sqlite.exec(
    `INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p1', 'shop', 1, 1);
     INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p2', 'notes', 1, 1);`,
  );
});

beforeEach(() => {
  composio.down = false;
  composio.limit = null;
  composio.fail = {};
  composio.requests.length = 0;
  composio.accounts.length = 0;
  composio.sessions.length = 0;
  forgetManageSessions();
  clock = Date.now();
  db.sqlite.exec('DELETE FROM composio_apps');
});

afterAll(() => {
  // Nothing Vitrine answered carried the key or an account's token.
  for (const text of answers) {
    expect(text).not.toContain(KEY);
    expect(text).not.toContain('fake-token-');
  }
  for (const line of logged) expect(line).not.toContain(KEY);
  composio.stop();
  delete process.env[COMPOSIO_API_VARIABLE];
  rmSync(HOME, { recursive: true, force: true });
});

describe('the rules', () => {
  test('jira, github and gitlab are refused in a sentence pointing to Connections', () => {
    for (const slug of ['jira', 'github', 'gitlab', 'GitHub']) {
      expect(refusedToolkit(slug)).toMatch(/Vitrine's own connections.*Settings, Connections/);
    }
    expect(refusedToolkit('gmail')).toBeNull();
    expect(refusedToolkit('constructor')).toBeNull();
  });

  test('a sign-in page only on composio.dev over https, or this machine when the API is', () => {
    const real = 'https://backend.composio.dev';
    expect(linkAllowed('https://connect.composio.dev/link/lk_1', real)).toBe(true);
    expect(linkAllowed('https://composio.dev/x', real)).toBe(true);
    expect(linkAllowed('http://connect.composio.dev/link/lk_1', real)).toBe(false);
    expect(linkAllowed('https://composio.dev.example.com/x', real)).toBe(false);
    expect(linkAllowed('http://127.0.0.1:5000/link/lk_1', real)).toBe(false);
    expect(linkAllowed('http://127.0.0.1:5000/link/lk_1', 'http://127.0.0.1:5000')).toBe(true);
    expect(linkAllowed('javascript:alert(1)', 'http://127.0.0.1:5000')).toBe(false);
  });

  test("Composio's statuses as states; one it does not know is inactive", () => {
    expect(stateOf('ACTIVE')).toBe('active');
    expect(stateOf('initiated')).toBe('pending');
    expect(stateOf('FAILED')).toBe('failed');
    expect(stateOf('EXPIRED')).toBe('expired');
    expect(stateOf('constructor')).toBe('inactive');
  });
});

describe('before anything is sent', () => {
  test('off answers 409, no key answers 422, and neither reaches Composio', async () => {
    const before = composio.requests.length;
    setSettings(db, { composio: false });
    expect((await call('GET', '/apps')).status).toBe(409);
    expect((await call('POST', '/apps', { toolkit: 'gmail' })).status).toBe(409);
    setSettings(db, { composio: true });
    removeComposioLogin();
    const none = await call('GET', '/apps');
    expect(none.status).toBe(422);
    expect(String(none.json.error)).toContain('No Composio key');
    saveComposioLogin(LOGIN);
    expect(composio.requests.length).toBe(before);
  });

  test('the three toolkits Vitrine keeps as its own are refused without a request', async () => {
    const before = composio.requests.length;
    for (const toolkit of ['jira', 'github', 'gitlab', 'GitLab']) {
      const r = await call('POST', '/apps', { toolkit });
      expect(r.status).toBe(422);
      expect(String(r.json.error)).toContain('Settings, Connections');
    }
    expect((await call('POST', '/apps', { toolkit: '../x' })).status).toBe(422);
    expect(composio.requests.length).toBe(before);
    expect(db.sqlite.query('SELECT count(*) AS n FROM composio_apps').get()).toEqual({ n: 0 });
  });

  test('the routes are mounted with the Connections routes', async () => {
    const withConnections = new Hono();
    connectionRoutes(withConnections, { log: () => undefined }, body, db);
    const res = await withConnections.request('/api/connections/composio/apps');
    expect(res.status).toBe(200);
  });
});

describe('the catalogue', () => {
  test('searched by words; the refused toolkits say why and come last', async () => {
    const mail = await call('GET', '/toolkits?q=mail');
    expect(mail.status).toBe(200);
    const slugs = (mail.json.toolkits as { slug: string }[]).map((t) => t.slug);
    expect(slugs).toEqual(['gmail', 'outlook']);
    expect(asked('GET', '/api/v3.1/toolkits').at(-1)?.query).toContain('search=mail');
    const all = (await call('GET', '/toolkits')).json.toolkits as {
      slug: string;
      refused: string | null;
    }[];
    const refused = all.filter((t) => t.refused).map((t) => t.slug);
    expect(refused.sort()).toEqual(['github', 'gitlab', 'jira']);
    expect(all.slice(-3).every((t) => t.refused)).toBe(true);
  });
});

describe('connecting', () => {
  test('a link through a management session, pending until the sign-in finishes, then connected', async () => {
    const started = await call('POST', '/apps', { toolkit: 'gmail', name: 'Gmail', alias: 'work' });
    expect(started.status).toBe(201);
    expect(String(started.json.link)).toStartWith(`${composio.url}/link/`);
    const pending = appOf(started);
    expect(pending).toMatchObject({
      toolkit: 'gmail',
      name: 'Gmail',
      alias: 'work',
      state: 'pending',
      scope: 'all',
      mode: 'read',
      own: true,
      linkExpiresAt: clock + LINK_WAIT_MS,
    });
    expect(composio.sessions).toHaveLength(1);
    expect(composio.sessions[0]?.config).toEqual(manageSessionBody(USER));
    expect(asked('POST', '/link').at(-1)?.body).toEqual({ toolkit: 'gmail', alias: 'work' });

    clock += 5_000;
    expect(appOf(await call('GET', `/apps/${pending.id}`)).state).toBe('pending');
    composio.connect('gmail', { email: 'agents@example.com' });
    clock += 5_000;
    const done = appOf(await call('GET', `/apps/${pending.id}`));
    expect(done).toMatchObject({
      state: 'active',
      label: 'agents@example.com',
      connectedAt: clock,
      linkExpiresAt: null,
      problem: null,
    });
    const listed = appsOf(await call('GET', '/apps'));
    expect(listed.map((a) => [a.id, a.state])).toEqual([[pending.id, 'active']]);

    // A second app reuses the management session.
    await call('POST', '/apps', { toolkit: 'outlook' });
    expect(composio.sessions).toHaveLength(1);
    expect(connectedApps(db, USER)).toBe(1);
    expect(composioDoctorLine(true, composioLogin(), connectedApps(db, USER))).toContain(
      '; 1 app connected',
    );
  });

  test('a link never finished stays pending, then expires two minutes on', async () => {
    const started = appOf(await call('POST', '/apps', { toolkit: 'gmail' }));
    clock += LINK_WAIT_MS - 1_000;
    expect(appOf(await call('GET', `/apps/${started.id}`)).state).toBe('pending');
    clock += 2_000;
    const late = appOf(await call('GET', `/apps/${started.id}`));
    expect(late).toMatchObject({ state: 'expired', problem: APP_WORDS.late, linkExpiresAt: null });
    expect(appsOf(await call('GET', '/apps'))[0]?.state).toBe('expired');
  });

  test('a sign-in Composio says failed is failed', async () => {
    const started = appOf(await call('POST', '/apps', { toolkit: 'gmail' }));
    composio.connect('gmail', { status: 'FAILED' });
    expect(appOf(await call('GET', `/apps/${started.id}`))).toMatchObject({
      state: 'failed',
      problem: APP_WORDS.failed,
    });
  });

  test('Composio having forgotten the management session, a new one is made', async () => {
    await call('POST', '/apps', { toolkit: 'gmail' });
    composio.sessions.length = 0;
    const again = await call('POST', '/apps', { toolkit: 'gmail' });
    expect(again.status).toBe(201);
    expect(composio.sessions).toHaveLength(1);
  });

  test('Composio down: 502 with its words, and no row kept', async () => {
    composio.down = true;
    const r = await call('POST', '/apps', { toolkit: 'gmail' });
    expect(r.status).toBe(502);
    expect(String(r.json.error)).toContain('Composio had a problem');
    expect(db.sqlite.query('SELECT count(*) AS n FROM composio_apps').get()).toEqual({ n: 0 });
  });
});

describe('reconnecting', () => {
  test('an expired account gets a new sign-in and keeps its id, scope and mode', async () => {
    const firstApp = await connected();
    await call('PUT', `/apps/${firstApp.id}/scope`, { scope: 'projects', projectIds: ['p1'] });
    await call('PUT', `/apps/${firstApp.id}/mode`, { mode: 'all' });
    const account = composio.accounts.find((a) => a.id === firstApp.accountId);
    if (!account) throw new Error('no account at the fake');
    account.status = 'EXPIRED';
    expect(appsOf(await call('GET', '/apps'))[0]?.state).toBe('expired');

    const again = await call('POST', `/apps/${firstApp.id}/reconnect`);
    expect(again.status).toBe(200);
    expect(String(again.json.link)).toStartWith(`${composio.url}/link/`);
    expect(appOf(again)).toMatchObject({ state: 'pending', accountId: firstApp.accountId });
    expect(asked('POST', `/connected_accounts/${firstApp.accountId}/refresh`)).toHaveLength(1);
    composio.connect('gmail');
    const back = appOf(await call('GET', `/apps/${firstApp.id}`));
    expect(back).toMatchObject({
      state: 'active',
      accountId: firstApp.accountId,
      scope: 'projects',
      projectIds: ['p1'],
      mode: 'all',
    });
  });

  test('an account Composio no longer has gets a new link and a new id', async () => {
    const firstApp = await connected();
    composio.accounts.length = 0;
    expect(appsOf(await call('GET', '/apps'))[0]?.state).toBe('gone');
    const again = appOf(await call('POST', `/apps/${firstApp.id}/reconnect`));
    expect(again.state).toBe('pending');
    expect(again.accountId).not.toBe(firstApp.accountId);
    expect(again.accountId).toStartWith('ca_');
  });
});

describe('removing', () => {
  test('revokes at the provider, deletes at Composio, then forgets the row', async () => {
    const firstApp = await connected();
    const r = await call('DELETE', `/apps/${firstApp.id}`);
    expect(r).toEqual({ status: 200, json: { ok: true, revoked: true } });
    const order = composio.requests
      .filter((q) => q.path.includes(String(firstApp.accountId)) && q.method !== 'GET')
      .map((q) => `${q.method} ${q.path.endsWith('/revoke') ? 'revoke' : 'account'}`);
    expect(order).toEqual(['POST revoke', 'DELETE account']);
    expect(composio.accounts).toHaveLength(0);
    expect(appsOf(await call('GET', '/apps'))).toEqual([]);
    expect((await call('DELETE', `/apps/${firstApp.id}`)).status).toBe(404);
  });

  test('the service failing between revoke and delete leaves the row removing, then Remove finishes', async () => {
    const firstApp = await connected();
    composio.fail.delete = 503;
    const failed = await call('DELETE', `/apps/${firstApp.id}`);
    expect(failed.status).toBe(502);
    expect(String(failed.json.error)).toContain('Remove again');
    const kept = appsOf(await call('GET', '/apps'))[0];
    expect(kept).toMatchObject({ id: firstApp.id, state: 'removing' });
    expect(kept?.problem).toContain('Remove again');
    expect(composio.accounts[0]?.revoked).toBe(true);
    // A removal not finished cannot be reconnected.
    expect((await call('POST', `/apps/${firstApp.id}/reconnect`)).status).toBe(409);

    composio.fail = {};
    const done = await call('DELETE', `/apps/${firstApp.id}`);
    expect(done).toEqual({ status: 200, json: { ok: true, revoked: true } });
    expect(asked('POST', '/revoke')).toHaveLength(1);
    expect(composio.accounts).toHaveLength(0);
    expect(appsOf(await call('GET', '/apps'))).toEqual([]);
  });

  test('a revoke refused deletes nothing and keeps the row to try again', async () => {
    const firstApp = await connected();
    const deletes = asked('DELETE', `/connected_accounts/${firstApp.accountId}`).length;
    composio.fail.revoke = 500;
    expect((await call('DELETE', `/apps/${firstApp.id}`)).status).toBe(502);
    expect(asked('DELETE', `/connected_accounts/${firstApp.accountId}`)).toHaveLength(deletes);
    expect(composio.accounts).toHaveLength(1);
    expect(appsOf(await call('GET', '/apps'))[0]?.state).toBe('removing');
  });

  test('a sign-in never finished is deleted without a revoke', async () => {
    const started = appOf(await call('POST', '/apps', { toolkit: 'gmail' }));
    const r = await call('DELETE', `/apps/${started.id}`);
    expect(r).toEqual({ status: 200, json: { ok: true, revoked: false } });
    expect(asked('POST', '/revoke')).toHaveLength(0);
    expect(composio.accounts).toHaveLength(0);
  });
});

describe('scope and mode', () => {
  test('all projects or named ones, by name; refused when empty or unknown; no request', async () => {
    const firstApp = await connected();
    const before = composio.requests.length;
    const some = await call('PUT', `/apps/${firstApp.id}/scope`, {
      scope: 'projects',
      projectIds: ['p1', 'p2', 'p1'],
    });
    expect(appOf(some)).toMatchObject({
      scope: 'projects',
      projectIds: ['p1', 'p2'],
      projectNames: ['shop', 'notes'],
    });
    expect((await call('PUT', `/apps/${firstApp.id}/scope`, { scope: 'projects' })).status).toBe(
      422,
    );
    const unknown = await call('PUT', `/apps/${firstApp.id}/scope`, {
      scope: 'projects',
      projectIds: ['p9'],
    });
    expect(unknown.status).toBe(422);
    expect(String(unknown.json.error)).toContain('p9');
    expect((await call('PUT', `/apps/${firstApp.id}/scope`, { scope: 'some' })).status).toBe(422);
    const all = await call('PUT', `/apps/${firstApp.id}/scope`, {
      scope: 'all',
      projectIds: ['p1'],
    });
    expect(appOf(all)).toMatchObject({ scope: 'all', projectIds: [], projectNames: [] });
    expect(composio.requests.length).toBe(before);
  });

  test('read only by default, all tools on request; anything else refused', async () => {
    const firstApp = await connected();
    expect(firstApp.mode).toBe('read');
    expect(appOf(await call('PUT', `/apps/${firstApp.id}/mode`, { mode: 'all' })).mode).toBe('all');
    expect((await call('PUT', `/apps/${firstApp.id}/mode`, { mode: 'write' })).status).toBe(422);
    expect(appOf(await call('PUT', `/apps/${firstApp.id}/mode`, { mode: 'read' })).mode).toBe(
      'read',
    );
    expect((await call('PUT', '/apps/nope/mode', { mode: 'all' })).status).toBe(404);
  });
});

describe('the list', () => {
  test("an account the service no longer has is gone; others' show read-only, offered to none", async () => {
    const firstApp = await connected();
    composio.accounts.length = 0;
    composio.accounts.push(
      {
        id: 'ca_other',
        userId: 'someone_else',
        toolkit: 'slack',
        status: 'ACTIVE',
        alias: null,
        email: 'team@example.com',
        revoked: false,
        createdAt: 1,
      },
      {
        id: 'ca_elsewhere',
        userId: USER,
        toolkit: 'notion',
        status: 'ACTIVE',
        alias: null,
        email: null,
        revoked: false,
        createdAt: 1,
      },
    );
    const apps = appsOf(await call('GET', '/apps'));
    expect(apps.map((a) => [a.id, a.accountId, a.state, a.own])).toEqual([
      [firstApp.id, firstApp.accountId, 'gone', true],
      [null, 'ca_other', 'active', false],
      [null, 'ca_elsewhere', 'active', true],
    ]);
    expect(apps[1]).toMatchObject({ label: 'team@example.com', scope: 'projects', projectIds: [] });
  });

  test('Composio down: the rows as last known, and why', async () => {
    const firstApp = await connected();
    composio.down = true;
    const r = await call('GET', '/apps');
    expect(r.status).toBe(200);
    expect(String(r.json.problem)).toContain('Composio had a problem');
    expect(appsOf(r).map((a) => [a.id, a.state])).toEqual([[firstApp.id, 'active']]);
  });
});
