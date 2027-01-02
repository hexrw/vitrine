// What the desktop app asks (src/server/desktop-routes.ts): the version, and whether the session
// daemon answers, against a daemon that is not there, one that answers and one that says nothing;
// what waits on the owner, by the pages' own rule, with what each session asks in one line, and
// what is at work; the shortcut chosen for the panel; and who hears none of that. Then what its
// notifications need: the request a prompt is answered by and whether one may answer it, who rests,
// the settings; the answer a notification's button gives, by the path a card's takes; and that only
// a caller on this computer says anything. And a session's folder, which the app opens, with its
// proof (src/server/desktop-key.ts).
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import packageJson from '../package.json' with { type: 'json' };
import { open } from '../src/core/db.ts';
import { wholeOf } from '../src/core/desktop.ts';
import { createHosted, toHosted } from '../src/core/hosted.ts';
import { createRecord } from '../src/core/records.ts';
import { createRoutine, type NewRoutine } from '../src/core/routines.ts';
import * as t from '../src/core/schema.ts';
import {
  getSettings,
  parseSettingsPatch,
  resetSettings,
  setSettings,
} from '../src/core/settings.ts';
import { ensureSession, listSessions } from '../src/core/store.ts';
import { automationWaiting, todoCounts } from '../src/core/todo.ts';
import { FrameReader, jsonFrame, parseMessage } from '../src/daemon/protocol.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { desktopKey, proofOf } from '../src/server/desktop-key.ts';
import { desktopRoutes } from '../src/server/desktop-routes.ts';
import { SystemNotices } from '../src/server/notices.ts';
import { needsYou } from '../src/shared/needs-you.ts';
import type { DesktopStatusResponse, HostedSession } from '../src/shared/types.ts';
import { asApp } from './desktop-proof.ts';

const dir = mkdtempSync(join(tmpdir(), 'vd-'));
process.env.VITRINE_HOME = join(dir, 'data');
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const chat = new ChatLive();
afterAll(() => chat.close());
/** What the app said of its notifications, in order. */
const leases: boolean[] = [];
/** After how many words it said that it quits. */
const closings: number[] = [];
// As the server gives it: a caller on this computer (peerOf in src/server/gate.ts).
const env = { requestIP: () => ({ address: '127.0.0.1' }) };
const appOn = (socket: string, notices?: SystemNotices) => {
  const app = new Hono();
  desktopRoutes(app, db, {
    live: chat,
    notices,
    lease: {
      take: (notifying) => void leases.push(notifying),
      closed: () => void closings.push(leases.length),
    },
    socket,
  });
  return app;
};

const ask = async (socket: string, headers: Record<string, string> = {}) => {
  const path = '/api/desktop/status';
  const all = { ...asApp('GET', path), ...headers };
  const res = await appOn(socket).request(path, { headers: all }, env);
  expect(res.status).toBe(200);
  return (await res.json()) as DesktopStatusResponse;
};

const NOTHING = {
  count: 0,
  asking: [],
  working: { total: 0, sessions: [] },
  resting: [],
  panelShortcut: null,
  captureShortcut: 'Ctrl+Option+N',
  openAtLogin: false,
  notify: { on: true, answers: true, hide: false },
  work: 0,
  saved: null,
};

/** A daemon on a socket of its own, with these sessions; null: it says nothing. */
const daemon = (name: string, sessions: HostedSession[] | null) => {
  const socket = join(dir, name);
  const asked: string[] = [];
  const listener = Bun.listen<{ reader: FrameReader }>({
    unix: socket,
    socket: {
      open: (conn) => {
        conn.data = { reader: new FrameReader() };
      },
      data: (conn, chunk) => {
        for (const frame of conn.data.reader.push(new Uint8Array(chunk))) {
          const message = parseMessage(frame.payload);
          if (message?.t !== 'call') continue;
          asked.push(String(message.method));
          if (sessions)
            conn.write(
              jsonFrame({ t: 'result', id: Number(message.id), ok: true, value: sessions }),
            );
        }
      },
    },
  });
  return { socket, asked, stop: () => listener.stop(true) };
};

