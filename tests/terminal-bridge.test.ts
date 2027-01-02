// The web server's bridge to the session daemon: who may use it (loopback, Origin, proxy headers,
// the terminal token, a non-loopback bind), the REST endpoints and the WebSocket relay. A name
// that is not this server's in Host is the gate's, before the bridge (tests/gate.test.ts).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { createDevice, deviceActions, deviceBook, deviceOpenings } from '../src/core/devices.ts';
import { allowedNames } from '../src/core/host-names.ts';
import { getHosted } from '../src/core/hosted.ts';
import * as t from '../src/core/schema.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { call } from '../src/daemon/client.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { DEVICE_COOKIE, type GateContext, gate, RemoteSwitch } from '../src/server/gate.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import { ticketStartPrompt } from '../src/shared/ticket-start.ts';
import type {
  HerdrImportResponse,
  HerdrStatusResponse,
  HostedSessionResponse,
  HostedSessionsResponse,
  SessionGroupRemoved,
  SessionGroupResponse,
  SessionGroupsResponse,
} from '../src/shared/types.ts';
import { type Daemon, sandbox, startDaemon, until } from './sessions-env.ts';

// Real processes and terminals: slower machines (CI) need more than the default 5 s.
setDefaultTimeout(30_000);

const box = sandbox('vitrine-bridge-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
let daemon: Daemon;
let server: Bun.Server<BridgeSocket>;
let base = '';
let token = '';
let board: string | undefined;

/** Serves a bridge on loopback; `host` is the address it believes it listens on. */
function serveBridge(host: string): Bun.Server<BridgeSocket> {
  const bridge = new TerminalBridge({
    db,
    host,
    boardToken: () => board,
    // This process asks as the owner's page does; owner-only.test.ts asks as a session.
    vaultFindSession: async () => null,
  });
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    websocket: bridge.websocket,
    fetch: (req, srv) =>
      bridge.handles(new URL(req.url).pathname)
        ? bridge.fetch(req, srv)
        : new Response('board', { status: 200 }),
  });
}

beforeAll(async () => {
  daemon = await startDaemon(box);
  server = serveBridge('127.0.0.1');
  base = `http://127.0.0.1:${server.port}`;
  token = terminalToken();
});

afterAll(async () => {
  server?.stop(true);
  await daemon?.stop();
  db.sqlite.close();
  box.cleanup();
});

const api = (path: string, init: RequestInit = {}, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/hosted-sessions${path}`, {
    ...init,
    headers: { 'X-Vitrine-Token': token, 'Content-Type': 'application/json', ...headers },
  });

/** A session's screen as text, from the daemon. */
const readScreen = async (id: string) => (await call('read', { id })).text;

async function refusal(res: Response): Promise<string> {
  expect(res.status).toBe(403);
  return ((await res.json()) as { error: string }).error;
}

describe('who may use terminals', () => {
  test('the token comes from this server to its own pages only', async () => {
    const own = await fetch(`${base}/api/hosted-sessions/token`, {
      headers: { 'Sec-Fetch-Site': 'same-origin' },
    });
    expect(own.status).toBe(200);
    expect(((await own.json()) as { token: string }).token).toBe(token);
    expect(own.headers.get('Cache-Control')).toBe('no-store');
    const evil = await fetch(`${base}/api/hosted-sessions/token`, {
      headers: { Origin: 'http://evil.test' },
    });
    expect(await refusal(evil)).toContain('cross-origin');
    const cross = await fetch(`${base}/api/hosted-sessions/token`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(await refusal(cross)).toContain('cross-site');
  });

  test('through a proxy, only with the board access token', async () => {
    const proxied = await fetch(`${base}/api/hosted-sessions/token`, {
      headers: { 'X-Forwarded-For': '100.64.0.7' },
    });
    expect(await refusal(proxied)).toContain('only from this machine');
    board = 'board-secret';
    const wrong = await fetch(`${base}/api/hosted-sessions/token`, {
      headers: { 'Tailscale-User-Login': 'me@example.com', Authorization: 'Bearer nope' },
    });
    expect(wrong.status).toBe(403);
    const right = await fetch(`${base}/api/hosted-sessions/token`, {
      headers: { 'X-Forwarded-For': '100.64.0.7', Authorization: 'Bearer board-secret' },
    });
    expect(right.status).toBe(200);
    board = undefined;
  });

  test('every other endpoint needs the terminal token', async () => {
    expect(await refusal(await api('', {}, { 'X-Vitrine-Token': '' }))).toContain('terminal token');
    expect(await refusal(await api('', {}, { 'X-Vitrine-Token': 'x'.repeat(64) }))).toContain(
      'terminal token',
    );
    const ok = await api('');
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as HostedSessionsResponse).daemon).toBe(true);
  });

  test('bound beyond loopback, terminals are off unless a board access token is configured', async () => {
    const wide = serveBridge('0.0.0.0');
    try {
      const res = await fetch(`http://127.0.0.1:${wide.port}/api/hosted-sessions/token`);
      expect(await refusal(res)).toContain('terminals are off');
      board = 'board-secret';
      const on = await fetch(`http://127.0.0.1:${wide.port}/api/hosted-sessions/token`);
      expect(on.status).toBe(200);
    } finally {
      board = undefined;
      wide.stop(true);
    }
  });
});

