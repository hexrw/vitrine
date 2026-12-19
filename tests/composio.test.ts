// The Composio login (docs/composio.md, stage 1) against the fake Composio on this machine
// (tests/composio-stub.ts): the client's host check, errors, timeouts and Retry-After; the key
// kinds refused; the login added, tested and removed through the Connections routes while the
// `composio` setting is on, and nothing sent while it is off; and a marker key found nowhere but
// connections.json: not in an answer, a list, a log line or the store.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import {
  answeredAs,
  COMPOSIO_API_VARIABLE,
  ComposioClient,
  checkComposioKey,
  composioBase,
  keyDestination,
  retryAfterMs,
  serviceSays,
  WHO_PATH,
} from '../src/core/composio/client.ts';
import {
  COMPOSIO_OFF,
  composioDoctorLine,
  composioLoginInput,
  keyHint,
} from '../src/core/composio/login.ts';
import { connectionsFileMode, readConnections } from '../src/core/connections.ts';
import { open } from '../src/core/db.ts';
import type { FetchLike } from '../src/core/providers/http.ts';
import { setSettings } from '../src/core/settings.ts';
import { connectionRoutes } from '../src/server/connection-routes.ts';
import { settingOf } from '../src/shared/settings-registry.ts';
import type { ConnectionsResponse } from '../src/shared/types.ts';
import { type FakeComposio, startFakeComposio } from './composio-stub.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-composio-'));
process.env.VITRINE_HOME = HOME;
// Never the machine's gh or glab login.
process.env.VITRINE_TOKEN_HELPERS = 'off';
for (const key of Object.keys(process.env)) {
  if (/^VITRINE_(JIRA|GITHUB|GITLAB)/.test(key)) delete process.env[key];
}

/** The marker key: it may be found in connections.json and nowhere else. */
const KEY = 'ak_MARKERcomposioKey0123456789xyz';
const FILE = join(HOME, 'connections.json');

let composio: FakeComposio;
const db = open();
const logged: string[] = [];
const answers: string[] = [];
const app = new Hono();
const body = async (req: Request) => (await req.json()) as Record<string, unknown>;
connectionRoutes(app, { log: (line) => logged.push(line) }, body, db);