describe('GET /api/desktop/status', () => {
  test('no daemon: the version, and that it is down', async () => {
    expect(await ask(join(dir, 'none.sock'))).toEqual({
      version: packageJson.version,
      daemon: false,
      ...NOTHING,
    });
  });

  test('a daemon that answers is asked for its sessions and nothing else', async () => {
    const d = daemon('up.sock', []);
    try {
      expect(await ask(d.socket)).toEqual({
        version: packageJson.version,
        daemon: true,
        ...NOTHING,
      });
      expect(d.asked).toEqual(['list']);
    } finally {
      d.stop();
    }
  });

  test('a daemon that says nothing counts as down, within the two seconds the app waits', async () => {
    const d = daemon('mute.sock', null);
    try {
      const from = performance.now();
      expect((await ask(d.socket)).daemon).toBe(false);
      expect(performance.now() - from).toBeLessThan(1800);
    } finally {
      d.stop();
    }
  });
});

describe('what waits and what works', () => {
  const NONE = join(dir, 'none.sock');
  const set = (id: string, fields: Partial<typeof t.sessions.$inferInsert>) => {
    ensureSession(db, id, { cwd: '/srv/shop', name: `Claude names ${id}` });
    db.update(t.sessions).set(fields).where(eq(t.sessions.id, id)).run();
  };
  /** A tool call its transcript shows without a result, which a waiting session waits on. */
  const calls = (id: string, tool: string, action: string) =>
    db
      .insert(t.transcripts)
      .values({
        path: join(dir, `${id}.jsonl`),
        sessionId: id,
        state: JSON.stringify({ calls: [[`call-${id}`, tool, 5, action]] }),
      })
      .run();

  beforeEach(() => {
    db.delete(t.transcripts).run();
    db.delete(t.workRecords).run();
    db.delete(t.hostedSessions).run();
    db.delete(t.routines).run();
    db.delete(t.sessions).run();
  });

  test('each asking session with what it asks, the newest wait first, and the pages’ count', async () => {
    set('older', { status: 'waiting', statusAt: 1000, waitingFor: 'permission prompt' });
    calls('older', 'Bash', `rm -r build && make all ${'very '.repeat(30)}long`);
    set('newer', { status: 'waiting', statusAt: 2000, waitingFor: 'input needed' });
    set('gone', { status: 'waiting', statusAt: 3000, archived: 1 });
    set('left', { status: 'idle' });
    createRecord(db, 'left', { kind: 'question', text: 'Blue or green?' }, 'agent');
    const hosted = createHosted(db, {
      cwd: '/srv/shop',
      title: 'Ship the parser',
      state: 'running',
      origin: 'new',
      claudeSessionId: 'newer',
    });
    const said = await ask(NONE);
    expect(said.asking?.map((a) => [a.id, a.hostedId, a.title, a.kind, a.since])).toEqual([
      ['newer', hosted.id, 'Ship the parser', 'input', 2000],
      ['older', null, 'Claude names older', 'permission', 1000],
    ]);
    const line = said.asking?.[1]?.text ?? '';
    expect(line).toStartWith('Bash: rm -r build && make all very');
    expect(line.length).toBeLessThanOrEqual(80);
    // Two ask, one left a question: what the pages count from the board's cards.
    expect(said.count).toBe(3);
    expect(said.count).toBe(needsYou(listSessions(db), []).count);
    // A proposed routine waits on the owner too.
    const proposal: NewRoutine = {
      name: 'Morning brief',
      action: 'start',
      prompt: 'Read the open pull requests.',
      cwd: '/srv/shop',
      when: { kind: 'demand' },
      createdBy: 'session',
      createdByRef: 'left',
      createdVia: 'command',
      state: 'proposed',
    };
    createRoutine(db, proposal);
    expect(automationWaiting(db)).toHaveLength(1);
    const all = (await ask(NONE)).count;
    expect(all).toBe(4);
    expect(all).toBe(needsYou(listSessions(db), [], todoCounts(db)).count);
  });

  test('a session that asks on its own screen counts, by the daemon’s word', async () => {
    const row = createHosted(db, {
      cwd: '/srv/shop',
      title: 'shop',
      state: 'running',
      origin: 'new',
    });
    const d = daemon('trust.sock', [toHosted(row, { dialog: 'trust' })]);
    try {
      const said = await ask(d.socket);
      expect(said.count).toBe(1);
      expect(said.asking?.[0]).toMatchObject({
        id: row.id,
        hostedId: row.id,
        title: 'shop',
        kind: 'dialog',
        text: 'Asks to trust this folder',
      });
    } finally {
      d.stop();
    }
  });

  test('ten at work are named, the latest active first, and all are counted', async () => {
    for (let n = 1; n <= 12; n++) set(`busy-${n}`, { status: 'busy', updatedAt: n });
    set('hidden', { status: 'busy', updatedAt: 99, archived: 1 });
    const { working, count } = await ask(NONE);
    expect(working?.total).toBe(12);
    expect(working?.sessions).toHaveLength(10);
    expect(working?.sessions[0]?.id).toBe('busy-12');
    expect(count).toBe(0);
  });

  test('since when each works, and the running sessions of Vitrine that rest', async () => {
    set('busy', { status: 'busy', statusAt: 4000 });
    const hosted = (claudeSessionId: string, live: Parameters<typeof toHosted>[1]) =>
      toHosted(
        createHosted(db, {
          cwd: '/srv/shop',
          title: claudeSessionId,
          state: 'running',
          origin: 'new',
          claudeSessionId,
        }),
        live,
      );
    const d = daemon('rests.sock', [
      hosted('busy', { status: 'busy' }),
      hosted('done', { status: 'idle' }),
      { ...hosted('ended', { status: 'idle' }), state: 'exited' },
    ]);
    try {
      const said = await ask(d.socket);
      expect(said.working?.sessions.map((s) => [s.id, s.since])).toEqual([['busy', 4000]]);
      expect(said.resting).toEqual(['done']);
    } finally {
      d.stop();
    }
  });

  test('the shortcut for the panel, as the setting spells it; null while it is the default', async () => {
    setSettings(db, parseSettingsPatch({ panelShortcut: 'ctrl+alt+k' }));
    expect((await ask(NONE)).panelShortcut).toBe('Ctrl+Option+K');
    resetSettings(db, ['panelShortcut']);
    expect((await ask(NONE)).panelShortcut).toBeNull();
  });

  test('a caller from outside hears the version and the daemon only', async () => {
    set('older', { status: 'waiting', statusAt: 1000 });
    const said = await ask(NONE, { 'X-Forwarded-For': '100.64.0.9' });
    expect(said).toEqual({ version: packageJson.version, daemon: false });
  });
});

