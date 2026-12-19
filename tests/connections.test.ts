// Settings' Jira connection against a small Jira on this machine (tests/jira-stub.ts): testing a
// login, saving one (to connections.json, mode 0600, and only once the site accepts it), the sync
// and the search reading it, removing it; and that the API token is in no answer and no log line.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import {
  connectionsFileMode,
  readConnections,
  saveComposioLogin,
  saveGitHubLogin,
  saveGitLabLogin,
  saveJiraSite,
} from '../src/core/connections.ts';
import { open } from '../src/core/db.ts';
import {
  githubLogin,
  gitlabLogin,
  jiraSites,
  machineCredentials,
} from '../src/core/providers/credentials.ts';
import type { FetchLike } from '../src/core/providers/http.ts';
import * as t from '../src/core/schema.ts';
import { sourcePlan } from '../src/core/ticket-sources.ts';
import { connectionRoutes } from '../src/server/connection-routes.ts';
import type { Connection, ConnectionsResponse } from '../src/shared/types.ts';
import { type FakeJira, startFakeJira } from './jira-stub.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-connections-'));
process.env.VITRINE_HOME = HOME;
// The fake Jira answers over plain http on this machine; a real site's address must be https.
process.env.VITRINE_TEST_JIRA_HTTP = '1';
const PROVIDER_KEY = /^VITRINE_(JIRA|GITHUB|GITLAB)/;
const cleanEnv = () => {
  for (const key of Object.keys(process.env)) if (PROVIDER_KEY.test(key)) delete process.env[key];
};
cleanEnv();
// Never the machine's gh or glab login.
process.env.VITRINE_TOKEN_HELPERS = 'off';

const TOKEN = 'ATATT3xFfGF0_connectionsTestToken_0123456789';
const EMAIL = 'me@example.com';
const FILE = join(HOME, 'connections.json');

let jira: FakeJira;
const logged: string[] = [];
const app = new Hono();
const body = async (req: Request) => (await req.json()) as Record<string, unknown>;
connectionRoutes(app, { log: (line) => logged.push(line) }, body);

