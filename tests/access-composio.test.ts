// `vitrine access` and Composio's apps (docs/composio.md, "Finding an app"; src/server/access-routes.ts,
// composioPart): the route in this process against tests/composio-stub.ts, never the real service.
// An app in the hosted session's scope is found with its mode and tool names, and a fresh listing
// makes no request; an app scoped out is said so and offered nothing, and asks Composio nothing;
// a plain terminal is offered nothing; with `composio` off nothing is searched and only words
// about an app carry the owner's line; an ask naming a usable app is turned back, a decision not.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { askNotSearched, askVerdict, missingKinds } from '../src/core/access-ask.ts';
import { COMPOSIO_API_VARIABLE } from '../src/core/composio/client.ts';
import { forgetRelay } from '../src/core/composio/relay.ts';
import { type StoredComposioLogin, saveComposioLogin } from '../src/core/connections.ts';
import { open } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { recordUse } from '../src/core/vault/uses.ts';
import { Vault } from '../src/core/vault/vault.ts';
import { ACCESS_COMPOSIO_OFF, accessRoutes } from '../src/server/access-routes.ts';
import { SESSION_HEADER } from '../src/server/vault-agent-routes.ts';
import type { AccessHit, AccessResponse } from '../src/shared/types.ts';
import { type FakeComposio, startFakeComposio } from './composio-stub.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-access-composio-'));
process.env.VITRINE_HOME = join(HOME, 'data');
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
process.env.VITRINE_TOKEN_HELPERS = 'off';

const KEY = 'ak_MARKERaccessKey0123456789abcdef';
const USER = 'vitrine_00000000cafe';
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
const db = open();
const vault = new Vault({
  dir: join(HOME, 'data', 'vault'),
  cost: { N: 2 ** 14, r: 8, p: 1 },
  tickMs: 0,
  record: (use) => recordUse(db, use),
});
const answers: string[] = [];
const app = new Hono();
accessRoutes(app, db, vault, {
  findSession: async () => null,
  credentials: { github: () => null, gitlab: () => null, jira: () => null },
  places: () => ({ claude: join(HOME, 'claude'), managed: null, vitrine: [], projects: [] }),
});

/** A loopback command asking, as `vitrine access` does; `session` is the id it sends. */
async function look(words: string, session: string | null, from?: 'question' | 'action') {
  const query = `?q=${encodeURIComponent(words)}&commands=0&partial=0${from ? `&from=${from}&named=0` : ''}`;
  const res = await app.request(
    `/api/access${query}`,
    { headers: session ? { [SESSION_HEADER]: session } : {} },
    { requestIP: () => ({ address: '127.0.0.1', family: 'IPv4', port: 40000 }) },
  );
  const text = await res.text();
  answers.push(text);
  expect(res.status).toBe(200);
  return JSON.parse(text) as AccessResponse;
}

const appHits = (r: AccessResponse): AccessHit[] =>
  [...r.hits, ...(r.named ?? [])].filter((h) => h.app);