const HOME = process.env.HOME || homedir();
/** A file no rule keeps for a person: in the home folder, with nothing secret about it. */
const CART = join(HOME, 'shop/cart.ts');
/** A permission Claude Code's hook holds, as `chat` keeps it. */
const hold = (tool: string, input: object, session = 'asks') => {
  const reply = chat.hook('PermissionRequest', {
    session_id: session,
    hook_event_name: 'PermissionRequest',
    tool_name: tool,
    tool_input: input,
  });
  const request = chat.state(session).request;
  if (!request) throw new Error('not held');
  return { reply, request };
};

describe('what a notification may answer', () => {
  const whole = (tool: string, input: object) =>
    wholeOf(hold(tool, input).request, getSettings(db));

  test('a command, an address or a file to read, there in full on one short line', () => {
    const command = `echo ${'a'.repeat(115)}`;
    expect(command).toHaveLength(120);
    expect(whole('Bash', { command: 'npm test', description: 'Runs the tests' })).toBe('npm test');
    expect(whole('Bash', { command })).toBe(command);
    expect(whole('WebFetch', { url: 'https://example.com/a', prompt: 'What is it?' })).toBe(
      'https://example.com/a',
    );
    expect(whole('Read', { file_path: CART })).toBe(CART);
  });

  test.each<[string, string, object]>([
    ['longer than a notification shows', 'Bash', { command: `echo ${'a'.repeat(116)}` }],
    ['two lines', 'Bash', { command: 'npm test\nnpm publish' }],
    ['text that turns around', 'Bash', { command: 'echo \u202Etxt.exe' }],
    ['text of no width', 'Bash', { command: 'echo a\u200Bb' }],
    ['letters that draw nothing', 'Bash', { command: 'echo a\u3164b' }],
    ['spaces that one line would fold', 'Bash', { command: 'echo a   b' }],
    [
      'a secret left out of it',
      'Bash',
      { command: 'curl -H "Authorization: Bearer abcdefghijklmnop1234"' },
    ],
    ['outside the sandbox', 'Bash', { command: 'npm test', dangerouslyDisableSandbox: true }],
    ['in the background', 'Bash', { command: 'npm test', run_in_background: true }],
    ['what cannot be taken back', 'Bash', { command: 'rm -rf build' }],
    ['a file that holds a login', 'Read', { file_path: join(HOME, '.ssh/id_ed25519') }],
    // What these change is not in the line shown.
    ['an edit', 'Edit', { file_path: CART, old_string: 'a', new_string: 'b' }],
    [
      'several edits',
      'MultiEdit',
      { file_path: CART, edits: [{ old_string: 'a', new_string: '' }] },
    ],
    ['a file written', 'Write', { file_path: CART, content: 'x' }],
    ['a notebook’s cell', 'NotebookEdit', { notebook_path: `${CART}.ipynb`, new_source: 'x' }],
    ['a tool not known here', 'mcp__shop__order', { item: 'bread', count: 3 }],
    ['one that is given a file', 'mcp__shop__save', { file_path: CART }],
    ['a plan', 'ExitPlanMode', { plan: 'Bake' }],
  ])('not %s', (_what, tool, input) => {
    // With accepting prompts by itself off, as here, nothing marks the request itself.
    expect(getSettings(db).autoAccept).toBe('nothing');
    const { request } = hold(tool, input);
    expect(request.autoNever).toBeUndefined();
    expect(wholeOf(request, getSettings(db))).toBeNull();
  });

  test('not what the Agent SDK marks, nor what the owner’s own list or settings keep', () => {
    const { request } = hold('Bash', { command: 'npm publish' });
    const settings = getSettings(db);
    expect(wholeOf(request, settings)).toBe('npm publish');
    expect(wholeOf({ ...request, defaultToNo: true }, settings)).toBeNull();
    expect(wholeOf({ ...request, autoNever: 'publishes' }, settings)).toBeNull();
    expect(wholeOf({ ...request, blockedPath: '/srv/other' }, settings)).toBeNull();
    expect(wholeOf(request, { ...settings, autoAcceptNever: ['publish'] })).toBeNull();
    expect(wholeOf(request, { ...settings, notificationAnswers: false })).toBeNull();
    expect(wholeOf(request, { ...settings, notificationsHide: true })).toBeNull();
    expect(wholeOf(request, { ...settings, systemNotifications: false })).toBeNull();
    expect(wholeOf(request, { ...settings, desktopNotifications: false })).toBeNull();
  });
});

