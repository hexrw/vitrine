// What only the owner does, by the routes (src/server/owner-only.ts, its table owner-table.ts): a
// request made below a Claude Code session is refused in words, and so is one whose caller hung up
// before it was looked at; the owner at this Mac and a paired device go through. Every route of the
// real server is walked in tests/gate.test.ts, the trace itself in tests/remote-own-page.test.ts.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { createHosted, updateHosted } from '../src/core/hosted.ts';
import { createRecord, getRecord } from '../src/core/records.ts';
import { getSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import type { FindSession, ProcessSession } from '../src/core/vault/caller.ts';
import { SDK_FEATURE } from '../src/daemon/protocol.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { helperRoutes } from '../src/server/helper/routes.ts';
import type { Helper } from '../src/server/helper/service.ts';
import { improveRoutes } from '../src/server/improve/routes.ts';
import type { Reviewer } from '../src/server/improve/service.ts';
import { MAC_ONLY_SETTINGS, macOnlyRoute, sessionMayChange } from '../src/server/mac-only.ts';
import { masterRoutes } from '../src/server/master/routes.ts';
import type { Master } from '../src/server/master/service.ts';
import {
  guardRoutes,
  ownerGuard,
  ownerOnlyRoutes,
  rememberOwners,
} from '../src/server/owner-only.ts';
import {
  NO_SESSION_ACCEPTS,
  NO_SESSION_ACTS,
  NO_SESSION_ANSWERS,
  NO_SESSION_ASKS,
  NO_SESSION_BRANCHES,
  NO_SESSION_CHATS,
  NO_SESSION_CONTROLS,
  NO_SESSION_DELETES,
  NO_SESSION_DRAFTS,
  NO_SESSION_LEASES,
  NO_SESSION_LINKS,
  NO_SESSION_LOGINS,
  NO_SESSION_QUERIES,
  NO_SESSION_READS,
  NO_SESSION_RECORDS,
  NO_SESSION_REMOTE,
  NO_SESSION_REMOVES,
  NO_SESSION_REWINDS,
  NO_SESSION_SENDS,
  NO_SESSION_SETS,
  NO_SESSION_SKILLS,
  NO_SESSION_STARTS_FRESH,
  NO_SESSION_SWITCHES,
  NO_SESSION_TERMINALS,
  SESSION_TABLE,
  type SessionRow,
  sessionRefusal,
  TERMINAL_PATH,
  toPage,
} from '../src/server/owner-table.ts';
import { CALLER_GONE, CALLER_GONE_STATUS, KNOWN_MS, NOT_TOLD } from '../src/server/peers.ts';
import { routineRoutes } from '../src/server/routine-routes.ts';
import type { Scheduler } from '../src/server/scheduler.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import { SETTINGS } from '../src/shared/settings-registry.ts';
import { deviceRequest, LOOPBACK } from './device-request.ts';
import { SdkDaemonFake } from './sdk-daemon-fake.ts';

const HOSTED = '/api/hosted-sessions/:id';
type Refused = readonly (readonly [method: string, path: string, why: string])[];
/** What is done with a session on its page, and what a session is told there. */
const OWNER_DOES: Refused = [
  ['POST', `${HOSTED}/ask`, NO_SESSION_ASKS],
  ['POST', `${HOSTED}/ask/stop`, NO_SESSION_ASKS],
  ['GET', `${HOSTED}/asks`, NO_SESSION_ASKS],
  ['POST', `${HOSTED}/branch`, NO_SESSION_BRANCHES],
  ['POST', `${HOSTED}/fresh`, NO_SESSION_STARTS_FRESH],
  ['POST', `${HOSTED}/rewind`, NO_SESSION_REWINDS],
  ['POST', `${HOSTED}/restore-files`, NO_SESSION_REWINDS],
  ['POST', `${HOSTED}/sdk/files`, NO_SESSION_REWINDS],
  ['POST', `${HOSTED}/sdk/control`, NO_SESSION_CONTROLS],
  ['GET', `${HOSTED}/chat/kept-draft`, NO_SESSION_DRAFTS],
  ['PUT', `${HOSTED}/chat/kept-draft`, NO_SESSION_DRAFTS],
  ['POST', '/api/hosted-sessions/chat/requests/:request', NO_SESSION_ANSWERS],
  ['POST', '/api/hosted-sessions/declined/:id/allow', NO_SESSION_ANSWERS],
  ['POST', '/api/desktop/answer', NO_SESSION_ANSWERS],
  ['POST', '/api/desktop/lease', NO_SESSION_LEASES],
  ['POST', '/api/hosted-sessions/answers', NO_SESSION_ANSWERS],
  ['PATCH', '/api/hosted-sessions/answers/:question', NO_SESSION_ANSWERS],
  ['POST', '/api/hosted-sessions/answers/:question/send', NO_SESSION_ANSWERS],
  ['DELETE', '/api/hosted-sessions/answers/:question', NO_SESSION_ANSWERS],
  ['POST', '/api/hosted-sessions/answers/:question/change', NO_SESSION_ANSWERS],
  ['POST', '/api/hosted-sessions/dialogs/:session', NO_SESSION_ANSWERS],
  ['PUT', `${HOSTED}/auto-accept`, NO_SESSION_ACCEPTS],
  ['POST', `${HOSTED}/backing`, NO_SESSION_SWITCHES],
  ['POST', '/api/hosted-sessions', NO_SESSION_SENDS],
  ['POST', '/api/hosted-sessions/archive', NO_SESSION_SENDS],
  ['POST', `${HOSTED}/stop`, NO_SESSION_SENDS],
  ['POST', `${HOSTED}/chat/prompt`, NO_SESSION_SENDS],
  ['POST', `${HOSTED}/sdk/send`, NO_SESSION_SENDS],
];
/** The same in the app behind the bridge (app.ts): a session's card, and a suggestion. */
const OWNER_RECORDS: Refused = [
  ['POST', '/api/sessions/:id/records', NO_SESSION_RECORDS],
  ['PATCH', '/api/records/:id', NO_SESSION_RECORDS],
  ['POST', '/api/records/:id/close', NO_SESSION_RECORDS],
  ['POST', '/api/todo/close', NO_SESSION_RECORDS],
  ['POST', '/api/todo/close-older', NO_SESSION_RECORDS],
  ['POST', '/api/todo/reopen', NO_SESSION_RECORDS],
  ['POST', '/api/todo/leave', NO_SESSION_RECORDS],
  ['POST', '/api/todo/later', NO_SESSION_RECORDS],
  ['POST', '/api/todo/back', NO_SESSION_RECORDS],
  ['DELETE', '/api/suggestions/:id', NO_SESSION_DELETES],
];

const SESSION: ProcessSession = {
  sessionId: 'c0ffee00-0000-4000-8000-000000000002',
  cwd: null,
  pid: 300,
};

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-owner-only-')));
const home = process.env.VITRINE_HOME;
const claude = process.env.CLAUDE_CONFIG_DIR;
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
const TOKEN = 'owner-only-token';
const daemon = new SdkDaemonFake(join(root, 'fake.sock'));
const chat = new ChatLive();
/** What each request's process is found below; null: no session; `gone`: it left before that. */
let above: ProcessSession | 'gone' | null = null;

const hub = new ChangeHub(1);
const app = createApp({ db, hub, webRoot: join(root, 'web'), findSession: async () => above });

/** The bridge, new for each test: a connection it found no session behind is remembered. */
const makeBridge = () =>
  new TerminalBridge({
    db,
    host: '127.0.0.1',
    socket: daemon.socket,
    token: () => TOKEN,
    boardToken: () => undefined,
    chat,
    ownFeatures: [SDK_FEATURE],
    vaultFindSession: async () => above,
    awayDecline: { allow: async () => null },
  });
let bridge = makeBridge();

const made = createHosted(db, { cwd: root, state: 'running', origin: 'new' });
const row = updateHosted(db, made.id, { backing: 'chat' }) ?? made;
daemon.add(row);

beforeEach(() => {
  bridge.close();
  bridge = makeBridge();
  above = null;
  daemon.asked.length = 0;
});

afterAll(() => {
  chat.close();
  bridge.close();
  daemon.stop();
  if (home === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = home;
  if (claude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = claude;
  hub.close();
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const BODIES: Record<string, unknown> = {
  ask: { question: 'What is left?' },
  rewind: { at: 'none' },
  'sdk/control': { method: 'setPermissionMode', value: 'auto' },
  'chat/kept-draft': { page: 'page-1', text: 'Not sent yet', files: [] },
};
const bodyOf = (path: string) => BODIES[path.replace('/api/hosted-sessions/:id/', '')] ?? {};
const at = (path: string) => path.replace(':id', row.id).replace(/:\w+/, 'none-1');

async function answer(req: Request): Promise<{ status: number; error: string | null }> {
  // The chats' streams ask the server not to end a quiet connection.
  const server = { ...LOOPBACK, timeout() {} };
  const res = await bridge.fetch(req, server as unknown as Bun.Server<BridgeSocket>);
  if (!res) throw new Error('upgraded');
  // A route this bridge has no part for (the master's) answers in plain text.
  const text = await res.text();
  const said = text.startsWith('{') ? (JSON.parse(text) as { error?: string }) : {};
  return { status: res.status, error: said.error ?? null };
}

/** As a program on this Mac asks, with the terminal token any of them can fetch. */
const local = (method: string, path: string, signal?: AbortSignal) =>
  answer(
    new Request(`http://localhost:4747${at(path)}`, {
      method,
      signal,
      headers: {
        Host: 'localhost:4747',
        'X-Vitrine-Token': TOKEN,
        'Sec-Fetch-Site': 'same-origin',
        'Content-Type': 'application/json',
      },
      ...(method === 'GET' ? {} : { body: JSON.stringify(bodyOf(path)) }),
    }),
  );

describe('the table', () => {
  const named = (who: SessionRow['who']) =>
    SESSION_TABLE.filter((row) => row.who === who).map(({ rule }) => rule.join(' '));

  test('a session may use only what the command calls for it, each route by its own name', () => {
    expect(named('session')).toEqual([
      'POST /api/vault/agent/code',
      'POST /api/vault/agent/get',
      'POST /api/vault/agent/run',
      'POST /api/vault/agent/add',
      'POST /api/mail/agent/folders',
      'POST /api/mail/agent/list',
      'POST /api/mail/agent/search',
      'POST /api/mail/agent/read',
      'POST /api/mail/agent/find',
      'POST /api/system/agent/request',
      'POST /api/system/agent/requests/:id/cancel',
      'POST /api/master-talk/messages',
      'POST /api/master-talk/messages/:id/take',
      'POST /api/composio/agent/call',
    ]);
    expect(named('secret')).toEqual([
      'POST /api/hooks/:event',
      'POST /api/remote/pair',
      'POST /api/remote/forget',
      'POST /api/link/pair',
      'POST /api/link/key',
      'POST /api/link/forget',
      'POST /api/link/shared',
      'POST /api/link/moves/facts',
      'POST /api/link/moves',
      'PUT /api/link/moves/:id/parts/:name',
      'POST /api/link/moves/:id/unpack',
      'POST /api/link/moves/:id/start',
      'POST /api/link/moves/:id/arrived',
      'POST /api/link/moves/:id/cancel',
      // Each route behind it has its own answer, by the computer's level (computer-may.ts).
      'writes /api/link/relay/*',
    ]);
  });

  test('the rest is the owner’s, named or not; a read is open unless a row refuses it', () => {
    for (const [method, path, why] of [
      ...OWNER_DOES,
      ...OWNER_RECORDS,
      ['POST', '/api/master/cards/:id', NO_SESSION_ANSWERS],
      ['POST', `${HOSTED}/wake`, NO_SESSION_ACTS],
      ['PATCH', HOSTED, NO_SESSION_ACTS],
      ['DELETE', HOSTED, NO_SESSION_ACTS],
      ['PUT', '/api/hosted-sessions/groups/order', NO_SESSION_ACTS],
      ['POST', '/api/hosted-sessions/slot/release', NO_SESSION_ACTS],
      ['POST', '/api/hosted-sessions/remove', NO_SESSION_REMOVES],
      ['PUT', '/api/connections/:provider', NO_SESSION_LOGINS],
      ['PUT', '/api/connections/composio/apps/:id/scope', NO_SESSION_LOGINS],
      ['POST', '/api/vault/entries/:id/reveal', NO_SESSION_LOGINS],
      ['POST', '/api/skills/:id/switch', NO_SESSION_SKILLS],
      ['POST', '/api/skills/plugins/:id/install', NO_SESSION_SKILLS],
      ['POST', '/api/remote/off', NO_SESSION_REMOTE],
      ['POST', '/api/remote/devices/:id/revoke', NO_SESSION_REMOTE],
      ['POST', '/api/computers/code', NO_SESSION_LINKS],
      ['GET', '/api/computers', NO_SESSION_LINKS],
      ['DELETE', '/api/trash', NO_SESSION_REMOVES],
      ['PATCH', '/api/items/:id', NO_SESSION_ACTS],
      ['POST', '/api/nothing-like-it', NO_SESSION_ACTS],
      ['GET', '/api/master', NO_SESSION_READS],
      ['GET', '/api/master/conversations', NO_SESSION_READS],
      ['GET', '/api/master/conversations/:id', NO_SESSION_READS],
      ['POST', '/api/master/conversations/:id/continue', NO_SESSION_CHATS],
      ['DELETE', '/api/master/conversations/:id', NO_SESSION_CHATS],
      ['HEAD', '/api/helper/stream', NO_SESSION_READS],
      ['GET', TERMINAL_PATH, NO_SESSION_TERMINALS],
      ['GET', '/api/data/tables/:table/rows', NO_SESSION_QUERIES],
      ['GET', '/api/data/tables/:table/row', NO_SESSION_QUERIES],
      ['GET', '/api/backup', NO_SESSION_QUERIES],
    ] as const) {
      expect([method, path, sessionRefusal(method, path)]).toEqual([method, path, why]);
    }
    for (const path of [
      '/api/sessions',
      '/api/hosted-sessions',
      '/api/routines',
      '/api/skills',
      '/api/data/tables',
    ])
      expect([path, sessionRefusal('GET', path)]).toEqual([path, null]);
  });

  /** An app of a few routes behind the guard, and how often it looked who asks. */
  /** Each loosens a check for a session, ends what runs or takes a folder away. */
  const LOOSENS = [
    '/api/sessions/:id/long/mode',
    '/api/sessions/:id/long/bounds',
    '/api/hosted-sessions/declined/:id/allow',
    '/api/session-daemon/restart',
    '/api/worktrees/remove',
  ];
  const guarded = () => {
    const state = { looks: 0, found: SESSION as ProcessSession | null };
    const few = new Hono();
    ownerOnlyRoutes(few, async () => {
      state.looks += 1;
      return state.found;
    });
    few.get('/api/sessions', (c) => c.json({}));
    few.patch('/api/settings', (c) => c.json({}));
    for (const path of [
      '/api/vault/agent/get',
      '/api/hooks/:event',
      '/api/skills/:id/switch',
      '/api/brand/:new',
      ...LOOSENS,
    ]) {
      few.post(path, (c) => c.json({}));
    }
    const said = async (method: string, path: string) => {
      const res = await few.request(path, { method }, LOOPBACK);
      const text = await res.text();
      return [res.status, (text ? (JSON.parse(text) as { error?: string }) : {}).error ?? null];
    };
    return { state, few, said };
  };

  test('a page is told what to do when the click was the owner’s own; a command is not', async () => {
    const { few } = guarded();
    const told = async (headers: Record<string, string>) => {
      const res = await few.request('/api/brand/new', { method: 'POST', headers }, LOOPBACK);
      return ((await res.json()) as { error: string }).error;
    };
    expect(await told({})).toBe(NO_SESSION_ACTS);
    for (const headers of [
      { Origin: 'http://localhost:4747' },
      { 'Sec-Fetch-Site': 'same-origin' },
    ] as Record<string, string>[]) {
      const error = await told(headers);
      expect(error).toBe(toPage(NO_SESSION_ACTS));
      expect(error).toContain('If you clicked this yourself');
    }
  });

  test('is asked before anything is traced; a route it does not name is refused', async () => {
    const { state, few, said } = guarded();
    for (const [method, path] of [
      ['POST', '/api/vault/agent/get'],
      ['POST', '/api/hooks/Stop'],
      ['GET', '/api/sessions'],
      ['HEAD', '/api/sessions'],
    ] as const) {
      expect([path, ...(await said(method, path))]).toEqual([path, 200, null]);
    }
    const phone = deviceRequest('/api/brand/new', { method: 'POST', body: {} });
    expect((await few.fetch(phone, LOOPBACK)).status).toBe(200);
    expect(state.looks).toBe(0);
    expect(await said('POST', '/api/brand/new')).toEqual([403, NO_SESSION_ACTS]);
    // The route that would answer is the one asked about, however its path is spelled.
    expect(await said('POST', '/api/skills/x/%73witch')).toEqual([403, NO_SESSION_SKILLS]);
    expect(state.looks).toBe(2);
  });

  test('when it cannot be told who asks, a page goes through and a bare request is told to try again', async () => {
    const few = new Hono();
    const state = { looks: 0, fails: Number.POSITIVE_INFINITY, says: null as 'gone' | null };
    guardRoutes(
      few,
      ownerGuard(
        async () => {
          state.looks += 1;
          return state.looks <= state.fails ? state.says : null;
        },
        () => state.looks <= state.fails,
      ),
    );
    for (const path of ['/api/inbox', '/api/brand/:new']) few.post(path, (c) => c.json({}));
    few.get('/api/master', (c) => c.json({}));
    const ask = async (method: string, path: string, headers: Record<string, string> = {}) => {
      state.looks = 0;
      const res = await few.request(path, { method, headers }, LOOPBACK);
      const { error = null } = (await res.json()) as { error?: string };
      return [res.status, error, state.looks];
    };
    const pages: Record<string, string>[] = [
      { Origin: 'http://localhost:4747' },
      { 'Sec-Fetch-Site': 'same-origin' },
      { Referer: 'http://vitrine.test:4747/' },
    ];
    // The trace failed, or says that a caller who is still here is gone.
    for (const says of [null, 'gone'] as const) {
      state.says = says;
      expect(await ask('POST', '/api/brand/new')).toEqual([503, NOT_TOLD, 2]);
      expect(await ask('GET', '/api/master')).toEqual([503, NOT_TOLD, 2]);
      for (const headers of pages) {
        expect(await ask('POST', '/api/brand/new', headers)).toEqual([200, null, 1]);
      }
      // A script of the owner's, which nobody watches.
      expect(await ask('POST', '/api/inbox')).toEqual([200, null, 1]);
    }
    // Busy for a moment: the second look tells.
    state.fails = 1;
    expect(await ask('POST', '/api/brand/new')).toEqual([200, null, 2]);
  });

  test('what has the desktop app run or allow a thing passes for no caller that cannot be told', async () => {
    const state = { looks: 0, fails: Number.POSITIVE_INFINITY };
    const few = new Hono();
    guardRoutes(
      few,
      ownerGuard(
        async () => {
          state.looks += 1;
          return null;
        },
        () => state.looks <= state.fails,
      ),
    );
    const RUNS = [
      ['POST', '/api/system/actions/test'],
      ['POST', '/api/system/actions/:id/run'],
      ['PUT', '/api/system/actions/:id'],
      ['POST', '/api/system/requests/:id/answer'],
      ['POST', '/api/desktop/answer'],
      ['POST', '/api/desktop/work/claim'],
      ['POST', '/api/desktop/lease'],
      // A command line from the page: run at once, or for the next worktree.
      ['POST', '/api/routines/try-check'],
      ['PUT', '/api/worktrees/setup'],
    ] as const;
    for (const [method, path] of RUNS) few.on(method, path, (c) => c.json({}));
    const page = { Origin: 'http://localhost:4747' };
    for (const [method, path] of RUNS) {
      const ask = async (server: object = LOOPBACK) => {
        state.looks = 0;
        const res = await few.request(path, { method, headers: page }, server);
        return [method, path, res.status, state.looks];
      };
      state.fails = Number.POSITIVE_INFINITY;
      expect(await ask()).toEqual([method, path, 503, 2]);
      // Nor one whose connection has no address any more.
      expect(await ask({ requestIP: () => null })).toEqual([method, path, 503, 0]);
      // Told, the owner passes, and is looked at again over the same connection.
      state.fails = 0;
      expect(await ask()).toEqual([method, path, 200, 1]);
      expect(await ask()).toEqual([method, path, 200, 1]);
    }
  });

  test('what loosens a check is looked at each time, though the connection was the owner’s', async () => {
    const { state, said } = guarded();
    state.found = null;
    expect(await said('POST', '/api/brand/new')).toEqual([200, null]);
    expect(await said('PATCH', '/api/settings')).toEqual([200, null]);
    state.found = SESSION;
    expect(await said('POST', '/api/brand/new')).toEqual([200, null]);
    expect(await said('PATCH', '/api/settings')).toEqual([403, NO_SESSION_SETS]);
    for (const path of LOOSENS) {
      expect([path, (await said('POST', path))[0]]).toEqual([path, 403]);
    }
  });
});

describe('a terminal’s WebSocket', () => {
  const shown = createHosted(db, { cwd: root, state: 'running', origin: 'new' });
  const path = `/api/hosted-sessions/${shown.id}/terminal`;
  const SOCKET = { Upgrade: 'websocket', Connection: 'Upgrade', 'X-Vitrine-Token': TOKEN };

  /** Asks for the terminal; `opened` holds what the socket was upgraded with, null when it was not. */
  const open = async (req: Request) => {
    let opened: BridgeSocket | null = null;
    const server = {
      ...LOOPBACK,
      timeout() {},
      upgrade(_req: Request, { data }: { data: BridgeSocket }) {
        opened = data;
        return true;
      },
    };
    const res = await bridge.fetch(req, server as unknown as Bun.Server<BridgeSocket>);
    const said = res ? ((await res.json()) as { error: string }).error : null;
    return { status: res?.status ?? null, said, opened: opened as BridgeSocket | null };
  };
  const socket = (query = '', init: { method?: string; signal?: AbortSignal } = {}) =>
    new Request(`http://localhost:4747${path}${query}`, {
      ...init,
      headers: { Host: 'localhost:4747', Origin: 'http://localhost:4747', ...SOCKET },
    });

  test('opens for no session, whatever its method, and wakes nothing', async () => {
    above = SESSION;
    const refused = { status: 403, said: toPage(NO_SESSION_TERMINALS), opened: null };
    for (const method of ['GET', 'HEAD', 'POST', 'OPTIONS'])
      expect({ method, ...(await open(socket('', { method }))) }).toEqual({ method, ...refused });
    expect(await open(socket('?wake=1'))).toEqual(refused);
    expect(daemon.asked).toEqual([]);
    expect(NO_SESSION_TERMINALS).toContain('vitrine session prompt');
  });

  test('opens for the owner’s page, and where it cannot be told who asks', async () => {
    const said = await open(socket('?wake=1&cols=100&rows=30'));
    expect(said).toMatchObject({ status: null, said: null });
    expect(said.opened).toMatchObject({ session: shown.id, wake: true, cols: 100, rows: 30 });
    // Nothing is listed for a caller that is still there.
    above = 'gone';
    expect((await open(socket())).opened).not.toBeNull();
  });

  test('is looked at each time, though the port was the owner’s a moment ago', async () => {
    expect((await open(socket())).opened).not.toBeNull();
    // The same port asks for a route, so the guard has it as the owner's.
    expect((await local('POST', `${HOSTED}/sdk/control`)).error).not.toBe(
      toPage(NO_SESSION_CONTROLS),
    );
    above = SESSION;
    expect(await open(socket())).toEqual({
      status: 403,
      said: toPage(NO_SESSION_TERMINALS),
      opened: null,
    });
  });

  test('opens for no caller that hung up before it was looked at', async () => {
    above = 'gone';
    expect(await open(socket('?wake=1', { signal: AbortSignal.abort() }))).toEqual({
      status: CALLER_GONE_STATUS,
      said: CALLER_GONE,
      opened: null,
    });
  });

  test('opens for a paired device without a trace, and never at its size', async () => {
    // The way in's own process is on this Mac.
    above = SESSION;
    const phone = deviceRequest(`${path}?cols=40&rows=20`, {
      headers: { ...SOCKET, Origin: 'https://mac.tail0000.ts.net' },
    });
    const { opened } = await open(phone);
    expect(opened).toMatchObject({ session: shown.id, device: 'phone-1' });
    expect(opened?.cols).toBeUndefined();
  });
});

describe('the owner’s own acts on a session', () => {
  test('each is refused in words to a request made below a session, and nothing is done', async () => {
    above = SESSION;
    for (const [method, path, why] of OWNER_DOES) {
      expect({ path, ...(await local(method, path)) }).toEqual({
        path,
        status: 403,
        error: toPage(why),
      });
      expect(why).toContain('Only the owner');
    }
    expect(daemon.asked).toEqual([]);
    expect(db.sqlite.query('SELECT count(*) AS n FROM chat_drafts').get()).toEqual({ n: 0 });
  });

  test('the owner’s page and command go through, and so does a paired device', async () => {
    for (const [method, path, why] of OWNER_DOES) {
      expect({ path, refused: (await local(method, path)).error === toPage(why) }).toEqual({
        path,
        refused: false,
      });
    }
    // Its mode was changed: the route itself answered.
    expect(daemon.calls('sdkControl')).toHaveLength(1);
    // The way in's own process is on this Mac: a device is never traced through it.
    bridge.close();
    bridge = makeBridge();
    above = SESSION;
    for (const [method, path, why] of OWNER_DOES) {
      // The gate refuses a device the Mac-only ones before any route.
      if (macOnlyRoute(method, at(path))) continue;
      const said = await answer(
        deviceRequest(at(path), {
          method,
          headers: { 'X-Vitrine-Token': TOKEN },
          ...(method === 'GET' ? {} : { body: bodyOf(path) }),
        }),
      );
      expect({ path, refused: said.error?.startsWith(why) ?? false }).toEqual({
        path,
        refused: false,
      });
    }
  });

  test('a connection that is no session’s is not traced again for a while; a session’s always is', async () => {
    let asked = 0;
    let found: ProcessSession | 'gone' | null = null;
    let now = 1_000_000;
    const find: FindSession = async () => {
      asked += 1;
      return found;
    };
    const remembered = rememberOwners(find, () => now);
    const page = { address: '127.0.0.1', port: 50001 };
    expect(await remembered(page)).toBeNull();
    now += KNOWN_MS - 1;
    expect(await remembered(page)).toBeNull();
    expect(asked).toBe(1);
    found = SESSION;
    expect(await remembered({ ...page, port: 50002 })).toEqual(SESSION);
    expect(await remembered({ ...page, port: 50002 })).toEqual(SESSION);
    expect(asked).toBe(3);
    now += 1;
    expect(await remembered(page)).toEqual(SESSION);
    expect(asked).toBe(4);
    // Kept from when it was found, not from its last use: a port may change hands in between.
    found = null;
    const busy = { ...page, port: 50004 };
    for (let at = 0; at < KNOWN_MS; at += 1000) {
      expect(await remembered(busy)).toBeNull();
      now += 1000;
    }
    found = SESSION;
    expect(await remembered(busy)).toEqual(SESSION);
    // A caller that is gone is not kept either: its port may be anybody's next.
    found = 'gone';
    expect(await remembered({ ...page, port: 50003 })).toBe('gone');
    found = SESSION;
    expect(await remembered({ ...page, port: 50003 })).toEqual(SESSION);
  });

  test('none is done for a caller that hung up before it was looked at, and none is kept', async () => {
    // An earlier case saves one as the owner.
    const drafts = () => db.sqlite.query('SELECT count(*) AS n FROM chat_drafts').get();
    const before = drafts();
    above = 'gone';
    const refused = { status: CALLER_GONE_STATUS, error: CALLER_GONE };
    for (const [method, path] of OWNER_DOES) {
      const said = await local(method, path, AbortSignal.abort());
      expect({ path, ...said }).toEqual({ path, ...refused });
    }
    expect(await local('POST', '/api/master/messages', AbortSignal.abort())).toEqual(refused);
    expect(daemon.asked).toEqual([]);
    expect(drafts()).toEqual(before);
    // The next one on that port is looked at again.
    above = SESSION;
    const path = '/api/hosted-sessions/:id/ask';
    expect(await local('POST', path)).toEqual({ status: 403, error: toPage(NO_SESSION_ASKS) });
    // Still there though nothing is listed for it: the owner is not locked out.
    above = 'gone';
    expect((await local('POST', path)).error).not.toBe(CALLER_GONE);
  });

  test('the route starts only once the trace is over', async () => {
    let started = 0;
    const looked = Promise.withResolvers<ProcessSession | null>();
    const app = new Hono();
    ownerOnlyRoutes(app, () => looked.promise);
    app.all('*', (c) => {
      started += 1;
      return c.json({});
    });
    const asked = ['/api/hosted-sessions', '/api/master/messages', '/api/routines'].map((path) =>
      app.request(path, { method: 'POST' }, LOOPBACK),
    );
    await Bun.sleep(20);
    expect(started).toBe(0);
    looked.resolve(SESSION);
    for (const res of await Promise.all(asked)) expect(res.status).toBe(403);
    expect(started).toBe(0);
  });
});

describe('the master’s and the helper’s chats, routines and improvements', () => {
  /** Every write to them, as their routes register it. */
  const writes = (() => {
    const app = new Hono();
    const body = async () => ({});
    masterRoutes(app, {} as Master, body);
    helperRoutes(app, {} as Helper, body);
    improveRoutes(app, {} as Reviewer);
    routineRoutes(app, db, {} as Scheduler, () => {}, Date.now);
    return app.routes.filter((r) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method));
  })();
  /** What of the two chats is read, as their routes register it. */
  const reads = (() => {
    const app = new Hono();
    const body = async () => ({});
    masterRoutes(app, {} as Master, body);
    helperRoutes(app, {} as Helper, body);
    return [...new Set(app.routes.filter((r) => r.method === 'GET').map((r) => r.path))];
  })();

  test('a session writes nothing there as the owner, the master’s Off included', async () => {
    const paths = writes.map((r) => r.path);
    for (const path of [
      '/api/master/messages',
      '/api/master/direct',
      '/api/master/off',
      '/api/helper/messages',
      '/api/routines',
      '/api/routines/:id/accept',
      '/api/improve/changes/:id',
      '/api/improve/apply',
    ]) {
      expect(paths).toContain(path);
    }
    above = SESSION;
    for (const { method, path } of writes) {
      const { status, error } = await local(method, path);
      expect([method, path, status]).toEqual([method, path, 403]);
      expect(error).toMatch(/^A Claude Code session asked for this\. Only the owner /);
    }
    // Nor by another spelling, nor the box's text kept for the Master page.
    expect((await local('POST', '/api/master/%6Fn')).status).toBe(403);
    for (const method of ['GET', 'PUT']) {
      expect((await local(method, '/api/hosted-sessions/master/chat/kept-draft')).error).toBe(
        toPage(NO_SESSION_DRAFTS),
      );
    }
  });

  test('a session reads neither conversation; the owner’s page and a paired device do', async () => {
    // The streams end only when their reader leaves, and answer the owner on the real server.
    const kept = reads.filter((path) => !path.endsWith('/stream'));
    for (const path of ['/api/master', '/api/helper']) expect(kept).toContain(path);
    above = SESSION;
    for (const path of reads) {
      expect([path, await local('GET', path)]).toEqual([
        path,
        { status: 403, error: toPage(NO_SESSION_READS) },
      ]);
    }
    // Routines and improvements stay a session's to read: it proposes and suggests there.
    expect((await local('GET', '/api/routines')).status).not.toBe(403);
    for (const path of kept) {
      if (macOnlyRoute('GET', at(path))) continue;
      const said = await answer(deviceRequest(at(path), { headers: { 'X-Vitrine-Token': TOKEN } }));
      expect([path, said.error?.startsWith(NO_SESSION_READS) ?? false]).toEqual([path, false]);
    }
    bridge.close();
    bridge = makeBridge();
    above = null;
    for (const path of kept) {
      expect([path, (await local('GET', path)).error === toPage(NO_SESSION_READS)]).toEqual([
        path,
        false,
      ]);
    }
  });

  test('the owner’s page and a paired device write there as before', async () => {
    const refused = (error: string | null) => error?.startsWith('A Claude Code session') ?? false;
    for (const { method, path } of writes) {
      expect([path, refused((await local(method, path)).error)]).toEqual([path, false]);
    }
    bridge.close();
    bridge = makeBridge();
    above = SESSION;
    for (const { method, path } of writes) {
      if (macOnlyRoute(method, at(path))) continue;
      const init = { method, headers: { 'X-Vitrine-Token': TOKEN }, body: {} };
      const said = await answer(deviceRequest(at(path), init));
      expect([path, refused(said.error)]).toEqual([path, false]);
    }
  });
});

/** The app behind the bridge, asked from this Mac. */
const ask = async (method: string, path: string, body: unknown, signal?: AbortSignal) => {
  const res = await app.request(
    path,
    { method, signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    LOOPBACK,
  );
  const said = (await res.json()) as { error?: string };
  return { status: res.status, error: said.error ?? null };
};

describe('a session’s records, signed as the owner here, and deleting a suggestion', () => {
  test('a session does none of it; the owner and a paired device do', async () => {
    above = SESSION;
    for (const [method, path, why] of OWNER_RECORDS)
      expect({ path, ...(await ask(method, at(path), {})) }).toEqual({
        path,
        status: 403,
        error: why,
      });
    for (const [method, path, why] of OWNER_RECORDS) {
      const res = await app.fetch(deviceRequest(at(path), { method, body: {} }), LOOPBACK);
      expect([path, (await res.text()).includes(why)]).toEqual([path, false]);
    }
    above = 'gone';
    for (const [method, path] of OWNER_RECORDS)
      expect({ path, ...(await ask(method, at(path), {}, AbortSignal.abort())) }).toEqual({
        path,
        status: CALLER_GONE_STATUS,
        error: CALLER_GONE,
      });
    above = null;
    // Another connection: the walk's answer is kept by port.
    for (const [method, path, why] of OWNER_RECORDS)
      expect([path, (await ask(method, at(path), {})).error === why]).toEqual([path, false]);
  });
});

describe('a check the session reports the owner did', () => {
  test('a session cannot confirm it for them; the owner does', async () => {
    const sid = SESSION.sessionId;
    ensureSession(db, sid);
    const report = createRecord(
      db,
      sid,
      { kind: 'human', text: 'Saw 35.70 on their phone', category: 'checked', asked: true },
      'agent',
    );
    const path = `/api/records/${report?.id}`;
    // An app of its own: the owner's connection is remembered by port, and the case before this
    // one ended as the owner on the same one.
    const own = createApp({ db, hub, webRoot: join(root, 'web'), findSession: async () => above });
    const say = async (ownerWord: string) => {
      const res = await own.request(
        path,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ownerWord }),
        },
        LOOPBACK,
      );
      const said = (await res.json()) as { error?: string };
      return { status: res.status, error: said.error ?? null };
    };
    const word = () => {
      const r = getRecord(db, report?.id ?? '');
      return r?.kind === 'human' ? (r.ownerWord?.word ?? null) : 'gone';
    };
    above = SESSION;
    for (const ownerWord of ['confirmed', 'disputed']) {
      expect(await say(ownerWord)).toEqual({ status: 403, error: NO_SESSION_RECORDS });
    }
    expect(word()).toBeNull();
    above = null;
    expect(await say('confirmed')).toEqual({ status: 200, error: null });
    expect(word()).toBe('confirmed');
  });
});

describe('settings', () => {
  const patch = (body: object) => ask('PATCH', '/api/settings', body);
  const reset = (keys?: string[]) => ask('POST', '/api/settings/reset', keys ? { keys } : {});

  test('a session changes no setting by a request, a change or a reset; the owner every one', async () => {
    const no = { status: 403, error: NO_SESSION_SETS };
    above = SESSION;
    for (const def of SETTINGS) expect([def.key, await reset([def.key])]).toEqual([def.key, no]);
    expect(await patch({ theme: 'dark', autoAccept: 'everything', askSpendUsd: 50 })).toEqual(no);
    // Nor one it may change with `vitrine settings`, which it is told to use.
    expect(await patch({ theme: 'dark' })).toEqual(no);
    expect(await reset()).toEqual(no);
    expect(getSettings(db).theme).not.toBe('dark');
    // Nor one that hung up before it was looked at.
    above = 'gone';
    const spend = getSettings(db).askSpendUsd;
    expect(await ask('PATCH', '/api/settings', { askSpendUsd: 40 }, AbortSignal.abort())).toEqual({
      status: CALLER_GONE_STATUS,
      error: CALLER_GONE,
    });
    expect(getSettings(db).askSpendUsd).toBe(spend);
    above = null;
    for (const def of SETTINGS)
      expect([def.key, (await reset([def.key])).status]).toEqual([def.key, 200]);
    expect((await patch({ autoAccept: 'edits', askSpendUsd: 2 })).status).toBe(200);
    expect(getSettings(db).askSpendUsd).toBe(2);
    expect((await reset()).status).toBe(200);
  });

  test('what no session may change with the command: what accepts prompts, spends, hides a notice or starts sessions', () => {
    const may = new Set(SETTINGS.filter(sessionMayChange).map((def) => def.key));
    for (const key of [
      'autoAccept',
      'autoAcceptWaitSeconds',
      'inboxMuted',
      'inboxQuiet',
      'inboxMutedSessions',
      'inboxFinishedAfterMinutes',
      'askSpendDayUsd',
      'scheduledSpendDayUsd',
      'wakePerDay',
      'sessionSelfControl',
      'startPermissionMode',
      'mailboxes',
    ] as const) {
      expect([key, may.has(key)]).toEqual([key, false]);
    }
    for (const key of MAC_ONLY_SETTINGS) expect([key, may.has(key)]).toEqual([key, false]);
    expect([may.has('todoRemindAfterDays'), may.has('theme')]).toEqual([true, false]);
  });

  test('a paired device changes one no session may, when it is not the Mac’s alone', async () => {
    above = SESSION;
    const res = await app.fetch(
      deviceRequest('/api/settings', { method: 'PATCH', body: { inboxMuted: ['note'] } }),
      LOOPBACK,
    );
    expect(res.status).toBe(200);
  });
});