function hosted(sessionId: string, projectId: string | null) {
  if (projectId) {
    db.insert(t.projects)
      .values({ id: projectId, name: projectId, createdAt: 1, updatedAt: 1 })
      .onConflictDoNothing()
      .run();
  }
  db.insert(t.sessions).values({ id: sessionId, projectId }).run();
  db.insert(t.hostedSessions)
    .values({
      id: `h-${sessionId}`,
      cwd: '/work/shop',
      title: sessionId,
      state: 'running',
      origin: 'new',
      claudeSessionId: sessionId,
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
}

function connectedApp(toolkit: string, projects: string[] | null = null) {
  db.insert(t.composioApps)
    .values({
      id: `app-${toolkit}`,
      userId: USER,
      toolkit,
      name: toolkit === 'gmail' ? 'Gmail' : toolkit === 'slack' ? 'Slack' : toolkit,
      label: `agents-${toolkit}@example.com`,
      accountId: `ca_${toolkit}1`,
      state: 'active',
      scope: projects ? 'projects' : 'all',
      projectIds: JSON.stringify(projects ?? []),
      mode: 'read',
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
}

beforeAll(() => {
  composio = startFakeComposio({ key: KEY });
  process.env[COMPOSIO_API_VARIABLE] = composio.url;
  saveComposioLogin(LOGIN);
  hosted('s-shop', 'p-shop');
  hosted('s-blog', 'p-blog');
  db.insert(t.sessions).values({ id: 's-plain', projectId: 'p-shop' }).run();
});

afterAll(() => {
  composio.stop();
  delete process.env[COMPOSIO_API_VARIABLE];
  for (const text of answers) expect(text).not.toContain(KEY);
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

beforeEach(() => {
  forgetRelay();
  setSettings(db, { composio: true });
  db.delete(t.composioApps).run();
  db.delete(t.composioSessions).run();
  composio.requests.length = 0;
  connectedApp('gmail');
  connectedApp('slack', ['p-blog']);
});

describe('an app this session may use', () => {
  test('found with its mode and tool names; a fresh listing asks Composio nothing', async () => {
    const r = await look('gmail', 's-shop');
    const [gmail] = appHits(r);
    expect(gmail?.usable).toBe(true);
    expect(gmail?.app).toEqual({ name: 'Gmail', toolkit: 'gmail', mode: 'read' });
    expect(gmail?.what).toContain('read only');
    expect(gmail?.use[0]).toContain('mcp__vitrine__app_read_GMAIL_FETCH_EMAILS');
    expect(gmail?.use[0]).not.toContain('SEND');
    expect(r.composio).toEqual({ state: 'searched', message: null });
    expect(composio.requests.length).toBeGreaterThan(0);
    const before = composio.requests.length;
    const again = await look('gmail', 's-shop');
    expect(appHits(again)[0]?.use[0]).toContain('mcp__vitrine__app_read_GMAIL_FETCH_EMAILS');
    expect(composio.requests.length).toBe(before);
  });

  test('Composio down: the prefix, and the answer still comes', async () => {
    composio.down = true;
    try {
      const r = await look('gmail', 's-shop');
      expect(appHits(r)[0]?.use[0]).toContain('mcp__vitrine__app_read_GMAIL_…');
    } finally {
      composio.down = false;
    }
  });

  test('a search that finds no usable app asks Composio nothing', async () => {
    await look('staging login', 's-shop');
    await look('slack', 's-shop');
    expect(composio.requests).toHaveLength(0);
  });
});

describe('an app it may not use', () => {
  test('scoped out: one sentence, never offered', async () => {
    const [slack] = appHits(await look('slack', 's-shop'));
    expect(slack?.usable).toBe(false);
    expect(slack?.use).toEqual([]);
    expect(slack?.reach).toContain('connected for other projects only');
    expect(slack?.reach).toContain('the owner can change its scope');
  });

  test('a plain terminal is offered nothing', async () => {
    const [gmail] = appHits(await look('gmail', 's-plain'));
    expect(gmail?.usable).toBe(false);
    expect(gmail?.use).toEqual([]);
    expect(gmail?.reach).toContain('only to sessions Vitrine hosts');
  });

  test('the project the app is scoped to finds it', async () => {
    const [slack] = appHits(await look('slack', 's-blog'));
    expect(slack?.usable).toBe(true);
  });
});

describe('composio off', () => {
  test('nothing searched; words about an app carry the owner line only', async () => {
    setSettings(db, { composio: false });
    const r = await look('gmail', 's-shop');
    expect(appHits(r)).toHaveLength(0);
    expect(r.searched.some((s) => s.startsWith('Composio'))).toBe(false);
    expect(r.notSearched.some((s) => s.includes('Composio'))).toBe(false);
    expect(r.composio).toEqual({ state: 'off', message: ACCESS_COMPOSIO_OFF });
    const other = await look('staging login', 's-shop');
    expect(other.composio).toEqual({ state: 'off', message: null });
    expect(composio.requests).toHaveLength(0);
    const kinds = missingKinds('I need access to Gmail to read the invoice');
    expect(askNotSearched({ ...r, vault: r.vault }, kinds)).toContain(
      'Composio is off: its apps were not searched.',
    );
  });
});

describe('as a session asks', () => {
  const verdict = (r: AccessResponse, text: string) =>
    askVerdict({ ...r, server: null }, { again: false, looked: false }, missingKinds(text), text);

  test('an ask naming a usable app is turned back with it first', async () => {
    const text = 'I need access to Gmail to read the invoice';
    const v = verdict(await look(text, 's-shop', 'question'), text);
    expect(v.pass).toBe(false);
    if (!v.pass) expect(v.hits[0]?.app?.toolkit).toBe('gmail');
  });

  test('--looked passes it', async () => {
    const text = 'I need access to Gmail to read the invoice';
    const r = await look(text, 's-shop', 'question');
    const v = askVerdict(
      { ...r, server: null },
      { again: false, looked: true },
      missingKinds(text),
      text,
    );
    expect(v.pass).toBe(true);
  });

  test('an app scoped out never turns an ask back', async () => {
    const text = 'I need access to Slack to read the channel';
    const v = verdict(await look(text, 's-shop', 'question'), text);
    expect(v.pass).toBe(true);
  });

  test('a decision is not an ask', async () => {
    const text = 'Should I send the report through Gmail or Slack?';
    expect(missingKinds(text, { options: 2 }).size).toBe(0);
  });
});
