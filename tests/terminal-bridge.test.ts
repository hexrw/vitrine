// The web server's bridge to the session daemon: who may use it (loopback, Origin, proxy headers,
// the terminal token, a non-loopback bind), the REST endpoints and the WebSocket relay. A name
// that is not this server's in Host is the gate's, before the bridge (tests/gate.test.ts).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { getHosted } from '../src/core/hosted.ts';
import { call } from '../src/daemon/client.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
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
