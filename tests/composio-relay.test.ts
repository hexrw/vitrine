// Composio's relay (docs/composio.md, "The relay"): the routes `vitrine mcp` uses, against
// tests/composio-stub.ts, never the real service. A tool in scope and mode passes; a tool out of
// scope, a writing tool in read mode, a meta tool and one of Vitrine's own connections are each
// refused before the fake sees a request; a caller Vitrine does not host gets nothing; another
// project's session sees none of a project's app; the scope's session is made with its filters,
// changed when a mode changes and dropped with its last app; the record holds no argument or
// result; the caps; Composio down or limiting; the key in no answer and no record.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { COMPOSIO_API_VARIABLE, eventData } from '../src/core/composio/client.ts';
import {
  cutSchema,
  forgetRelay,
  precheck,
  RELAY_WORDS,
  relayDoctorLine,
  SCHEMA_MAX,
  toolkitOf,
} from '../src/core/composio/relay.ts';
import { GLOBAL_SCOPE, WRITE_TAGS } from '../src/core/composio/scopes.ts';
import { type StoredComposioLogin, saveComposioLogin } from '../src/core/connections.ts';
import { open } from '../src/core/db.ts';
import { HostedError } from '../src/core/hosted.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { composioAgentRoutes } from '../src/server/composio-agent-routes.ts';
import { CALLER_GONE, CALLER_GONE_STATUS } from '../src/server/peers.ts';
import { SESSION_HEADER } from '../src/server/vault-agent-routes.ts';
import type { ComposioAgentTool } from '../src/shared/types.ts';
import { type FakeComposio, startFakeComposio } from './composio-stub.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-composio-relay-'));
process.env.VITRINE_HOME = HOME;
process.env.VITRINE_TOKEN_HELPERS = 'off';

/** The marker key: it may be found in connections.json and nowhere else. */
const KEY = 'ak_MARKERrelayKey0123456789abcdef';
const USER = 'vitrine_00000000beef';
const LOGIN: StoredComposioLogin = {
  region: 'us',
  key: KEY,
  userId: USER,
  account: 'project Agents in Example Org',
  problem: null,
  checkedAt: 1,
  connectedAt: 1,
};
const ARG_MARKER = 'ARGMARKER-invoice-4471';
const RESULT_MARKER = 'RESULTMARKER-subject-9902';

let composio: FakeComposio;
let clock = Date.now();
const db = open();
const answers: string[] = [];
const app = new Hono();
/** What the trace of a caller's connection finds. */
let above: 'gone' | null = null;
composioAgentRoutes(app, db, { findSession: async () => above, now: () => clock });
// As the bridge these routes are on answers a refusal in words (terminals.ts).
app.onError((error, c) =>
  c.json({ error: error.message }, error instanceof HostedError ? error.status : 500),
);

/** A loopback command, as `vitrine mcp` is; `session` is the id it sends. */
async function ask(
  method: string,
  path: string,
  session: string | null,
  data?: unknown,
  signal?: AbortSignal,
) {
  const res = await app.request(
    `/api/composio/agent${path}`,
    {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(session ? { [SESSION_HEADER]: session } : {}),
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      ...(signal ? { signal } : {}),
    },
    { requestIP: () => ({ address: '127.0.0.1', family: 'IPv4', port: 40000 }) },
  );
  const text = await res.text();
  answers.push(text);
  return { status: res.status, json: JSON.parse(text) as Record<string, unknown> };
}

const tools = async (session: string | null) => {
  const r = await ask('GET', '/tools', session);
  return { ...r, tools: (r.json.tools ?? []) as ComposioAgentTool[] };
};
const call = (session: string | null, name: string, args: unknown = { query: 'newest' }) =>
  ask('POST', '/call', session, { name, arguments: args });
const names = (list: ComposioAgentTool[]) => list.map((x) => x.name).sort();
const rpcMethod = (body: unknown) =>
  body && typeof body === 'object' ? (body as Record<string, unknown>).method : undefined;
const toolCalls = () =>
  composio.requests.filter((r) => r.path.endsWith('/mcp') && rpcMethod(r.body) === 'tools/call');