const call = (method: string, path: string, data?: unknown) =>
  app.request(`/api/connections/jira${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });

beforeAll(() => {
  jira = startFakeJira({ email: EMAIL, token: TOKEN, account: 'Mira Okafor', issues: [] });
});

afterAll(() => {
  jira.stop();
  rmSync(HOME, { recursive: true, force: true });
});

describe('a Jira connection', () => {
  test('Test connection checks the login typed and keeps nothing', async () => {
    const ok = await call('POST', '/test', { site: jira.url, email: EMAIL, token: TOKEN });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ account: 'Mira Okafor' });
    expect(jira.requests.at(-1)).toMatchObject({ path: '/rest/api/3/myself', login: true });
    expect(existsSync(FILE)).toBe(false);
  });

  test('a token the site refuses is said in words, the token field to blame, and nothing is kept', async () => {
    const wrong = await call('PUT', '', {
      site: jira.url,
      email: EMAIL,
      token: 'ATATT3x-wrong-0123456789abcdef',
    });
    expect(wrong.status).toBe(422);
    expect(await wrong.json()).toMatchObject({
      field: 'token',
      error: expect.stringMatching(/^Jira did not accept this API token for this email/),
    });
    expect(existsSync(FILE)).toBe(false);
    const empty = await call('POST', '/test', { site: 'not a site', email: EMAIL, token: TOKEN });
    expect(empty.status).toBe(400);
    expect(await empty.json()).toMatchObject({ field: 'site' });
  });

  test('saved: in connections.json, mode 0600, read by the sync and the search; no answer or log line carries the token', async () => {
    const saved = await call('PUT', '', { site: jira.url, email: EMAIL, token: ` ${TOKEN}\n` });
    expect(saved.status).toBe(201);
    const answer = await saved.text();
    expect(JSON.parse(answer)).toEqual({
      site: {
        host: jira.host,
        url: jira.url,
        email: EMAIL,
        account: 'Mira Okafor',
        source: 'settings',
        removable: true,
        connectedAt: expect.any(Number),
      },
    });
    expect(statSync(FILE).mode & 0o777).toBe(0o600);
    expect(readFileSync(FILE, 'utf8')).toContain(TOKEN);
    expect(jiraSites()).toMatchObject([
      { host: jira.host, base: jira.url, email: EMAIL, token: TOKEN, source: 'settings' },
    ]);
    const listed = await (await call('GET', '')).text();
    expect(JSON.parse(listed).sites).toHaveLength(1);
    // An empty token tests the login kept for the site.
    const kept = await call('POST', '/test', { site: jira.host, email: '', token: '' });
    expect(await kept.json()).toEqual({ account: 'Mira Okafor' });
    for (const text of [answer, listed, ...logged]) {
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64'));
    }
    expect(logged).toContain(`vitrine: jira ${jira.host}: connected as Mira Okafor`);
  });

  test('removed: the login goes from the file and from what the sync reads', async () => {
    const gone = await call('DELETE', `/${encodeURIComponent(jira.host)}`);
    expect(gone.status).toBe(200);
    expect(jiraSites()).toEqual([]);
    expect(readFileSync(FILE, 'utf8')).not.toContain(TOKEN);
    expect((await call('DELETE', `/${encodeURIComponent(jira.host)}`)).status).toBe(404);
  });
});

// GitHub and GitLab answer through a fake fetch shaped like their real answers (GET /user); the
// fake Jira above answers for itself. Nothing reaches the network.
const GH_TOKEN = 'ghp_connectionsTEST0123456789abcdefABCD';
const GL_TOKEN = 'glpat-connectionsTEST0123456789ab';
/** Another GitHub account's token, typed into the Add form while octo's login is kept. */
const GH_OTHER = 'ghp_otherAccountTEST0123456789abcdefAB';
const forgeFetch: FetchLike = async (url, init) => {
  const headers = new Headers(init.headers);
  if (new URL(url).hostname === '127.0.0.1') return fetch(url, init);
  if (url === 'https://api.github.com/user' || url === 'https://github.example.com/api/v3/user') {
    const login = { [`Bearer ${GH_TOKEN}`]: 'octo', [`Bearer ${GH_OTHER}`]: 'hubot' }[
      headers.get('authorization') ?? ''
    ];
    return Response.json(login ? { login, name: login } : { message: 'Bad credentials' }, {
      status: login ? 200 : 401,
    });
  }
  if (url === 'https://gitlab.example.com/api/v4/user') {
    const ok = headers.get('private-token') === GL_TOKEN;
    return Response.json(
      ok ? { username: 'mira', name: 'Mira Okafor' } : { message: '401 Unauthorized' },
      {
        status: ok ? 200 : 401,
      },
    );
  }
  return new Response('not found', { status: 404 });
};

const SHOP = '0190a000-0000-7000-8000-000000000301';
const LAB = '0190a000-0000-7000-8000-000000000302';
const NOTES = '0190a000-0000-7000-8000-000000000303';
const db = open();
const all = new Hono();
connectionRoutes(all, { log: (line) => logged.push(line), fetch: forgeFetch }, body, db);
const answers: string[] = [];
const ask = async (method: string, path: string, data?: unknown) => {
  const res = await all.request(`/api/connections${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  const text = await res.text();
  answers.push(text);
  return { status: res.status, json: JSON.parse(text) as Record<string, unknown> };
};
const list = async () =>
  ((await ask('GET', '')).json as unknown as ConnectionsResponse).connections;
const one = (cs: Connection[], provider: string, host: string) =>
  cs.find((c) => c.provider === provider && c.host === host);
const SECRETS = join(HOME, 'secrets.env');
const noToken = () => {
  for (const text of [...answers, ...logged]) {
    for (const token of [GH_TOKEN, GL_TOKEN, TOKEN]) expect(text).not.toContain(token);
  }
};

describe('every connection: GitHub, GitLab and Jira', () => {
  beforeAll(() => {
    rmSync(FILE, { force: true });
    db.insert(t.projects)
      .values([
        {
          id: SHOP,
          name: 'shop',
          forge: 'github',
          forgeHost: 'github.com',
          repoPath: 'example/shop',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: LAB,
          name: 'lab',
          forge: 'gitlab',
          forgeHost: 'gitlab.example.com',
          repoPath: 'group/lab',
          createdAt: 1,
          updatedAt: 1,
        },
        { id: NOTES, name: 'notes', createdAt: 1, updatedAt: 1 },
      ])
      .run();
    db.insert(t.workItems)
      .values(
        ['PRJ-1', 'PRJ-2'].map((key, n) => ({
          id: `0190a000-0000-7000-8000-00000000040${n}`,
          ref: key,
          tracker: 'jira',
          host: jira.host,
          scope: null,
          key,
          number: null,
          url: null,
          projectId: NOTES,
          title: null,
          state: null,
          stateCategory: null,
          type: null,
          fetchedAt: null,
          createdAt: 1,
          updatedAt: 1,
        })),
      )
      .run();
  });

  test('a GitHub token: tested first and kept only when GitHub accepts it, mode 0600, read by the sync and the search; edit and remove', async () => {
    const refused = await ask('PUT', '/github', { site: '', token: 'ghp_wrongTOKEN0123456789' });
    expect(refused.status).toBe(422);
    expect(refused.json.error).toContain('GitHub did not accept this token (Bad credentials)');
    expect(refused.json.field).toBe('token');
    expect(readConnections().github).toEqual([]);

    const saved = await ask('PUT', '/github', { site: '', token: GH_TOKEN });
    expect(saved.status).toBe(201);
    const connection = saved.json.connection as Connection;
    expect(connection).toMatchObject({
      provider: 'github',
      host: 'github.com',
      source: 'settings',
      account: 'octo',
      removable: true,
    });
    expect(connection.projects).toEqual([{ id: SHOP, name: 'shop' }]);
    expect(connectionsFileMode()).toBe(0o600);
    expect(await machineCredentials().github('github.com')).toMatchObject({
      token: GH_TOKEN,
      source: 'settings',
    });

    // Edit with no token keeps the one kept.
    expect((await ask('PUT', '/github', { site: 'github.com', token: '' })).status).toBe(201);
    expect(readConnections().github[0]?.token).toBe(GH_TOKEN);
    expect((await ask('POST', '/github/test', { site: 'github.com', token: '' })).json).toEqual({
      account: 'octo',
    });

    const removed = await ask('DELETE', '/github/github.com');
    expect(removed.json).toEqual({ ok: true, projects: [{ id: SHOP, name: 'shop' }] });
    expect(await machineCredentials().github('github.com')).toBeNull();
    expect((await ask('DELETE', '/github/github.com')).status).toBe(404);
    noToken();
  });

  test("a token typed into the Add form and tested says its own account and leaves the kept login's alone", async () => {
    expect((await ask('PUT', '/github', { site: '', token: GH_TOKEN })).status).toBe(201);
    const typed = await ask('POST', '/github/test', { site: 'github.com', token: GH_OTHER });
    expect(typed.json).toEqual({ account: 'hubot' });
    const wrong = { site: 'github.com', token: 'ghp_wrongTOKEN0123456789' };
    expect((await ask('POST', '/github/test', wrong)).status).toBe(422);
    expect(one(await list(), 'github', 'github.com')).toMatchObject({
      account: 'octo',
      problem: null,
    });
    // A test of the kept login is what the list shows.
    expect((await ask('POST', '/github/test', { site: 'github.com', token: '' })).json).toEqual({
      account: 'octo',
    });

    const site = { site: jira.url, email: EMAIL };
    expect((await ask('PUT', '/jira', { ...site, token: TOKEN })).status).toBe(201);
    expect((await ask('POST', '/jira/test', { ...site, token: 'not-the-token' })).status).toBe(422);
    expect(one(await list(), 'jira', jira.host)).toMatchObject({
      account: 'Mira Okafor',
      problem: null,
    });

    expect((await ask('DELETE', '/github/github.com')).status).toBe(200);
    expect((await ask('DELETE', `/jira/${encodeURIComponent(jira.host)}`)).status).toBe(200);
    noToken();
  });

  test('a GitLab host and token: kept after the test, read with its API address, removed', async () => {
    const refused = await ask('PUT', '/gitlab', {
      site: 'gitlab.example.com',
      token: 'glpat-wrong0123',
    });
    expect(refused.status).toBe(422);
    expect(readConnections().gitlab).toEqual([]);
    const saved = await ask('PUT', '/gitlab', {
      site: 'https://gitlab.example.com/group/lab',
      token: GL_TOKEN,
    });
    expect(saved.status).toBe(201);
    expect(saved.json.connection).toMatchObject({
      host: 'gitlab.example.com',
      account: 'mira',
      projects: [{ id: LAB, name: 'lab' }],
    });
    expect(await machineCredentials().gitlab('gitlab.example.com')).toMatchObject({
      token: GL_TOKEN,
      source: 'settings',
      api: 'https://gitlab.example.com/api/v4',
    });
    expect((await ask('DELETE', '/gitlab/gitlab.example.com')).status).toBe(200);
    expect(readConnections().gitlab).toEqual([]);
    noToken();
  });

  test('each provider reads the environment, then secrets.env, then connections.json', () => {
    saveGitHubLogin({ host: 'github.com', token: 'from-file-gh', account: null, connectedAt: 1 });
    saveGitLabLogin({
      url: 'https://gitlab.example.com',
      token: 'from-file-gl',
      account: null,
      connectedAt: 1,
    });
    saveJiraSite({
      url: jira.url,
      email: EMAIL,
      token: 'from-file-jira',
      account: null,
      connectedAt: 1,
    });
    expect(githubLogin('github.com')?.source).toBe('settings');
    expect(gitlabLogin('gitlab.example.com')?.source).toBe('settings');
    expect(jiraSites()[0]?.source).toBe('settings');
    const lines = {
      VITRINE_GITHUB_TOKEN: 'gh',
      VITRINE_GITLAB_URL: 'https://gitlab.example.com',
      VITRINE_GITLAB_TOKEN: 'gl',
      VITRINE_JIRA_URL: jira.url,
      VITRINE_JIRA_EMAIL: EMAIL,
      VITRINE_JIRA_TOKEN: 'jira',
    };
    writeFileSync(
      SECRETS,
      Object.entries(lines)
        .map(([k, v]) => `${k}=secrets-${v}\n`)
        .join('')
        .replace(/secrets-https/g, 'https')
        .replace(`secrets-${jira.url}`, jira.url)
        .replace(`secrets-${EMAIL}`, EMAIL),
    );
    expect(githubLogin('github.com')).toMatchObject({ source: 'file', token: 'secrets-gh' });
    expect(gitlabLogin('gitlab.example.com')).toMatchObject({
      source: 'file',
      token: 'secrets-gl',
    });
    expect(jiraSites()[0]).toMatchObject({ source: 'file', token: 'secrets-jira' });
    Object.assign(process.env, {
      VITRINE_GITHUB_TOKEN: 'env-gh',
      VITRINE_GITLAB_TOKEN: 'env-gl',
      VITRINE_JIRA_TOKEN: 'env-jira',
    });
    expect(githubLogin('github.com')).toMatchObject({ source: 'env', token: 'env-gh' });
    expect(gitlabLogin('gitlab.example.com')).toMatchObject({ source: 'env', token: 'env-gl' });
    expect(jiraSites()[0]).toMatchObject({ source: 'env', token: 'env-jira' });
    cleanEnv();
    rmSync(SECRETS);
    rmSync(FILE);
  });

  test('Move into Vitrine: copied only after a passing test, names the variables to delete, and the environment still wins', async () => {
    process.env.VITRINE_GITHUB_TOKEN = 'ghp_wrongTOKEN0123456789';
    expect(one(await list(), 'github', 'github.com')).toMatchObject({
      source: 'env',
      variables: [{ name: 'VITRINE_GITHUB_TOKEN', where: 'env' }],
      movable: true,
      copied: false,
      projects: [{ id: SHOP, name: 'shop' }],
    });
    const failed = await ask('POST', '/github/github.com/move');
    expect(failed.status).toBe(422);
    expect(failed.json.error).toContain('Not moved: GitHub did not accept this token');
    expect(readConnections().github).toEqual([]);
    expect(one(await list(), 'github', 'github.com')?.problem).toContain('GitHub did not accept');

    process.env.VITRINE_GITHUB_TOKEN = GH_TOKEN;
    const moved = await ask('POST', '/github/github.com/move');
    expect(moved.status).toBe(200);
    expect(moved.json.delete).toEqual([{ name: 'VITRINE_GITHUB_TOKEN', where: 'env' }]);
    expect(readConnections().github[0]).toMatchObject({
      host: 'github.com',
      token: GH_TOKEN,
      account: 'octo',
    });
    expect(one(await list(), 'github', 'github.com')).toMatchObject({
      source: 'env',
      account: 'octo',
      copied: true,
      movable: false,
    });
    expect(githubLogin('github.com')?.source).toBe('env');
    cleanEnv();
    expect(githubLogin('github.com')).toMatchObject({ source: 'settings', token: GH_TOKEN });

    // A labelled Jira group from secrets.env: its three lines, by name.
    writeFileSync(
      SECRETS,
      `VITRINE_JIRA_TEAM_URL=${jira.url}\nVITRINE_JIRA_TEAM_EMAIL=${EMAIL}\nVITRINE_JIRA_TEAM_TOKEN=${TOKEN}\n`,
    );
    const team = await ask('POST', `/jira/${encodeURIComponent(jira.host)}/move`);
    expect(team.status).toBe(200);
    expect(team.json.delete).toEqual(
      ['URL', 'EMAIL', 'TOKEN'].map((p) => ({ name: `VITRINE_JIRA_TEAM_${p}`, where: 'file' })),
    );
    const listed = one(await list(), 'jira', jira.host);
    expect(listed).toMatchObject({
      source: 'file',
      copied: true,
      account: 'Mira Okafor',
      projects: [{ id: NOTES, name: 'notes' }],
    });
    expect((await ask('POST', `/jira/${encodeURIComponent(jira.host)}/move`)).status).toBe(200);
    rmSync(SECRETS);
    expect(one(await list(), 'jira', jira.host)).toMatchObject({
      source: 'settings',
      removable: true,
    });
    expect((await ask('POST', `/jira/${encodeURIComponent(jira.host)}/move`)).status).toBe(409);
    noToken();
    rmSync(FILE);
  });

  test("the ticket sources' answer: the account where known, the reason in plain words, what to connect", () => {
    const none = sourcePlan(db, NOTES, [])?.view;
    const jiraNone = none?.sources[1];
    expect(jiraNone).toMatchObject({
      on: false,
      reason: 'no Jira site is connected',
      connect: 'jira',
    });
    expect(none?.suggested).toMatchObject({
      jiraProject: 'PRJ',
      jiraSiteNamed: jira.host,
      jiraSites: [],
    });
    const site = {
      base: jira.url,
      host: jira.host,
      email: EMAIL,
      token: TOKEN,
      source: 'settings' as const,
      account: 'Mira Okafor',
    };
    const connected = sourcePlan(db, NOTES, [site])?.view;
    expect(connected?.sources[1]).toMatchObject({
      on: true,
      label: `PRJ on ${jira.host}`,
      account: 'Mira Okafor',
      reason: null,
      connect: null,
    });
    expect(connected?.sites).toEqual([{ host: jira.host, account: 'Mira Okafor' }]);

    const noLogin = sourcePlan(db, SHOP, [], { found: false, account: null })?.view.sources[0];
    expect(noLogin).toMatchObject({
      on: false,
      reason: 'no GitHub login is set up for github.com',
      connect: 'github',
    });
    const login = sourcePlan(db, SHOP, [], { found: true, account: 'octo' })?.view.sources[0];
    expect(login).toMatchObject({
      on: true,
      label: 'example/shop on GitHub',
      account: 'octo',
      connect: null,
    });
    expect(sourcePlan(db, LAB, [])?.view.sources[0]?.reason).toBe(
      'its repository is not on GitHub (gitlab.example.com)',
    );
  });
});

describe('the Composio login among the connections', () => {
  const KEY = 'ak_listMARKERcomposio0123456789ef';
  const post = (path: string, data: unknown) =>
    app.request(`/api/connections${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

  test('listed under its region’s host with its user and key ends, never the key', async () => {
    saveComposioLogin({
      region: 'eu',
      key: KEY,
      userId: 'vitrine_0a1b2c3d4e5f',
      account: 'project Agents',
      problem: null,
      checkedAt: null,
      connectedAt: 1765000000000,
    });
    const text = await (await app.request('/api/connections')).text();
    expect(text).not.toContain(KEY);
    const list = JSON.parse(text) as ConnectionsResponse;
    expect(list.connections.find((c) => c.provider === 'composio')).toMatchObject({
      host: 'backend-eu.composio.dev',
      url: 'https://backend-eu.composio.dev',
      source: 'settings',
      region: 'eu',
      userId: 'vitrine_0a1b2c3d4e5f',
      keyHint: 'ak…ef',
      account: 'project Agents',
      testedAt: null,
      removable: true,
      movable: false,
      projects: [],
    });
    // Nothing to move: it is only ever added here.
    expect((await post('/composio/backend-eu.composio.dev/move', {})).status).toBe(404);
  });

  test('with no store to read its setting from, Composio is off: not tested; removed all the same', async () => {
    const tested = await post('/composio/test', { site: '', token: '' });
    expect(tested.status).toBe(409);
    expect(((await tested.json()) as { error: string }).error).toContain('Composio is off');
    const removed = await app.request('/api/connections/composio/backend-eu.composio.dev', {
      method: 'DELETE',
    });
    expect(removed.status).toBe(200);
    expect(readConnections().composio).toBeNull();
    expect(readFileSync(FILE, 'utf8')).not.toContain(KEY);
    for (const line of logged) expect(line).not.toContain(KEY);
  });
});