describe('the endpoints', () => {
  let id = '';

  test('create, rename, stop, wake, reorder and delete', async () => {
    const cwd = join(box.work, 'rest');
    mkdirSync(cwd, { recursive: true });
    const created = await api('', {
      method: 'POST',
      body: JSON.stringify({ cwd, title: 'From the board', cols: 90, rows: 20 }),
    });
    expect(created.status).toBe(201);
    const { session } = (await created.json()) as HostedSessionResponse;
    id = session.id;
    expect(session).toMatchObject({
      state: 'running',
      title: 'From the board',
      cols: 90,
      rows: 20,
    });
    await until(() => getHosted(db, id)?.claudeSessionId, 'the session id');
    const renamed = await api(`/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'Renamed' }),
    });
    expect(((await renamed.json()) as HostedSessionResponse).session.title).toBe('Renamed');
    const missing = await api('', {
      method: 'POST',
      body: JSON.stringify({ cwd: '/no/such/folder' }),
    });
    expect(missing.status).toBe(400);
    const stopped = await api(`/${id}/stop`, { method: 'POST' });
    expect(((await stopped.json()) as HostedSessionResponse).session.state).toBe('exited');
    const woken = await api(`/${id}/wake`, { method: 'POST' });
    expect(((await woken.json()) as HostedSessionResponse).session.state).toBe('running');
    // The stop may have come before the first claude said it was ready: the WebSocket below
    // expects the screen to show a claude, so the woken one gets there first.
    await until(async () => (await readScreen(id)).includes('fake claude'), 'the woken claude');
    const order = await api('/order', { method: 'PUT', body: JSON.stringify({ ids: [id] }) });
    expect(((await order.json()) as HostedSessionsResponse).sessions[0]?.id).toBe(id);
    const unknown = await api('/nope-nope/stop', { method: 'POST' });
    expect(unknown.status).toBe(404);
  });

  test('the WebSocket: refused without the token or from another origin; relays both ways', async () => {
    const url = `ws://127.0.0.1:${server.port}/api/hosted-sessions/${id}/terminal`;
    const closedWith = (ws: WebSocket) =>
      new Promise<string>((resolve) => {
        ws.onerror = () => resolve('error');
        ws.onclose = (e) => resolve(`close ${e.code}`);
        ws.onopen = () => resolve('open');
      });
    const origin = { Origin: `http://127.0.0.1:${server.port}` };
    expect(await closedWith(new WebSocket(url, { headers: origin }))).not.toBe('open');
    expect(
      await closedWith(
        new WebSocket(`${url}?token=${token}`, { headers: { Origin: 'http://evil.test' } }),
      ),
    ).not.toBe('open');
    expect(await closedWith(new WebSocket(`${url}?token=${token}`))).not.toBe('open');

    const ws = new WebSocket(`${url}?token=${token}&cols=100&rows=30`, { headers: origin });
    ws.binaryType = 'arraybuffer';
    const messages: { t: string; [key: string]: unknown }[] = [];
    const screens: string[] = [];
    let output = '';
    const decoder = new TextDecoder();
    ws.onmessage = (e) => {
      if (typeof e.data === 'string') {
        messages.push(JSON.parse(e.data));
        return;
      }
      const bytes = new Uint8Array(e.data as ArrayBuffer);
      const text = decoder.decode(bytes.subarray(1));
      if (bytes[0] === 3) screens.push(text);
      else if (bytes[0] === 2) output += text;
    };
    await until(() => screens.length > 0, 'the snapshot');
    expect(messages.map((m) => m.t).slice(0, 2)).toEqual(['attached', 'size']);
    expect(messages[1]).toMatchObject({ cols: 100, rows: 30 });
    expect(screens[0]).toContain('fake claude');
    const input = new TextEncoder().encode('\x02over the wire\r');
    input[0] = 2;
    ws.send(input);
    await until(() => output.includes('reply: over the wire'), 'the reply');
    ws.send(JSON.stringify({ t: 'resize', cols: 120, rows: 40 }));
    await until(() => messages.some((m) => m.t === 'size' && m.cols === 120), 'the resize');
    ws.send(JSON.stringify({ t: 'snapshot' }));
    await until(() => screens.length > 1, 'a second snapshot');
    expect(screens[1]).toContain('reply: over the wire');
    const deleted = await api(`/${id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    await until(() => messages.some((m) => m.t === 'removed'), 'the removal');
    await until(() => ws.readyState === WebSocket.CLOSED, 'the close');
  }, 30_000);
});

describe('starting from the board', () => {
  const create = (body: Record<string, unknown>) =>
    api('', { method: 'POST', body: JSON.stringify(body) });

  test("trust answers Claude Code's folder trust dialog; without it the dialog waits", async () => {
    const asked = join(box.work, 'asked');
    const trusted = join(box.work, 'trusted');
    for (const dir of [asked, trusted]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, '.untrusted'), '');
    }
    const left = (await (await create({ cwd: asked })).json()) as HostedSessionResponse;
    const answered = (await (
      await create({ cwd: trusted, trust: true, prompt: 'from the board' })
    ).json()) as HostedSessionResponse;
    // The fake claude reports its session only once past the dialog ("No, exit" chosen first).
    await until(() => getHosted(db, answered.session.id)?.claudeSessionId, 'the trusted session');
    await until(
      async () => (await readScreen(answered.session.id)).includes('first prompt: from the board'),
      'the first prompt after the dialog',
    );
    // The other one waits on the owner, and the list says so.
    const listed = await until(async () => {
      const { sessions } = (await (await api('')).json()) as HostedSessionsResponse;
      return sessions.find((s) => s.id === left.session.id && s.dialog === 'trust');
    }, 'the dialog in the list');
    expect(listed.status).toBeNull();
    expect(getHosted(db, left.session.id)?.claudeSessionId).toBeNull();
    expect(await readScreen(left.session.id)).toContain('❯ No, exit');
    for (const s of [left, answered]) await api(`/${s.session.id}`, { method: 'DELETE' });
  });

  test('a ticket and no prompt starts on the ticket; typed, off, asked to wait, no ticket or resumed: not', async () => {
    db.insert(t.workItems)
      .values({
        id: 'w-start-1',
        ref: 'TKS-41',
        tracker: 'jira',
        key: 'TKS-41',
        url: 'https://example.atlassian.net/browse/TKS-41',
        title: 'Gift cards at\ncheckout',
        createdAt: 1,
        updatedAt: 1,
      })
      .run();
    /** claude's arguments in a new session made in its own folder with this body. */
    const argsOf = async (name: string, body: Record<string, unknown>) => {
      const cwd = join(box.work, `ticket-${name}`);
      mkdirSync(cwd, { recursive: true });
      const res = await create({ cwd, ...body });
      expect(res.status).toBe(201);
      const { session } = (await res.json()) as HostedSessionResponse;
      // Named, it is the session's ticket from its first moment, whatever it starts with.
      const { sessions } = (await (await api('')).json()) as HostedSessionsResponse;
      const named = body.ticket === undefined ? [] : ['TKS-41'];
      expect(sessions.find((s) => s.id === session.id)?.tickets).toEqual(named);
      const file = join(cwd, 'claude.args');
      // The shell makes the file before anything is written to it.
      const args = await until(() => {
        const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
        return text ? text.split('\n') : null;
      }, `claude in ${name}`);
      await api(`/${session.id}`, { method: 'DELETE' });
      return args;
    };
    const made = ticketStartPrompt({
      key: 'TKS-41',
      title: 'Gift cards at checkout',
      url: 'https://example.atlassian.net/browse/TKS-41',
    });
    // A key alone: the title (one line) and the link come from its work item.
    expect(await argsOf('key', { ticket: 'TKS-41' })).toContain(made ?? '-');
    // What the dialog sends: its own title and link, null ones staying null.
    expect(
      await argsOf('dialog', { ticket: { key: 'TKS-41', title: 'Gift cards', url: null } }),
    ).toContain(ticketStartPrompt({ key: 'TKS-41', title: 'Gift cards' }) ?? '-');
    const typed = await argsOf('typed', { ticket: 'TKS-41', prompt: 'look at the cart' });
    expect(typed).toContain('look at the cart');
    expect(typed.join('\n')).not.toContain('Start work');
    expect((await argsOf('wait', { ticket: 'TKS-41', startWork: false })).join('\n')).not.toContain(
      'TKS-41',
    );
    expect((await argsOf('none', {})).join('\n')).not.toContain('Start work');
    const resumed = await argsOf('resume', {
      ticket: 'TKS-41',
      resume: 'resumed-0000-4000-8000-000000000041',
    });
    expect(resumed).toContain('--resume');
    expect(resumed.join('\n')).not.toContain('TKS-41');
    setSettings(db, { ticketStartsWork: false });
    try {
      expect((await argsOf('off', { ticket: 'TKS-41' })).join('\n')).not.toContain('TKS-41');
    } finally {
      setSettings(db, { ticketStartsWork: true });
    }
    setSettings(db, { ticketStartPrompt: 'Take {key} ({url})' });
    try {
      expect(await argsOf('words', { ticket: 'tks-41' })).toContain(
        'Take tks-41 (https://example.atlassian.net/browse/TKS-41)',
      );
    } finally {
      resetSettings(db, ['ticketStartPrompt']);
    }
  });

  test('a folder under ~ is taken in the home folder', async () => {
    const before = process.env.HOME;
    process.env.HOME = box.root;
    try {
      const res = await create({ cwd: '~/work' });
      expect(res.status).toBe(201);
      const { session } = (await res.json()) as HostedSessionResponse;
      expect(session.cwd).toBe(box.work);
      await api(`/${session.id}`, { method: 'DELETE' });
    } finally {
      process.env.HOME = before;
    }
  });

  test('a Claude session still running elsewhere is not started a second time (409, with why)', async () => {
    const sid = 'elsewhere-0000-4000-8000-000000000001';
    const live = join(box.claudeDir, 'sessions', `${process.pid}.json`);
    writeFileSync(
      live,
      JSON.stringify({ pid: process.pid, sessionId: sid, cwd: box.work, status: 'idle' }),
    );
    try {
      const res = await create({ cwd: box.work, resume: sid });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toContain('still running');
    } finally {
      rmSync(live, { force: true });
    }
  });
});

describe('importing from herdr', () => {
  const herdr = join(box.root, 'herdr');
  const pane = (id: string, sid: string | null, label: string) => ({
    pane_id: id,
    workspace_id: 'w1',
    label,
    cwd: box.work,
    agent: sid ? 'claude' : null,
    agent_status: 'idle',
    agent_session: sid ? { agent: 'claude', value: sid } : null,
  });

  beforeAll(() => {
    const list = {
      result: {
        panes: [
          pane('p1', 'herdr-a-0000-4000-8000-000000000001', 'Coupon fix'),
          pane('p2', 'herdr-b-0000-4000-8000-000000000002', 'Shipping'),
          pane('p3', null, 'a shell'),
        ],
      },
    };
    writeFileSync(join(box.root, 'panes.json'), JSON.stringify(list));
    writeFileSync(herdr, `#!/bin/sh\ncat "${join(box.root, 'panes.json')}"\n`);
    chmodSync(herdr, 0o755);
  });

  test('the plan, then only the chosen panes become sleeping sessions', async () => {
    process.env.VITRINE_HERDR_BIN = herdr;
    try {
      const status = (await (await api('/herdr/installed')).json()) as HerdrStatusResponse;
      expect(status).toEqual({ installed: true });
      const plan = (await (await api('/herdr')).json()) as HerdrImportResponse;
      expect(plan.available).toBe(true);
      expect(plan.rows.map((r) => [r.paneId, r.action, r.id])).toEqual([
        ['p1', 'add', null],
        ['p2', 'add', null],
        ['p3', 'no Claude session', null],
      ]);
      expect(plan.rows[0]).toMatchObject({ title: 'Coupon fix', cwd: box.work, live: false });
      const res = await api('/herdr', { method: 'POST', body: JSON.stringify({ panes: ['p1'] }) });
      const done = (await res.json()) as HerdrImportResponse;
      const made = done.rows.find((r) => r.paneId === 'p1')?.id ?? '';
      expect(getHosted(db, made)).toMatchObject({
        state: 'sleeping',
        origin: 'herdr',
        title: 'Coupon fix',
      });
      expect(done.rows.find((r) => r.paneId === 'p2')?.id).toBeNull();
      const again = (await (await api('/herdr')).json()) as HerdrImportResponse;
      expect(again.rows.map((r) => r.action)).toEqual([
        'hosted already',
        'add',
        'no Claude session',
      ]);
      expect((await api('/herdr', { method: 'POST', body: '{}' })).status).toBe(400);
      await api(`/${made}`, { method: 'DELETE' });
    } finally {
      delete process.env.VITRINE_HERDR_BIN;
    }
  });

  test('without herdr, the plan says why', async () => {
    process.env.VITRINE_HERDR_BIN = join(box.root, 'no-such-herdr');
    try {
      const status = (await (await api('/herdr/installed')).json()) as HerdrStatusResponse;
      expect(status).toEqual({ installed: false });
      const plan = (await (await api('/herdr')).json()) as HerdrImportResponse;
      expect(plan.available).toBe(false);
      expect(plan.error).toBeTruthy();
      expect(plan.rows).toEqual([]);
    } finally {
      delete process.env.VITRINE_HERDR_BIN;
    }
  });
});

describe('groups on the Sessions list', () => {
  test('made with sessions, renamed, ordered, moved between, removed and put back', async () => {
    const cwd = join(box.work, 'grouped');
    mkdirSync(cwd, { recursive: true });
    const made = await api('', { method: 'POST', body: JSON.stringify({ cwd, title: 'Grouped' }) });
    const { session } = (await made.json()) as HostedSessionResponse;
    const project = 'f:grouped';
    const post = (body: unknown) => api('/groups', { method: 'POST', body: JSON.stringify(body) });
    const put = (path: string, body: unknown) =>
      api(path, { method: 'PUT', body: JSON.stringify(body) });
    const listed = async () => (await (await api('')).json()) as HostedSessionsResponse;
    const groupOf = async () => (await listed()).sessions.find((s) => s.id === session.id)?.groupId;

    const first = await post({
      projectKey: project,
      name: '  Release\n soon ',
      sessions: [session.id],
    });
    expect(first.status).toBe(201);
    const { group: release } = (await first.json()) as SessionGroupResponse;
    expect(release).toMatchObject({ projectKey: project, name: 'Release soon', position: 0 });
    const { group: bugs } = (await (
      await post({ projectKey: project, name: 'Bugs' })
    ).json()) as SessionGroupResponse;
    expect(bugs.position).toBe(1);
    expect(await groupOf()).toBe(release.id);
    expect((await listed()).groups?.map((g) => g.name)).toEqual(['Release soon', 'Bugs']);

    // Refused: no name, a key that is no project's, a group that is not there.
    expect((await post({ projectKey: project, name: '   ' })).status).toBe(400);
    expect((await post({ projectKey: 'shop', name: 'X' })).status).toBe(400);
    const rename = (id: string, name: string) =>
      api(`/groups/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
    expect((await rename('nope', 'X')).status).toBe(404);
    const renamed = (await (await rename(release.id, 'Ship it')).json()) as SessionGroupResponse;
    expect(renamed.group.name).toBe('Ship it');

    const order = (await (
      await put('/groups/order', { projectKey: project, ids: [bugs.id, release.id] })
    ).json()) as SessionGroupsResponse;
    expect(order.groups.map((g) => [g.id, g.position])).toEqual([
      [bugs.id, 0],
      [release.id, 1],
    ]);

    expect((await put('/groups/members', { sessions: [session.id], group: bugs.id })).status).toBe(
      200,
    );
    expect(await groupOf()).toBe(bugs.id);
    expect((await put('/groups/members', { sessions: [session.id], group: 'nope' })).status).toBe(
      404,
    );
    expect(await groupOf()).toBe(bugs.id);
    await put('/groups/members', { sessions: [session.id], group: null });
    expect(await groupOf()).toBeNull();
    await put('/groups/members', { sessions: [session.id], group: bugs.id });

    // Removed: its session goes back to the project, and Undo puts both back where they were.
    const removed = (await (
      await api(`/groups/${bugs.id}`, { method: 'DELETE' })
    ).json()) as SessionGroupRemoved;
    expect(removed).toMatchObject({ group: { id: bugs.id, position: 0 }, sessions: [session.id] });
    expect(await groupOf()).toBeNull();
    expect((await listed()).groups?.map((g) => [g.name, g.position])).toEqual([['Ship it', 0]]);
    const back = await post({ ...removed.group, sessions: removed.sessions });
    expect(back.status).toBe(201);
    expect((await listed()).groups?.map((g) => g.name)).toEqual(['Bugs', 'Ship it']);
    expect(await groupOf()).toBe(bugs.id);
    expect((await post({ ...removed.group })).status).toBe(400);

    // A session removed takes its row with it; its group stays.
    await api(`/${session.id}`, { method: 'DELETE' });
    expect(
      db.sqlite
        .query('SELECT count(*) AS n FROM session_group_members WHERE hosted_id = ?')
        .get(session.id),
    ).toEqual({ n: 0 });
    expect((await listed()).groups).toHaveLength(2);
  });
});

/**
 * The gate in front of the bridge, as serve() puts it, with remote access on (test only): a
 * WebSocket upgrade refused by each check that applies to it, and an open one ended when remote
 * access goes off (check 10). Check 8 does not apply: the terminal is session work a paired device
 * may do. VITRINE_GATE_SKIP=<check> proves a row red, as in tests/gate.test.ts.
 */
describe('the gate in front of the terminal WebSocket', () => {
  const NAME = 'mac.tailnet.example';
  const OWNER = 'owner@example.com';
  const skipped = (process.env.VITRINE_GATE_SKIP ?? '').split(',');
  let gated: Bun.Server<BridgeSocket>;
  let remote: RemoteSwitch;
  let id = '';
  let cookie = '';

  beforeAll(async () => {
    remote = new RemoteSwitch({ name: NAME, login: OWNER }, { keepOpen: skipped.includes('off') });
    const bridge = new TerminalBridge({
      db,
      host: '127.0.0.1',
      boardToken: () => board,
      remote,
      vaultFindSession: async () => null,
    });
    const STEPS = [
      'host',
      'funnel',
      'proxy',
      'remote',
      'login',
      'origin',
      'device',
      'token',
    ] as const;
    const context: GateContext = {
      names: allowedNames({ listen: '127.0.0.1' }),
      remote,
      devices: deviceBook(db),
      bridge: { needsToken: (p) => bridge.needsToken(p), token: () => bridge.token() },
      skip: new Set(STEPS.filter((step) => skipped.includes(step))),
    };
    gated = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      websocket: bridge.websocket,
      fetch: (req, srv) =>
        gate(req, context, srv.requestIP(req)?.address ?? null) ?? bridge.fetch(req, srv),
    });
    cookie = `${DEVICE_COOKIE}=${createDevice(db, { name: 'Phone', login: OWNER }).token}`;
    const cwd = join(box.work, 'gated');
    mkdirSync(cwd, { recursive: true });
    const created = await api('', {
      method: 'POST',
      body: JSON.stringify({ cwd, title: 'Gated' }),
    });
    expect(created.status).toBe(201);
    id = ((await created.json()) as HostedSessionResponse).session.id;
    await until(async () => (await readScreen(id)).includes('fake claude'), 'the claude');
  });

  afterAll(async () => {
    gated?.stop(true);
    if (id) await api(`/${id}`, { method: 'DELETE' });
  });

  /** The whole WebSocket frames in what the server sent after its 101 (unmasked). */
  function frames(bytes: Buffer): { op: number; payload: Buffer }[] {
    const found: { op: number; payload: Buffer }[] = [];
    let i = 0;
    while (i + 2 <= bytes.length) {
      const op = bytes.readUInt8(i) & 0x0f;
      let length = bytes.readUInt8(i + 1) & 0x7f;
      let at = i + 2;
      if (length === 126) {
        if (at + 2 > bytes.length) break;
        length = bytes.readUInt16BE(at);
        at += 2;
      } else if (length === 127) {
        if (at + 8 > bytes.length) break;
        length = Number(bytes.readBigUInt64BE(at));
        at += 8;
      }
      if (at + length > bytes.length) break;
      found.push({ op, payload: bytes.subarray(at, at + length) });
      i = at + length;
    }
    return found;
  }

  /** The opcodes of the whole WebSocket frames in what the server sent after its 101. */
  const opcodes = (bytes: Buffer): number[] => frames(bytes).map((f) => f.op);

  /**
   * An upgrade as the proxy brings a paired device's, on its own connection, with headers
   * changed (null removes one): its status, and `closed`, which settles when the server closes
   * the WebSocket (a close frame) or the connection.
   */
  function upgrade(
    change: Record<string, string | null> = {},
    query = `token=${token}`,
    session = id,
  ): Promise<{
    status: number;
    closed: Promise<void>;
    end: () => void;
    send: (text: string) => void;
    /** The JSON messages the server sent so far. */
    texts: () => { t: string; [key: string]: unknown }[];
  }> {
    const headers: Record<string, string> = {
      Host: NAME,
      'X-Forwarded-For': '100.64.0.9',
      'X-Forwarded-Host': NAME,
      'X-Forwarded-Proto': 'https',
      'Tailscale-User-Login': OWNER,
      Cookie: cookie,
      Origin: `https://${NAME}`,
      Upgrade: 'websocket',
      Connection: 'Upgrade',
      'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
      'Sec-WebSocket-Version': '13',
    };
    for (const [key, value] of Object.entries(change)) {
      if (value === null) delete headers[key];
      else headers[key] = value;
    }
    const head = [
      `GET /api/hosted-sessions/${session}/terminal?${query} HTTP/1.1`,
      ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`),
      '',
      '',
    ].join('\r\n');
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let answered = false;
      let socket: ReturnType<typeof connect> | null = null;
      const statusOf = (all: Buffer) =>
        Number(/^HTTP\/1\.1 (\d{3})/.exec(all.toString('latin1'))?.[1] ?? 0);
      const texts = () => {
        const all = Buffer.concat(chunks);
        const end = all.indexOf('\r\n\r\n');
        if (end < 0) return [];
        return frames(all.subarray(end + 4))
          .filter((f) => f.op === 1)
          .map((f) => JSON.parse(f.payload.toString('utf8')) as { t: string });
      };
      const closed = new Promise<void>((onClosed) => {
        socket = connect(Number(gated.port), '127.0.0.1', () => socket?.write(head));
        socket.on('error', () => {});
        socket.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          const all = Buffer.concat(chunks);
          const end = all.indexOf('\r\n\r\n');
          if (end < 0) return;
          if (!answered) {
            answered = true;
            resolve({
              status: statusOf(all),
              closed,
              end: () => socket?.destroy(),
              send: (text) => socket?.write(masked(text)),
              texts,
            });
          }
          if (opcodes(all.subarray(end + 4)).includes(8)) onClosed();
        });
        socket.on('close', () => {
          if (!answered) {
            answered = true;
            resolve({
              status: statusOf(Buffer.concat(chunks)),
              closed,
              end: () => {},
              send: () => {},
              texts,
            });
          }
          onClosed();
        });
      });
    });
  }

  test("a paired device's upgrade opens; each check refuses the one thing it checks", async () => {
    const open = await upgrade();
    expect(open.status).toBe(101);
    open.end();
    for (const [check, change, query, status] of [
      ['1 host', { Host: 'rebound.example', 'X-Forwarded-Host': 'rebound.example' }, null, 421],
      ['2 funnel', { 'Tailscale-Funnel-Request': '?1' }, null, 403],
      ['3 proxy', { Host: 'localhost', 'X-Forwarded-Host': 'localhost' }, null, 403],
      ['4 remote', { 'X-Forwarded-Proto': 'http' }, null, 403],
      ['5 login', { 'Tailscale-User-Login': 'someone@example.com' }, null, 403],
      ['6 origin', { Origin: null }, null, 403],
      ['6 origin', { Origin: 'https://evil.example' }, null, 403],
      ['7 device', { Cookie: null }, null, 401],
      ['9 token', {}, '', 403],
    ] as const) {
      const refused = await upgrade(change, query ?? undefined);
      refused.end();
      expect(`${check} ${refused.status}`).toBe(`${check} ${status}`);
    }
  });

  /** A short text frame as a browser sends it: masked. */
  function masked(text: string): Buffer {
    const payload = Buffer.from(text);
    const mask = Buffer.from([0x11, 0x22, 0x33, 0x44]);
    const body = Buffer.from(payload.map((byte, i) => byte ^ (mask[i % 4] ?? 0)));
    return Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, body]);
  }

  test("a device's size never reaches the Mac's terminal: not on attach, not on resize", async () => {
    const own = `127.0.0.1:${gated.port}`;
    const local = new WebSocket(
      `ws://${own}/api/hosted-sessions/${id}/terminal?token=${token}&cols=100&rows=30`,
      { headers: { Origin: `http://${own}` } },
    );
    const sizes: number[] = [];
    local.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      const m = JSON.parse(e.data) as { t: string; cols?: number };
      if (m.t === 'size' && typeof m.cols === 'number') sizes.push(m.cols);
    };
    await until(() => sizes.includes(100), 'the Mac viewer at its size');
    const phone = await upgrade({}, `token=${token}&cols=40&rows=12`);
    expect(phone.status).toBe(101);
    await Bun.sleep(300);
    phone.send(JSON.stringify({ t: 'resize', cols: 41, rows: 12 }));
    await Bun.sleep(700);
    expect(sizes.filter((cols) => cols === 40 || cols === 41)).toEqual([]);
    // The same message from this machine is taken: the path above is live.
    local.send(JSON.stringify({ t: 'resize', cols: 90, rows: 25 }));
    await until(() => sizes.includes(90), "the Mac viewer's resize");
    phone.end();
    local.close();
  });

  test("a device's terminal is in its record of writes as it opens", async () => {
    const open = await upgrade();
    expect(open.status).toBe(101);
    const deviceId = deviceBook(db).find(cookie.slice(DEVICE_COOKIE.length + 1))?.id ?? '';
    const terminal = () => deviceActions(db, deviceId).find((a) => a.method === 'WS');
    await until(() => terminal() !== undefined, "the device's record");
    expect(terminal()).toMatchObject({
      path: `/api/hosted-sessions/${id}/terminal`,
      sessionId: id,
      status: 101,
    });
    expect(deviceOpenings(db, deviceId)[0]).toMatchObject({ view: 'terminal', sessionId: id });
    open.end();
  });

  test("Revoke (endDevice) closes that device's WebSocket and leaves another device's open", async () => {
    // The device revoked is one of its own: a revoked device stays ended, and later tests use
    // the shared one.
    const tablet = `${DEVICE_COOKIE}=${createDevice(db, { name: 'Tablet', login: OWNER }).token}`;
    const first = await upgrade({ Cookie: tablet });
    const second = await upgrade();
    expect([first.status, second.status]).toEqual([101, 101]);
    const firstId = deviceBook(db).find(tablet.slice(DEVICE_COOKIE.length + 1))?.id ?? '';
    remote.endDevice(firstId);
    const outcome = (open: { closed: Promise<void> }) =>
      Promise.race([open.closed.then(() => 'closed'), Bun.sleep(1500).then(() => 'open')]);
    expect(await Promise.all([outcome(first), outcome(second)])).toEqual(['closed', 'open']);
    first.end();
    second.end();
  });

  /**
   * Fit to this phone (docs/remote.md, src/server/phone-fit.ts): a viewer on this machine at its
   * size, and every size the terminal was said to have since, as "COLSxROWS".
   */
  async function macViewer(session: string, cols: number, rows: number) {
    const own = `127.0.0.1:${gated.port}`;
    const ws = new WebSocket(
      `ws://${own}/api/hosted-sessions/${session}/terminal?token=${token}&cols=${cols}&rows=${rows}`,
      { headers: { Origin: `http://${own}` } },
    );
    const sizes: string[] = [];
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      const m = JSON.parse(e.data) as { t: string; cols?: number; rows?: number };
      if (m.t === 'size') sizes.push(`${m.cols}x${m.rows}`);
    };
    await until(() => sizes.includes(`${cols}x${rows}`), 'the Mac viewer at its size');
    return { ws, last: () => sizes.at(-1) };
  }

  /** A paired device's terminal, attached (told the size), and what it was told of its fit. */
  async function phoneViewer(change: Record<string, string | null> = {}, session = id) {
    const phone = await upgrade(change, `token=${token}`, session);
    expect(phone.status).toBe(101);
    await until(() => phone.texts().some((m) => m.t === 'size'), 'the phone attached');
    const fitted = () =>
      phone
        .texts()
        .filter((m) => m.t === 'fit')
        .map((m) => m.fitted);
    return { ...phone, fitted };
  }

  const fit = (cols: number, rows: number) =>
    JSON.stringify({ t: 'resize', cols, rows, fit: true });
  const back = JSON.stringify({ t: 'resize', cols: 0, rows: 0, fit: false });

  test("Fit to this phone: a device's plain resize stays dropped; the explicit fit sizes the terminal and Back gives the size before back", async () => {
    const mac = await macViewer(id, 100, 30);
    const phone = await phoneViewer();
    phone.send(JSON.stringify({ t: 'resize', cols: 41, rows: 12 }));
    await Bun.sleep(500);
    expect(mac.last()).toBe('100x30');
    phone.send(fit(42, 14));
    await until(() => mac.last() === '42x14', 'the terminal at the phone’s size');
    await until(() => phone.fitted().at(-1) === true, 'the phone told it is fitted');
    phone.send(back);
    await until(() => mac.last() === '100x30', 'the size from before');
    await until(() => phone.fitted().at(-1) === false, 'the phone told it is not');
    phone.end();
    mac.ws.close();
  });

  test('Fit to this phone: the device’s connection ending gives the size from before back', async () => {
    const mac = await macViewer(id, 100, 30);
    const phone = await phoneViewer();
    phone.send(fit(42, 14));
    await until(() => mac.last() === '42x14', 'the terminal at the phone’s size');
    phone.end();
    await until(() => mac.last() === '100x30', 'the size from before, the phone gone');
    mac.ws.close();
  });

  test('Fit to this phone: a viewer on the Mac that resizes or types takes the size; the fit ends with nothing to give back', async () => {
    const mac = await macViewer(id, 100, 30);
    const phone = await phoneViewer();
    phone.send(fit(42, 14));
    await until(() => mac.last() === '42x14', 'the terminal at the phone’s size');
    mac.ws.send(JSON.stringify({ t: 'resize', cols: 90, rows: 25 }));
    await until(() => mac.last() === '90x25', 'the Mac viewer’s size');
    await until(() => phone.fitted().at(-1) === false, 'the phone told its fit ended');
    // Back and the phone leaving change nothing now: the Mac's size holds.
    phone.send(back);
    await Bun.sleep(500);
    expect(mac.last()).toBe('90x25');
    // Typing on the Mac takes it back the same way.
    phone.send(fit(42, 14));
    await until(() => mac.last() === '42x14', 'fitted again');
    mac.ws.send(new Uint8Array([2, 0x20]));
    await until(() => mac.last() === '90x25', 'the Mac viewer typed');
    await until(() => phone.fitted().at(-1) === false, 'the phone told again');
    phone.end();
    await Bun.sleep(500);
    expect(mac.last()).toBe('90x25');
    mac.ws.close();
  });

  test('Fit to this phone: another device can neither give back nor fit a terminal it is not attached to', async () => {
    const mac = await macViewer(id, 100, 30);
    const phone = await phoneViewer();
    phone.send(fit(42, 14));
    await until(() => mac.last() === '42x14', 'the terminal at the phone’s size');
    const other = `${DEVICE_COOKIE}=${createDevice(db, { name: 'Tablet 2', login: OWNER }).token}`;
    // On the same session, not holding the fit: its Back gives nothing back.
    const tablet = await phoneViewer({ Cookie: other });
    tablet.send(back);
    await until(() => tablet.fitted().at(-1) === false, 'the tablet answered');
    await Bun.sleep(300);
    expect(mac.last()).toBe('42x14');
    tablet.end();
    // On another session: what it asks reaches only the terminal its socket is attached to.
    const cwd = join(box.work, 'gated-2');
    mkdirSync(cwd, { recursive: true });
    const made = await api('', { method: 'POST', body: JSON.stringify({ cwd, title: 'Gated 2' }) });
    expect(made.status).toBe(201);
    const id2 = ((await made.json()) as HostedSessionResponse).session.id;
    try {
      const elsewhere = await phoneViewer({ Cookie: other }, id2);
      elsewhere.send(back);
      elsewhere.send(fit(30, 10));
      await until(() => elsewhere.fitted().at(-1) === true, 'its own session fitted');
      expect(mac.last()).toBe('42x14');
      elsewhere.end();
    } finally {
      await api(`/${id2}`, { method: 'DELETE' });
    }
    phone.end();
    await until(() => mac.last() === '100x30', 'the size from before');
    mac.ws.close();
  });

  test('Fit to this phone: a size no phone or tablet has is refused, and the terminal keeps its own', async () => {
    const mac = await macViewer(id, 100, 30);
    const phone = await phoneViewer();
    const asked = [
      [1, 1],
      [500, 300],
      [19, 14],
      [42, 4],
      [251, 40],
      [80, 121],
    ];
    for (const [cols, rows] of asked) phone.send(fit(cols ?? 0, rows ?? 0));
    await until(() => phone.fitted().length >= asked.length, 'each ask answered');
    expect(phone.fitted()).toEqual(asked.map(() => false));
    await Bun.sleep(300);
    expect(mac.last()).toBe('100x30');
    // A phone's own size still fits.
    phone.send(fit(42, 14));
    await until(() => mac.last() === '42x14', 'the terminal at the phone’s size');
    phone.end();
    await until(() => mac.last() === '100x30', 'the size from before');
    mac.ws.close();
  });

  test('Fit to this phone: a fit and its end are in the device’s record of writes', async () => {
    const mac = await macViewer(id, 100, 30);
    const phone = await phoneViewer();
    const deviceId = deviceBook(db).find(cookie.slice(DEVICE_COOKIE.length + 1))?.id ?? '';
    const path = `/api/hosted-sessions/${id}/terminal/fit`;
    const records = (p: string) =>
      deviceActions(db, deviceId)
        .filter((a) => a.path === p)
        .map((a) => `${a.method} ${a.sessionId} ${a.status}`);
    const before = { fit: records(path).length, end: records(`${path}/end`).length };
    // Asked, then given back with Back.
    phone.send(fit(42, 14));
    await until(() => mac.last() === '42x14', 'the terminal at the phone’s size');
    phone.send(back);
    await until(() => mac.last() === '100x30', 'the size from before');
    // Asked again, then given back as its connection ends.
    phone.send(fit(42, 14));
    await until(() => mac.last() === '42x14', 'fitted again');
    phone.end();
    await until(() => mac.last() === '100x30', 'the size from before, the phone gone');
    await until(() => records(`${path}/end`).length === before.end + 2, 'both ends recorded');
    expect(records(path).slice(0, 2)).toEqual([`WS ${id} 202`, `WS ${id} 202`]);
    expect(records(`${path}/end`).slice(0, 2)).toEqual([`WS ${id} 200`, `WS ${id} 200`]);
    mac.ws.close();
  });

  test('Fit to this phone: a second device’s fit takes over, and the size before stays the Mac’s', async () => {
    const mac = await macViewer(id, 100, 30);
    const phone = await phoneViewer();
    phone.send(fit(42, 14));
    await until(() => mac.last() === '42x14', 'the first phone’s size');
    const other = `${DEVICE_COOKIE}=${createDevice(db, { name: 'Tablet 3', login: OWNER }).token}`;
    const tablet = await phoneViewer({ Cookie: other });
    tablet.send(fit(60, 20));
    await until(() => mac.last() === '60x20', 'the later device’s size');
    await until(() => phone.fitted().at(-1) === false, 'the first phone told its fit ended');
    // The first phone holds nothing now: its leaving gives nothing back.
    phone.end();
    await Bun.sleep(300);
    expect(mac.last()).toBe('60x20');
    tablet.send(back);
    await until(() => mac.last() === '100x30', 'the Mac’s size, not the first phone’s');
    tablet.end();
    mac.ws.close();
  });

  test('10 off: an open WebSocket of a device closes when remote access goes off', async () => {
    const open = await upgrade();
    expect(open.status).toBe(101);
    remote.off();
    const ended = await Promise.race([
      open.closed.then(() => 'closed'),
      Bun.sleep(3000).then(() => 'open'),
    ]);
    open.end();
    expect(ended).toBe('closed');
    // The remote name is forgotten: the next upgrade is misdirected.
    const after = await upgrade();
    after.end();
    expect(after.status).toBe(421);
  });
});
