// Settings' Jira connection against a small Jira on this machine (tests/jira-stub.ts): testing a
// login, saving one (to connections.json, mode 0600, and only once the site accepts it), the sync
// and the search reading it, removing it; and that the API token is in no answer and no log line.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { jiraSites } from '../src/core/providers/credentials.ts';
import { connectionRoutes } from '../src/server/connection-routes.ts';
import { type FakeJira, startFakeJira } from './jira-stub.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-connections-'));
process.env.VITRINE_HOME = HOME;
// The fake Jira answers over plain http on this machine; a real site's address must be https.
process.env.VITRINE_TEST_JIRA_HTTP = '1';
for (const key of Object.keys(process.env))
  if (key.startsWith('VITRINE_JIRA')) delete process.env[key];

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