const call = async (method: string, path: string, data?: unknown) => {
  const res = await app.request(`/api/connections${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  const text = await res.text();
  answers.push(text);
  return { status: res.status, json: JSON.parse(text) as Record<string, unknown> };
};

const setOn = (on: boolean) => setSettings(db, { composio: on });

/** Every file under the data folder but connections.json, as text. */
function everyOtherFile(dir = HOME): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return everyOtherFile(path);
    return path === FILE ? [] : [readFileSync(path, 'latin1')];
  });
}

beforeAll(() => {
  composio = startFakeComposio({ key: KEY, project: 'Agents', org: 'Example Org' });
  process.env[COMPOSIO_API_VARIABLE] = composio.url;
});

beforeEach(() => {
  composio.down = false;
  composio.limit = null;
});

afterAll(() => {
  composio.stop();
  delete process.env[COMPOSIO_API_VARIABLE];
  rmSync(HOME, { recursive: true, force: true });
});

describe('the client', () => {
  test('the base address is the region’s host unless the variable names another', () => {
    expect(composioBase('us', {})).toBe('https://backend.composio.dev');
    expect(composioBase('eu', {})).toBe('https://backend-eu.composio.dev');
    expect(composioBase('us', { [COMPOSIO_API_VARIABLE]: 'http://127.0.0.1:5000/' })).toBe(
      'http://127.0.0.1:5000',
    );
  });

  test('the key goes only to its region’s https host or to this machine', () => {
    expect(keyDestination('https://backend.composio.dev', 'us')).toEqual({
      origin: 'https://backend.composio.dev',
      host: 'backend.composio.dev',
    });
    expect(keyDestination('http://127.0.0.1:4100', 'eu')).toMatchObject({ host: '127.0.0.1:4100' });
    expect(keyDestination('http://localhost:4100', 'us')).toMatchObject({ host: 'localhost:4100' });
    for (const [base, region] of [
      ['https://backend-eu.composio.dev', 'us'],
      ['http://backend.composio.dev', 'us'],
      ['https://backend.composio.dev:8443', 'us'],
      ['https://backend.composio.dev.example.com', 'us'],
      ['https://example.com', 'us'],
      ['not an address', 'us'],
    ] as const) {
      expect(keyDestination(base, region)).toHaveProperty('problem');
    }
  });

  test('a base address elsewhere is refused before any request is made', async () => {
    let fetched = 0;
    const spy: FetchLike = async () => {
      fetched++;
      return new Response('{}');
    };
    const client = new ComposioClient({
      region: 'us',
      key: KEY,
      fetch: spy,
      env: { [COMPOSIO_API_VARIABLE]: 'https://composio.example.com' },
    });
    const answer = await client.get(WHO_PATH);
    expect(answer.ok).toBe(false);
    expect(fetched).toBe(0);
    expect(JSON.stringify(answer)).not.toContain(KEY);
    expect(!answer.ok && answer.problem).toContain('backend.composio.dev');
  });

  test('the key goes in x-api-key, and the check names the project', async () => {
    const before = composio.requests.length;
    expect(await checkComposioKey({ region: 'us', key: KEY })).toEqual({
      ok: true,
      account: 'project Agents in Example Org',
    });
    expect(composio.requests.slice(before)).toEqual([
      expect.objectContaining({ method: 'GET', path: WHO_PATH, keyed: true }),
    ]);
    expect(composio.requests.at(-1)?.headers).toContain('x-api-key');
    expect(composio.requests.at(-1)?.headers).not.toContain('authorization');
  });

  test('a wrong key is said plainly, with Composio’s words and without the key', async () => {
    const wrong = 'ak_wrongKEY0123456789abcdef';
    const checked = await checkComposioKey({ region: 'us', key: wrong });
    expect(checked).toMatchObject({ ok: false, field: 'token' });
    const problem = !checked.ok ? checked.problem : '';
    expect(problem).toContain('Composio did not accept this key ("Invalid API key provided")');
    expect(problem).toContain('US region');
    expect(problem).not.toContain(wrong);
  });

  test('the service down: its 503 in a sentence; nothing listening: could not be reached', async () => {
    composio.down = true;
    const down = await checkComposioKey({ region: 'us', key: KEY });
    expect(down).toMatchObject({ ok: false, field: null });
    expect(!down.ok && down.problem).toBe(
      'Composio had a problem (HTTP 503) ("Service temporarily unavailable"). Try again shortly.',
    );
    const gone = await checkComposioKey(
      { region: 'us', key: KEY },
      { env: { [COMPOSIO_API_VARIABLE]: 'http://127.0.0.1:9' } },
    );
    expect(!gone.ok && gone.problem).toContain('could not be reached (the connection failed)');
  });

  test('a slow answer times out in words', async () => {
    const slow: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const checked = await checkComposioKey(
      { region: 'us', key: KEY },
      { fetch: slow, timeoutMs: 50 },
    );
    expect(!checked.ok && checked.problem).toContain('it did not answer in time');
  });

  test('429: a short Retry-After is waited once and the read asked again', async () => {
    composio.limit = { count: 1, retryAfter: '1' };
    const before = composio.requests.length;
    const started = Date.now();
    const checked = await checkComposioKey({ region: 'us', key: KEY });
    expect(checked.ok).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(composio.requests.length - before).toBe(2);
  });

  test('429 again after the wait, or a long Retry-After: said, and not asked a third time', async () => {
    composio.limit = { count: 2, retryAfter: '1' };
    let before = composio.requests.length;
    const twice = await checkComposioKey({ region: 'us', key: KEY });
    expect(!twice.ok && twice.problem).toBe(
      'Composio is limiting requests (HTTP 429): try again in 1 second.',
    );
    expect(composio.requests.length - before).toBe(2);
    composio.limit = { count: 1, retryAfter: '120' };
    before = composio.requests.length;
    const long = await checkComposioKey({ region: 'us', key: KEY });
    expect(!long.ok && long.problem).toContain('try again in 120 seconds');
    expect(composio.requests.length - before).toBe(1);
  });

  test('Retry-After, Composio’s words and who a key is, read leniently', () => {
    expect(retryAfterMs('3')).toBe(3000);
    expect(retryAfterMs(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(retryAfterMs('soon')).toBeNull();
    expect(serviceSays({ error: { message: 'Bad key.' } })).toBe('Bad key');
    expect(serviceSays({ message: 'Nope' })).toBe('Nope');
    expect(serviceSays(null)).toBeNull();
    expect(answeredAs({ project: { name: 'Agents' } })).toBe('project Agents');
    expect(answeredAs({ project: { id: 'pr_1', org: { name: 'Example Org' } } })).toBe(
      'project pr_1 in Example Org',
    );
    expect(answeredAs({})).toBeNull();
  });
});

describe('the login’s form', () => {
  test('a user key is refused; an organisation key is left to Composio’s 401', () => {
    expect(composioLoginInput({ token: 'uak_0123456789abcdef' }, null)).toMatchObject({
      field: 'token',
      problem: expect.stringContaining('user key'),
    });
    expect(composioLoginInput({ token: '' }, null)).toMatchObject({ field: 'token' });
    expect(composioLoginInput({ token: KEY, region: 'asia' }, null)).toMatchObject({
      field: 'site',
    });
  });

  test('the user id is vitrine_ and random hex by default, never an address', () => {
    const made = composioLoginInput({ token: KEY }, null);
    expect('login' in made && made.login.userId).toMatch(/^vitrine_[0-9a-f]{12}$/);
    expect('login' in made && made.login.region).toBe('us');
    expect(composioLoginInput({ token: KEY, userId: 'me@example.com' }, null)).toHaveProperty(
      'problem',
    );
  });

  test('the key shows its first and last two characters at most', () => {
    expect(keyHint(KEY)).toBe('ak…yz');
    expect(keyHint('ak_short')).toBe('…');
  });

  test('the doctor’s line: off; on with no key; on, and the last test', () => {
    expect(composioDoctorLine(false, null)).toBe('off (vitrine settings set composio true)');
    expect(composioDoctorLine(true, null)).toBe('on, no key (Settings, Composio)');
    const kept = {
      region: 'us' as const,
      key: KEY,
      userId: 'vitrine_0a1b2c3d4e5f',
      account: 'project Agents in Example Org',
      problem: null,
      checkedAt: Date.UTC(2026, 0, 2),
      connectedAt: Date.UTC(2026, 0, 1),
    };
    const line = composioDoctorLine(true, kept);
    expect(line).toBe(
      'on, US region, user vitrine_0a1b2c3d4e5f; key answered as project Agents in Example Org at the last test (2026-01-02T00:00:00.000Z)',
    );
    expect(
      composioDoctorLine(true, { ...kept, problem: 'Composio did not accept this key.' }),
    ).toContain('the last test failed');
    expect(line).not.toContain(KEY);
  });
});

describe('the login through the Connections routes', () => {
  test('the setting: off by default, in its own group, out of the helper’s reach', () => {
    expect(settingOf('composio')).toMatchObject({
      group: 'composio',
      type: 'boolean',
      default: false,
      helper: 'never',
    });
  });

  test('off: test and add are refused before anything is sent', async () => {
    setOn(false);
    const before = composio.requests.length;
    expect(await call('POST', '/composio/test', { site: 'us', token: KEY })).toEqual({
      status: 409,
      json: { error: COMPOSIO_OFF, field: null },
    });
    expect((await call('PUT', '/composio', { site: 'us', token: KEY })).status).toBe(409);
    expect(composio.requests.length).toBe(before);
    expect(readConnections().composio).toBeNull();
  });

  test('a refused key kind and a wrong key keep nothing', async () => {
    setOn(true);
    const before = composio.requests.length;
    const user = await call('PUT', '/composio', { site: 'us', token: 'uak_0123456789abcdef' });
    expect(user.status).toBe(400);
    expect(user.json.field).toBe('token');
    expect(composio.requests.length).toBe(before);
    const wrong = await call('PUT', '/composio', { site: 'us', token: 'ak_wrong0123456789abcdef' });
    expect(wrong.status).toBe(422);
    expect(String(wrong.json.error)).toContain('Composio did not accept this key');
    expect(readConnections().composio).toBeNull();
  });

  test('a good key is tested, then kept with its region and user; the answer has no key', async () => {
    setOn(true);
    const tested = await call('POST', '/composio/test', { site: 'us', token: KEY });
    expect(tested).toEqual({ status: 200, json: { account: 'project Agents in Example Org' } });
    expect(readConnections().composio).toBeNull();

    const saved = await call('PUT', '/composio', { region: 'us', token: KEY });
    expect(saved.status).toBe(201);
    expect(saved.json.connection).toMatchObject({
      provider: 'composio',
      host: 'backend.composio.dev',
      source: 'settings',
      account: 'project Agents in Example Org',
      problem: null,
      region: 'us',
      userId: expect.stringMatching(/^vitrine_[0-9a-f]{12}$/),
      keyHint: 'ak…yz',
      removable: true,
      movable: false,
    });
    expect(readConnections().composio).toMatchObject({ region: 'us', key: KEY });
    expect(connectionsFileMode()).toBe(0o600);
    expect(logged.at(-1)).toContain('vitrine: composio backend.composio.dev: connected as');
  });

  test('an empty key tests the kept one and keeps what it found', async () => {
    setOn(true);
    const kept = readConnections().composio;
    expect(await call('POST', '/composio/test', { site: '', token: '' })).toEqual({
      status: 200,
      json: { account: 'project Agents in Example Org' },
    });
    composio.down = true;
    expect((await call('POST', '/composio/test', { site: '', token: '' })).status).toBe(422);
    expect(readConnections().composio?.problem).toContain('HTTP 503');
    // The user id stays the one made when it was added.
    expect(readConnections().composio?.userId).toBe(kept?.userId ?? '');
  });

  test('the list shows the login without its key', async () => {
    const list = (await call('GET', '')).json as unknown as ConnectionsResponse;
    const one = list.connections.find((c) => c.provider === 'composio');
    expect(one).toMatchObject({ host: 'backend.composio.dev', keyHint: 'ak…yz' });
    expect(JSON.stringify(list)).not.toContain(KEY);
  });

  test('off, a kept key is still removed', async () => {
    setOn(false);
    expect((await call('DELETE', '/composio/backend-eu.composio.dev')).status).toBe(404);
    expect(await call('DELETE', '/composio/backend.composio.dev')).toEqual({
      status: 200,
      json: { ok: true, projects: [] },
    });
    expect(readConnections().composio).toBeNull();
    expect(readFileSync(FILE, 'utf8')).not.toContain(KEY);
  });

  test('the marker key was in no answer, no log line and no other file', async () => {
    // Kept again, so the store and the file are read with a key in place.
    setOn(true);
    expect((await call('PUT', '/composio', { site: 'us', token: KEY })).status).toBe(201);
    expect(readFileSync(FILE, 'utf8')).toContain(KEY);
    for (const text of [...answers, ...logged]) expect(text).not.toContain(KEY);
    for (const text of everyOtherFile()) expect(text).not.toContain(KEY);
  });
});