const outcomes = () =>
  db
    .select({ tool: t.composioCalls.tool, outcome: t.composioCalls.outcome })
    .from(t.composioCalls)
    .all();

/** A project, a Claude session in it and the hosted session that runs it. */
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

/** A connected app as stage 2 leaves it: active, its account pinned, its scope and mode. */
function connectedApp(
  toolkit: string,
  { mode = 'read', projects = null }: { mode?: 'read' | 'all'; projects?: string[] | null } = {},
) {
  db.insert(t.composioApps)
    .values({
      id: `app-${toolkit}`,
      userId: USER,
      toolkit,
      name: toolkit,
      accountId: `ca_${toolkit}1`,
      state: 'active',
      scope: projects ? 'projects' : 'all',
      projectIds: JSON.stringify(projects ?? []),
      mode,
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
}

beforeAll(() => {
  composio = startFakeComposio({ key: KEY });
  process.env[COMPOSIO_API_VARIABLE] = composio.url;
  setSettings(db, { composio: true });
  saveComposioLogin(LOGIN);
  hosted('s-shop', 'p-shop');
  hosted('s-blog', 'p-blog');
  hosted('s-none', null);
  // A Claude session Vitrine knows but does not host (a plain terminal).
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
  db.delete(t.composioApps).run();
  db.delete(t.composioSessions).run();
  db.delete(t.composioCalls).run();
  setSettings(db, { composio: true, composioCallsPerHour: 120, composioCallsPerDay: 2000 });
  composio.requests.length = 0;
  composio.sessions.length = 0;
  composio.toolCalls.length = 0;
  composio.down = false;
  composio.limit = null;
  composio.fail = {};
  composio.ignoreFilters = false;
  composio.annotations = true;
  composio.sse = false;
  composio.resultText = 'nothing new';
  clock = Date.now();
});

describe('the scope and its tools', () => {
  test('a read app for all projects: one session with its filters, its reading tools, a call passes', async () => {
    connectedApp('gmail');
    const listed = await tools('s-shop');
    expect(listed.status).toBe(200);
    expect(names(listed.tools)).toEqual(['app_read_GMAIL_FETCH_EMAILS']);
    expect(listed.tools[0]).toMatchObject({ toolkit: 'gmail', readOnly: true });
    expect(composio.sessions).toHaveLength(1);
    expect(composio.sessions[0]?.config).toMatchObject({
      user_id: USER,
      toolkits: { enable: ['gmail'] },
      connected_accounts: { gmail: ['ca_gmail1'] },
      tools: { gmail: { tags: { disable: [...WRITE_TAGS] } } },
      search: { enable: false },
      workbench: { enable: false },
      manage_connections: { enable: false },
    });
    const kept = db.select().from(t.composioSessions).all();
    expect(kept.map((r) => r.scope)).toEqual([GLOBAL_SCOPE]);

    const done = await call('s-shop', 'app_read_GMAIL_FETCH_EMAILS');
    expect(done.status).toBe(200);
    expect(done.json.isError).toBe(false);
    expect(JSON.stringify(done.json.content)).toContain('GMAIL_FETCH_EMAILS answered');
    expect(composio.toolCalls.map((c) => c.name)).toEqual(['GMAIL_FETCH_EMAILS']);
    expect(outcomes()).toEqual([{ tool: 'app_read_GMAIL_FETCH_EMAILS', outcome: 'ok' }]);
    // The same scope again: no second session, the listing from the cache.
    await tools('s-none');
    expect(composio.sessions).toHaveLength(1);
  });

  test('refused before the fake sees any request: out of scope, writing in read mode, meta, Jira, GitHub', async () => {
    connectedApp('gmail');
    await tools('s-shop');
    const before = composio.requests.length;
    const refused = [
      ['app_read_SLACK_LIST_CHANNELS', 'refused-scope'],
      ['app_write_GMAIL_SEND_EMAIL', 'refused-mode'],
      ['app_read_COMPOSIO_SEARCH_TOOLS', 'refused-meta'],
      ['app_write_COMPOSIO_REMOTE_WORKBENCH', 'refused-meta'],
      ['app_read_JIRA_GET_ISSUE', 'refused-own'],
      ['app_read_GITHUB_LIST_REPOS', 'refused-own'],
      ['GMAIL_FETCH_EMAILS', 'refused-unknown'],
    ] as const;
    for (const [name, code] of refused) {
      const r = await call('s-shop', name);
      expect(r.status).toBe(403);
      expect(r.json.code).toBe(code);
    }
    expect(composio.requests.length).toBe(before);
    expect(outcomes().map((o) => o.outcome)).toEqual(refused.map(([, code]) => code));
  });

  test('a fake that ignores the filters: Vitrine still offers and passes only marked reading tools', async () => {
    connectedApp('gmail');
    composio.ignoreFilters = true;
    const listed = await tools('s-shop');
    expect(names(listed.tools)).toEqual(['app_read_GMAIL_FETCH_EMAILS']);
    // A writing tool named as reading: not in the listing, so refused, and no tools/call is sent.
    const r = await call('s-shop', 'app_read_GMAIL_SEND_EMAIL');
    expect(r.status).toBe(403);
    expect(toolCalls()).toHaveLength(0);
  });

  test('no readOnlyHint in the listing: a read app offers nothing (fail closed)', async () => {
    connectedApp('gmail');
    composio.annotations = false;
    expect((await tools('s-shop')).tools).toEqual([]);
    expect((await call('s-shop', 'app_read_GMAIL_FETCH_EMAILS')).status).toBe(403);
    expect(toolCalls()).toHaveLength(0);
  });

  test('all tools mode offers the writing tools too, named so', async () => {
    connectedApp('gmail', { mode: 'all' });
    const listed = await tools('s-shop');
    expect(names(listed.tools)).toEqual([
      'app_read_GMAIL_FETCH_EMAILS',
      'app_write_GMAIL_DELETE_MESSAGE',
      'app_write_GMAIL_SEND_EMAIL',
    ]);
    expect(composio.sessions[0]?.config).not.toHaveProperty('tools');
    expect((await call('s-shop', 'app_write_GMAIL_SEND_EMAIL')).status).toBe(200);
  });

  test('a caller Vitrine does not host gets nothing, and nothing is asked of Composio', async () => {
    connectedApp('gmail');
    for (const who of ['s-plain', null]) {
      const listed = await tools(who);
      expect(listed.tools).toEqual([]);
      expect(listed.json.version).toBe('none');
      expect(listed.json.problem).toBe(RELAY_WORDS.outside);
      const r = await call(who, 'app_read_GMAIL_FETCH_EMAILS');
      expect(r.status).toBe(403);
      expect(r.json.code).toBe('refused-caller');
    }
    expect(composio.requests).toHaveLength(0);
  });

  test('a caller that hung up before it was looked at gets no session by the id it wrote', async () => {
    connectedApp('gmail');
    await tools('s-shop');
    const before = composio.requests.length;
    const data = { name: 'app_read_GMAIL_FETCH_EMAILS', arguments: { query: 'newest' } };
    above = 'gone';
    try {
      const left = await ask('POST', '/call', 's-shop', data, AbortSignal.abort());
      expect(left).toEqual({ status: CALLER_GONE_STATUS, json: { error: CALLER_GONE } });
      expect(composio.requests.length).toBe(before);
      expect(outcomes()).toEqual([]);
      // Still there though nothing is listed for it: as one the trace cannot tell.
      expect((await ask('POST', '/call', 's-shop', data)).status).toBe(200);
    } finally {
      above = null;
    }
  });

  test("a project's own app: its sessions get it with global's, another project's sessions none of it", async () => {
    connectedApp('gmail');
    connectedApp('slack', { mode: 'all', projects: ['p-blog'] });
    const blog = await tools('s-blog');
    expect(names(blog.tools)).toEqual([
      'app_read_GMAIL_FETCH_EMAILS',
      'app_read_SLACK_LIST_CHANNELS',
      'app_write_SLACK_SEND_MESSAGE',
    ]);
    const shop = await tools('s-shop');
    expect(names(shop.tools)).toEqual(['app_read_GMAIL_FETCH_EMAILS']);
    expect(shop.json.version).not.toBe(blog.json.version);
    const before = composio.requests.length;
    const r = await call('s-shop', 'app_write_SLACK_SEND_MESSAGE');
    expect(r.json.code).toBe('refused-scope');
    expect(composio.requests.length).toBe(before);
    const scopes = db.select().from(t.composioSessions).all();
    expect(scopes.map((s) => s.scope).sort()).toEqual([GLOBAL_SCOPE, 'p-blog']);
    const blogSession = composio.sessions.find((s) => JSON.stringify(s.config).includes('"slack"'));
    expect(blogSession?.config).toMatchObject({ toolkits: { enable: ['gmail', 'slack'] } });
  });

  test("a mode changed: the version changes and the scope's session is changed in place", async () => {
    connectedApp('gmail');
    const first = await tools('s-shop');
    db.update(t.composioApps).set({ mode: 'all' }).run();
    const version = await ask('GET', '/version', 's-shop');
    expect(version.json.version).not.toBe(first.json.version);
    const second = await tools('s-shop');
    expect(names(second.tools)).toContain('app_write_GMAIL_SEND_EMAIL');
    expect(composio.requests.filter((r) => r.method === 'PATCH')).toHaveLength(1);
    expect(composio.sessions).toHaveLength(1);
  });

  test('the last app gone: the scope loses its session', async () => {
    connectedApp('gmail');
    await tools('s-shop');
    db.delete(t.composioApps).run();
    const after = await tools('s-shop');
    expect(after.tools).toEqual([]);
    expect(after.json.problem).toBe(RELAY_WORDS.none);
    expect(db.select().from(t.composioSessions).all()).toEqual([]);
  });

  test('an answer as server-sent events is read the same', async () => {
    connectedApp('gmail');
    composio.sse = true;
    expect(names((await tools('s-shop')).tools)).toEqual(['app_read_GMAIL_FETCH_EMAILS']);
    expect((await call('s-shop', 'app_read_GMAIL_FETCH_EMAILS')).status).toBe(200);
    expect(eventData('event: message\ndata: {"a":1}\n\n', 'text/event-stream')).toBe('{"a":1}');
  });
});

describe('the record and the caps', () => {
  test('the record holds the call, its sizes and outcome, never its arguments or its result', async () => {
    connectedApp('gmail');
    composio.resultText = RESULT_MARKER;
    const r = await call('s-shop', 'app_read_GMAIL_FETCH_EMAILS', { query: ARG_MARKER });
    expect(JSON.stringify(r.json)).toContain(RESULT_MARKER);
    const rows = db.select().from(t.composioCalls).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sessionId: 's-shop',
      hostedId: 'h-s-shop',
      projectId: 'p-shop',
      scope: GLOBAL_SCOPE,
      toolkit: 'gmail',
      tool: 'app_read_GMAIL_FETCH_EMAILS',
      outcome: 'ok',
    });
    expect(rows[0]?.argsBytes).toBeGreaterThan(ARG_MARKER.length);
    expect(rows[0]?.resultBytes).toBeGreaterThan(RESULT_MARKER.length);
    const dump = JSON.stringify(db.sqlite.query('SELECT * FROM composio_calls').all());
    expect(dump).not.toContain(ARG_MARKER);
    expect(dump).not.toContain(RESULT_MARKER);
    expect(dump).not.toContain(KEY);
    expect(relayDoctorLine(db, USER, clock)).toBe(
      '1 scope with app tools; 1 call in the last 24 hours; caps 120 a session an hour, 2000 a day',
    );
  });

  test("a session's hourly cap, then the install's daily one: refused in a sentence, nothing sent", async () => {
    connectedApp('gmail');
    setSettings(db, { composioCallsPerHour: 2 });
    for (let i = 0; i < 2; i++) {
      expect((await call('s-shop', 'app_read_GMAIL_FETCH_EMAILS')).status).toBe(200);
    }
    const capped = await call('s-shop', 'app_read_GMAIL_FETCH_EMAILS');
    expect(capped.status).toBe(429);
    expect(capped.json.code).toBe('capped');
    expect(capped.json.error).toBe(RELAY_WORDS.perHour(2));
    expect(toolCalls()).toHaveLength(2);
    // Another session still may, an hour later this one may again.
    expect((await call('s-none', 'app_read_GMAIL_FETCH_EMAILS')).status).toBe(200);
    clock += 61 * 60_000;
    expect((await call('s-shop', 'app_read_GMAIL_FETCH_EMAILS')).status).toBe(200);
    // The day's cap counts every session's calls of the last 24 hours.
    setSettings(db, { composioCallsPerHour: 120, composioCallsPerDay: 4 });
    const day = await call('s-blog', 'app_read_GMAIL_FETCH_EMAILS');
    expect(day.status).toBe(429);
    expect(day.json.error).toBe(RELAY_WORDS.perDay(4));
    expect(toolCalls()).toHaveLength(4);
  });

  test('Composio down, limiting or refusing the key: one sentence each, the call never retried', async () => {
    connectedApp('gmail');
    await tools('s-shop');
    composio.down = true;
    const down = await call('s-shop', 'app_read_GMAIL_FETCH_EMAILS');
    expect(down.status).toBe(503);
    expect(down.json).toEqual({ error: RELAY_WORDS.down, code: 'down' });
    expect(toolCalls()).toHaveLength(1);
    composio.down = false;
    composio.limit = { count: 1, retryAfter: '30' };
    const limited = await call('s-shop', 'app_read_GMAIL_FETCH_EMAILS');
    expect(limited.status).toBe(429);
    expect(limited.json.code).toBe('limited');
    expect(String(limited.json.error)).toContain('try again in 30 seconds');
    expect(toolCalls()).toHaveLength(2);
    composio.fail = { mcp: 401 };
    const key = await call('s-shop', 'app_read_GMAIL_FETCH_EMAILS');
    expect(key.json).toEqual({ error: RELAY_WORDS.key, code: 'key' });
    expect(outcomes().map((o) => o.outcome)).toEqual(['down', 'limited', 'key']);
  });

  test('Composio off or no key kept: refused before anything is sent', async () => {
    connectedApp('gmail');
    setSettings(db, { composio: false });
    const off = await tools('s-shop');
    expect(off.status).toBe(403);
    expect(off.json.code).toBe('off');
    setSettings(db, { composio: true });
    expect(composio.requests).toHaveLength(0);
  });

  test('a page or a proxy is refused', async () => {
    const res = await app.request(
      '/api/composio/agent/tools',
      { headers: { Origin: 'http://localhost:4747', [SESSION_HEADER]: 's-shop' } },
      { requestIP: () => ({ address: '127.0.0.1', family: 'IPv4', port: 40000 }) },
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('refused');
  });
});

describe('the pure parts', () => {
  test('a slug belongs to the longest toolkit that starts it', () => {
    expect(toolkitOf('GOOGLECALENDAR_FIND_EVENT', ['google', 'googlecalendar'])).toBe(
      'googlecalendar',
    );
    expect(toolkitOf('GMAILX_FETCH', ['gmail'])).toBeNull();
  });

  test('precheck needs no listing', () => {
    const modes = new Map([['gmail', 'read' as const]]);
    expect(precheck('app_read_GMAIL_FETCH_EMAILS', modes)).toEqual({
      toolkit: 'gmail',
      slug: 'GMAIL_FETCH_EMAILS',
    });
    expect(precheck('app_write_GMAIL_SEND_EMAIL', modes)).toMatchObject({ code: 'refused-mode' });
    expect(precheck('ask_owner', modes)).toMatchObject({ code: 'refused-unknown' });
  });

  test('a schema too large loses its words, then becomes an open object', () => {
    const long = 'x'.repeat(SCHEMA_MAX);
    const wordy = { type: 'object', properties: { q: { type: 'string', description: long } } };
    expect(cutSchema(wordy)).toEqual({ type: 'object', properties: { q: { type: 'string' } } });
    const many = {
      type: 'object',
      properties: Object.fromEntries(
        Array.from({ length: 2000 }, (_, i) => [`field${i}`, { type: 'string' }]),
      ),
    };
    expect(cutSchema(many)).toEqual({ type: 'object', additionalProperties: true });
  });
});