describe('what the app says', () => {
  const NONE = join(dir, 'none.sock');
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const said = JSON.stringify(body);
    const all = { ...asApp('POST', path, said), ...headers };
    const res = await appOn(NONE).request(path, { method: 'POST', headers: all, body: said }, env);
    return [res.status, await res.json().catch(() => null)] as const;
  };

  test('its settings, and the request of a session that asks, whole when it may be answered', async () => {
    db.delete(t.sessions).run();
    ensureSession(db, 'asks', { cwd: '/srv/shop', name: 'Asks' });
    db.update(t.sessions).set({ status: 'waiting' }).where(eq(t.sessions.id, 'asks')).run();
    const { request } = hold('Bash', { command: 'npm test' });
    const said = { id: request.id, kind: 'permission', tool: 'Bash' } as const;
    expect((await ask(NONE)).asking?.[0]?.request).toEqual({ ...said, whole: 'npm test' });
    setSettings(db, parseSettingsPatch({ notificationAnswers: false, notificationsHide: true }));
    const now = await ask(NONE);
    expect(now.notify).toEqual({ on: true, answers: false, hide: true });
    expect(now.asking?.[0]?.request).toEqual({ ...said, whole: null });
    setSettings(db, parseSettingsPatch({ systemNotifications: false }));
    expect((await ask(NONE)).notify?.on).toBe(false);
    resetSettings(db, null);
  });

  test('an answer reaches the held request as one given on its card, once', async () => {
    const { reply, request } = hold('Bash', { command: 'npm test' });
    const answer = { request: request.id, answer: 'allow', whole: 'npm test' };
    const [status, body] = await post('/api/desktop/answer', answer);
    expect(status).toBe(200);
    expect(body).toMatchObject({ outcome: 'answered', ended: { how: 'answered' } });
    expect(await reply).toEqual({
      hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
    });
    expect((await post('/api/desktop/answer', answer))[0]).toBe(409);
  });

  test('Deny denies', async () => {
    const { reply, request } = hold('Bash', { command: 'npm test' });
    await post('/api/desktop/answer', { request: request.id, answer: 'deny', whole: 'npm test' });
    expect(await reply).toMatchObject({ hookSpecificOutput: { decision: { behavior: 'deny' } } });
  });

  test('409 when it asks something else than was shown, or what no notification may answer', async () => {
    const { request } = hold('Bash', { command: 'npm publish' });
    const answer = { request: request.id, answer: 'allow', whole: 'npm test' };
    expect((await post('/api/desktop/answer', answer))[0]).toBe(409);
    expect(chat.state('asks').request?.id).toBe(request.id);
    const deletes = hold('Bash', { command: 'rm -rf build' }).request;
    const sure = { request: deletes.id, answer: 'allow', whole: 'rm -rf build' };
    expect((await post('/api/desktop/answer', sure))[0]).toBe(409);
    expect(chat.state('asks').request?.id).toBe(deletes.id);
  });

  test('a press on a notification the server made reaches the held request the same way, once', async () => {
    db.delete(t.sessions).run();
    let hosted: HostedSession[] = [];
    const notices = new SystemNotices({
      db,
      hosted: async () => hosted,
      live: chat,
      lease: { app: () => 'rich', toldElsewhere: () => false },
      pages: () => 0,
      offer: () => {},
      send: async () => true,
    });
    await notices.look();
    ensureSession(db, 'asks', { cwd: '/srv/shop', name: 'Asks' });
    db.update(t.sessions).set({ status: 'waiting' }).where(eq(t.sessions.id, 'asks')).run();
    const one = createHosted(db, {
      cwd: '/srv/shop',
      claudeSessionId: 'asks',
      origin: 'new',
      state: 'running',
    });
    hosted = [{ ...toHosted(one), status: 'waiting' }];
    const { reply } = hold('Bash', { command: 'npm test' });
    await notices.look();
    const [made] = notices.forApp().show;
    expect(made).toMatchObject({ kind: 'permission', body: 'Bash: npm test' });
    const path = `/api/desktop/notices/${encodeURIComponent(made?.id ?? '')}/press`;
    const press = async (said: object, signed = true) => {
      const body = JSON.stringify(said);
      const headers = signed ? asApp('POST', path, body) : {};
      return (await appOn(NONE, notices).request(path, { method: 'POST', headers, body }, env))
        .status;
    };
    const allow = { action: 'allow', text: null, shows: made?.shows };
    // Without the app's proof the request goes on waiting, and so it does for other words.
    expect(await press(allow, false)).toBe(403);
    for (const shows of [null, '', 'other', 1]) expect(await press({ ...allow, shows })).toBe(409);
    expect(chat.state('asks').request).not.toBeNull();
    expect(await press(allow)).toBe(204);
    expect(await reply).toEqual({
      hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
    });
    expect(await press(allow)).toBe(409);
  });

  test('an app that does not say what was shown is answered for by the notification’s id', async () => {
    const pressed: unknown[][] = [];
    const notices = {
      press: async (...said: unknown[]) => {
        pressed.push(said);
        return 'done';
      },
    } as unknown as SystemNotices;
    const path = '/api/desktop/notices/n1/press';
    const body = '{"action":"allow","text":null}';
    const headers = asApp('POST', path, body);
    const said = await appOn(NONE, notices).request(path, { method: 'POST', headers, body }, env);
    expect(said.status).toBe(204);
    expect(pressed).toEqual([['n1', 'allow', null, undefined]]);
  });

  test('that it notifies, in a word', async () => {
    leases.length = 0;
    expect((await post('/api/desktop/lease', { notifying: true }))[0]).toBe(204);
    expect((await post('/api/desktop/lease', { notifying: false }))[0]).toBe(204);
    expect((await post('/api/desktop/lease', { notifying: 'yes' }))[0]).toBe(400);
    expect(leases).toEqual([true, false]);
  });

  test('nothing by an answer of another shape, or from outside', async () => {
    const { request } = hold('Bash', { command: 'npm test' });
    const answer = { request: request.id, answer: 'allow', whole: 'npm test' };
    for (const given of [
      { ...answer, answer: 'always' },
      { ...answer, whole: null },
      'allow',
      null,
    ]) {
      expect((await post('/api/desktop/answer', given))[0]).toBe(400);
    }
    leases.length = 0;
    const outside = { 'X-Forwarded-For': '100.64.0.9' };
    expect((await post('/api/desktop/answer', answer, outside))[0]).toBe(403);
    expect((await post('/api/desktop/lease', { notifying: true }, outside))[0]).toBe(403);
    expect(leases).toEqual([]);
    expect(chat.state('asks').request?.id).toBe(request.id);
  });
});

describe('the folder the app opens for the person', () => {
  const NONCE = 'a1'.repeat(16);
  const folder = (id: string, headers: Record<string, string> = { 'X-Vitrine-Nonce': NONCE }) =>
    appOn(join(dir, 'none.sock')).request(`/api/desktop/sessions/${id}/folder`, { headers }, env);

  test('a session’s, by either id, with the programs chosen and a proof over all of it', async () => {
    const hosted = createHosted(db, {
      cwd: '/Users/me/my "shop"',
      state: 'sleeping',
      origin: 'new',
    });
    ensureSession(db, 'opens-1', { cwd: '/Users/me/other' });
    setSettings(db, parseSettingsPatch({ editorProgram: 'zed' }));
    for (const [id, cwd] of [
      [hosted.id, '/Users/me/my "shop"'],
      ['opens-1', '/Users/me/other'],
    ] as const) {
      const res = await folder(id);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(JSON.parse(body)).toEqual({ folder: cwd, editor: 'zed', terminal: 'auto' });
      const key = readFileSync(join(dir, 'data', 'desktop', 'key'), 'utf8').trim();
      const path = `/api/desktop/sessions/${id}/folder`;
      const proof = new Bun.CryptoHasher('sha256', Buffer.from(key, 'hex'));
      proof.update(`${NONCE}\n${path}\n${body}`);
      expect(res.headers.get('X-Vitrine-Proof')).toBe(proof.digest('hex'));
    }
    resetSettings(db, ['editorProgram']);
  });

  test('with a key for this account alone, kept, and made again when it is none', () => {
    const file = join(dir, 'data', 'desktop', 'key');
    const key = desktopKey();
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(desktopKey()).toBe(key);
    writeFileSync(file, 'cut sho');
    const next = desktopKey();
    expect(next).toMatch(/^[0-9a-f]{64}$/);
    expect(next).not.toBe(key);
  });

  test('whether to start at login, in the status and with a proof', async () => {
    const login = () =>
      appOn(join(dir, 'none.sock')).request(
        '/api/desktop/login',
        { headers: { 'X-Vitrine-Nonce': NONCE } },
        env,
      );
    expect(await (await login()).json()).toEqual({ open: false });
    setSettings(db, parseSettingsPatch({ openAtLogin: true }));
    const res = await login();
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ open: true });
    expect(res.headers.get('X-Vitrine-Proof')).toBe(
      proofOf(desktopKey(), NONCE, '/api/desktop/login', body),
    );
    expect((await ask(join(dir, 'none.sock'))).openAtLogin).toBe(true);
    resetSettings(db, ['openAtLogin']);
  });

  test('none for a session that is not there, without a nonce, or from outside', async () => {
    expect((await folder('nobody')).status).toBe(404);
    expect((await folder('opens-1', {})).status).toBe(400);
    expect((await folder('opens-1', { 'X-Vitrine-Nonce': 'short' })).status).toBe(400);
    const outside = { 'X-Vitrine-Nonce': NONCE, 'X-Forwarded-For': '100.64.0.9' };
    const refused = await folder('opens-1', outside);
    expect(refused.status).toBe(403);
    expect(await refused.text()).not.toContain('/Users/me/other');
  });
});
