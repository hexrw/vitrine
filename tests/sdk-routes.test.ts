// Sessions through the Agent SDK on the terminal bridge's routes, with the fake daemon: what a new
// session runs in (the setting, the daemon, the permission mode, the folder's trust), what needs a
// terminal refused in words without asking the daemon for a screen, Send now, a queued message
// taken back, Continue and Compact, cards answered by the route, the list; then the command's flags and the reader of
// Claude Code's record of trusted folders. Nothing runs claude.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliError } from '../src/cli/args.ts';
import { askedKindOf, runsInside } from '../src/cli/session.ts';
import { SDK_NO_BYPASS } from '../src/core/agent/session-options.ts';
import { open } from '../src/core/db.ts';
import { folderTrusted } from '../src/core/folder-trust.ts';
import { createHosted, deleteHosted, type HostedRow, updateHosted } from '../src/core/hosted.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import {
  SDK_FEATURE,
  SDK_NO_TERMINAL,
  SDK_NOT_YET,
  SDK_SWITCH_FEATURE,
} from '../src/daemon/protocol.ts';
import { CONTINUE_PROMPT } from '../src/daemon/restart.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { NOW_NEEDS_SDK, QUEUE_NEEDS_SDK } from '../src/server/chat-routes.ts';
import { SdkSessions } from '../src/server/sdk-sessions.ts';
import { startKind, switchRefusal } from '../src/server/start-kind.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import { RESTART_FIRST, SDK_NOT_TRUSTED, SDK_OFF } from '../src/shared/start-options.ts';
import type { HostedSession, StartOptionsResponse } from '../src/shared/types.ts';
import { FAKE_WAITS, heldRequest, SdkDaemonFake } from './sdk-daemon-fake.ts';

// Its real path, as Claude Code records a folder (macOS links its temporary folder).
const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-sdk-routes-')));
const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const trusted = join(root, 'shop');
const strange = join(root, 'strange');
for (const folder of [trusted, strange, join(root, 'claude')]) {
  mkdirSync(folder, { recursive: true });
}
writeFileSync(
  join(root, 'claude', '.claude.json'),
  JSON.stringify({ projects: { [trusted]: { hasTrustDialogAccepted: true } } }),
);
const db = open();
const TOKEN = 'sdk-routes-token';
const SID = '22222222-2222-4333-8444-555555555555';
const daemon = new SdkDaemonFake(join(root, 'fake.sock'));
const chat = new ChatLive();
const OWN = [SDK_FEATURE, 'start-options'];
const bridge = new TerminalBridge({
  db,
  host: '127.0.0.1',
  socket: daemon.socket,
  token: () => TOKEN,
  boardToken: () => undefined,
  // This process asks as the owner's page does; owner-only.test.ts asks as a session.
  vaultFindSession: async () => null,
  chat,
  ownFeatures: OWN,
});
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  websocket: bridge.websocket,
  fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response(null, { status: 101 }),
});
const base = `http://127.0.0.1:${server.port}/api/hosted-sessions`;

interface Answer {
  status: number;
  body: Record<string, unknown> & { error?: string; session?: HostedSession };
}
async function ask(method: string, path: string, body?: unknown): Promise<Answer> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': TOKEN },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Answer['body'] };
}

/** The status and body of a terminal's WebSocket request that is refused. */
async function upgrade(id: string): Promise<string> {
  let said = '';
  let done = () => {};
  const over = new Promise<void>((resolve) => {
    done = resolve;
  });
  const host = `127.0.0.1:${server.port}`;
  const socket = await Bun.connect({
    hostname: '127.0.0.1',
    port: server.port ?? 0,
    socket: {
      data: (_s, chunk) => {
        said += new TextDecoder().decode(chunk);
        if (said.includes('}')) done();
      },
      close: () => done(),
    },
  });
  socket.write(
    [
      `GET /api/hosted-sessions/${id}/terminal?token=${TOKEN} HTTP/1.1`,
      `Host: ${host}`,
      `Origin: http://${host}`,
      'Connection: Upgrade',
      'Upgrade: websocket',
      'Sec-WebSocket-Version: 13',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
      '',
      '',
    ].join('\r\n'),
  );
  await Promise.race([over, Bun.sleep(3000)]);
  socket.end();
  return said;
}

let row: HostedRow;
let terminal: HostedRow;
const created = () => daemon.calls('create').at(-1)?.params;

beforeEach(() => {
  resetSettings(db, null);
  daemon.features = ['wake-queue', 'model', 'start-options', SDK_FEATURE, SDK_SWITCH_FEATURE];
  daemon.unknown.clear();
  daemon.refuses.clear();
  daemon.answers.length = 0;
  daemon.sessions.clear();
  if (row) deleteHosted(db, row.id);
  if (terminal) deleteHosted(db, terminal.id);
  const made = createHosted(db, {
    cwd: trusted,
    claudeSessionId: SID,
    state: 'running',
    origin: 'new',
  });
  row = updateHosted(db, made.id, { backing: 'chat' }) ?? made;
  terminal = createHosted(db, { cwd: trusted, state: 'running', origin: 'new' });
  daemon.add(row);
  daemon.add(terminal);
  daemon.asked.length = 0;
});

afterAll(() => {
  chat.close();
  bridge.close();
  server.stop(true);
  daemon.stop();
  for (const [key, value] of [
    ['VITRINE_HOME', before.home],
    ['CLAUDE_CONFIG_DIR', before.claude],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

describe('what a new session runs in', () => {
  const create = (body: Record<string, unknown>) => ask('POST', '', { cwd: trusted, ...body });

  test('the Agent SDK when asked and possible, passed to the daemon', async () => {
    setSettings(db, { sdkSessions: true });
    const { status, body } = await create({ backing: 'chat', prompt: 'Fix the total' });
    expect(status).toBe(201);
    expect(created()).toMatchObject({ backing: 'chat', cwd: trusted, prompt: 'Fix the total' });
    expect(body.session?.backing).toBe('chat');
  });

  test('the start options’ answer says beforehand why not in a folder, in the refusal’s words', async () => {
    const why = async (query: string) => {
      const res = await fetch(`${base}/start-options${query}`, {
        headers: { 'X-Vitrine-Token': TOKEN },
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as StartOptionsResponse).sdk?.folderWhy;
    };
    const at = (cwd: string) => `?cwd=${encodeURIComponent(cwd)}`;
    // The setting off: that is the reason (`why`), and no folder is looked at.
    expect(await why(at(strange))).toBeUndefined();
    setSettings(db, { sdkSessions: true });
    expect(await why(at(strange))).toBe(SDK_NOT_TRUSTED);
    expect(await why(at(trusted))).toBeUndefined();
    expect(await why('')).toBeUndefined();
    // Not there, or no full path: the daemon's to refuse, as at a start.
    expect(await why(at(`${strange}-gone`))).toBeUndefined();
    expect(await why(at('shop'))).toBeUndefined();
  });

  test('refused in words, and the daemon starts nothing', async () => {
    const refused = async (body: Record<string, unknown>) => {
      const { status, body: said } = await create({ backing: 'chat', ...body });
      return [status, said.error];
    };
    expect(await refused({})).toEqual([409, SDK_OFF]);
    setSettings(db, { sdkSessions: true });
    expect(await refused({ startOptions: { permissionMode: 'bypassPermissions' } })).toEqual([
      409,
      SDK_NO_BYPASS,
    ]);
    expect(await refused({ cwd: strange })).toEqual([409, SDK_NOT_TRUSTED]);
    daemon.features = ['start-options'];
    expect(await refused({})).toEqual([409, RESTART_FIRST]);
    expect(daemon.calls('create')).toEqual([]);
    expect((await create({ backing: 'cloud' })).status).toBe(400);
  });

  test('the setting’s kind when none is asked for; a terminal where the SDK cannot run', async () => {
    setSettings(db, { startBacking: 'chat' });
    const kind = async (body: Record<string, unknown> = {}) => {
      expect((await create(body)).status).toBe(201);
      return created()?.backing ?? 'terminal';
    };
    expect(await kind()).toBe('terminal');
    setSettings(db, { sdkSessions: true });
    expect(await kind()).toBe('chat');
    expect(await kind({ backing: 'terminal' })).toBe('terminal');
    expect(await kind({ cwd: strange })).toBe('terminal');
    expect(await kind({ startOptions: { permissionMode: 'bypassPermissions' } })).toBe('terminal');
    daemon.features = ['start-options'];
    expect(await kind()).toBe('terminal');
  });

  test('a build that cannot run the kind says so; the daemon is not asked while it is off', async () => {
    let asked = 0;
    const input = {
      asked: 'chat',
      cwd: trusted,
      options: {},
      hello: async () => {
        asked++;
        return { features: [SDK_FEATURE] };
      },
    } as const;
    expect((await startKind({ ...input, settings: {}, own: OWN })).refused).toBe(SDK_OFF);
    expect(asked).toBe(0);
    const settings = { sdkSessions: true };
    expect((await startKind({ ...input, settings, own: [] })).refused).toBe(SDK_NOT_YET);
    // A folder that is not there is the daemon's to refuse.
    const gone = join(root, 'gone');
    expect(await startKind({ ...input, cwd: gone, settings, own: OWN })).toEqual({
      backing: 'chat',
      refused: null,
    });
  });
});

describe('what needs a terminal', () => {
  test('the terminal’s WebSocket is refused in words', async () => {
    const said = await upgrade(row.id);
    expect(said).toStartWith('HTTP/1.1 409');
    expect(said).toContain(SDK_NO_TERMINAL);
  });

  test('no screen and no box is read: each answers that there is none', async () => {
    const id = row.id;
    expect((await ask('GET', `/${id}/chat/screen`)).body.dialog).toBeNull();
    expect((await ask('GET', `/${id}/chat/draft`)).body).toEqual({ draft: null });
    expect((await ask('POST', `/${id}/chat/draft/take`)).body).toEqual({
      draft: null,
      cleared: true,
    });
    expect((await ask('POST', `/${id}/chat/prompt`, { text: 'Go on' })).status).toBe(200);
    expect(daemon.calls('read')).toEqual([]);
    expect(daemon.calls('prompt')).toHaveLength(1);
  });

  test('a stop interrupts it by a lone Esc', async () => {
    expect((await ask('POST', `/${row.id}/chat/stop`)).status).toBe(200);
    expect(daemon.calls('send')[0]?.params).toEqual({ id: row.id, data: '\x1b' });
  });
});

describe('its life cycle, with no screen asked for', () => {
  test('cut off by a forced restart: marked, and Continue goes in as a message', async () => {
    const at = Date.now();
    const cut = { startedAt: at, restartResumedAt: at, cutBusy: 1, promptedAt: at - 1000 };
    const marked = updateHosted(db, row.id, cut) ?? row;
    daemon.add(marked);
    const { body } = await ask('GET', '');
    const listed = (body.sessions as HostedSession[]).find((s) => s.id === row.id);
    expect(listed).toMatchObject({ backing: 'chat', cutBusy: true, status: 'idle' });
    expect((await ask('POST', `/${row.id}/continue`)).status).toBe(200);
    expect(daemon.prompts(row.id)).toEqual([CONTINUE_PROMPT]);
    // A request still held is answered on its card, never by a prompt.
    daemon.hold(row.id, heldRequest({ requestId: 'req-1' }));
    const refused = await ask('POST', `/${row.id}/continue`);
    expect([refused.status, refused.body.error]).toEqual([409, FAKE_WAITS]);
    expect(daemon.screenCalls()).toEqual([]);
  });

  test('Compact from its menu: /compact with its focus while idle, refused in words otherwise', async () => {
    const compact = async () => {
      const { status, body } = await ask('POST', `/${row.id}/compact`, { focus: 'the cart' });
      return { status, error: body.error };
    };
    daemon.say(row.id, { turn: true });
    expect(await compact()).toMatchObject({
      status: 409,
      error: 'it is working: compact it once it is idle',
    });
    daemon.hold(row.id, heldRequest({ requestId: 'req-1' }));
    expect(await compact()).toMatchObject({
      status: 409,
      error: 'it waits on you: answer it first',
    });
    daemon.settle(row.id, 'req-1', 'answered');
    daemon.say(row.id, { turn: false });
    expect(daemon.calls('prompt')).toEqual([]);
    expect((await compact()).status).toBe(200);
    expect(daemon.prompts(row.id)).toEqual(['/compact the cart']);
    expect(daemon.screenCalls()).toEqual([]);
  });
});

describe('Send now and queued messages', () => {
  test('now: true interrupts the turn, once per press; a terminal refuses it', async () => {
    const body = { text: 'Stop and read this', now: true, sendId: 'press-1' };
    const { status, body: sent } = await ask('POST', `/${row.id}/chat/prompt`, body);
    expect([status, sent.uuid, sent.session?.id]).toEqual([200, 'uuid-made', row.id]);
    await ask('POST', `/${row.id}/chat/prompt`, body);
    expect(daemon.calls('sdkSend').map((a) => a.params)).toEqual([
      { id: row.id, content: [{ type: 'text', text: body.text }], priority: 'now' },
    ]);
    expect(daemon.calls('prompt')).toEqual([]);
    const refused = await ask('POST', `/${terminal.id}/chat/prompt`, { text: 'x', now: true });
    expect([refused.status, refused.body.error]).toEqual([409, NOW_NEEDS_SDK]);
    expect((await ask('POST', `/${row.id}/chat/prompt`, { text: 'x', now: 'yes' })).status).toBe(
      400,
    );
  });

  test('refused by the daemon, or by an older one, in words', async () => {
    daemon.refuses.set('sdkSend', 'The session could not start.');
    const send = async () => {
      const { status, body } = await ask('POST', `/${row.id}/chat/prompt`, {
        text: 'x',
        now: true,
      });
      return [status, body.error];
    };
    expect(await send()).toEqual([409, 'The session could not start.']);
    daemon.unknown.add('sdkSend');
    expect(await send()).toEqual([409, RESTART_FIRST]);
  });

  test('a queued message taken back, or not in the daemon’s words', async () => {
    const take = async (id: string) => {
      const { status, body } = await ask('DELETE', `/${id}/chat/queued/u-1`);
      return [status, body.error ?? body.withdrawn];
    };
    expect(await take(row.id)).toEqual([200, true]);
    expect(daemon.calls('sdkWithdraw')[0]?.params).toEqual({ id: row.id, uuid: 'u-1' });
    daemon.refuses.set('sdkWithdraw', 'Claude has read it already.');
    expect(await take(row.id)).toEqual([409, 'Claude has read it already.']);
    daemon.unknown.add('sdkWithdraw');
    expect(await take(row.id)).toEqual([409, RESTART_FIRST]);
    expect(await take(terminal.id)).toEqual([409, QUEUE_NEEDS_SDK]);
  });
});

test('a card answered by its route, by the SDK’s own id; refused, the words and the card', async () => {
  const keptFile = join(root, 'kept.json');
  const sessions = new SdkSessions({ db, chat, socket: daemon.socket, keptFile, followMs: 20 });
  sessions.start();
  try {
    const requestId = crypto.randomUUID();
    daemon.hold(row.id, heldRequest({ requestId }));
    for (let i = 0; i < 300 && chat.requests().length === 0; i++) await Bun.sleep(10);
    const path = `/chat/requests/${requestId}`;
    daemon.refuses.set('sdkAnswer', 'Claude Code is busy.');
    const refused = await ask('POST', path, { answer: { kind: 'allow' } });
    expect([refused.status, refused.body.error]).toEqual([409, 'Claude Code is busy.']);
    expect(chat.requests()).toHaveLength(1);
    expect((await ask('POST', `${path}/keep`)).body).toEqual({ kept: true });
    daemon.refuses.clear();
    const done = await ask('POST', path, { answer: { kind: 'deny', message: 'Not now.' } });
    expect(done.body).toMatchObject({ outcome: 'answered', ended: { id: requestId } });
    expect(daemon.answers).toHaveLength(1);
  } finally {
    sessions.close();
  }
});

test('the list says what the daemon knows of it; an older daemon’s row has none', async () => {
  daemon.say(row.id, { turn: true, pending: 0 });
  const listed = async (id: string) => {
    const { body } = await ask('GET', '');
    return (body.sessions as HostedSession[]).find((s) => s.id === id);
  };
  expect(await listed(row.id)).toMatchObject({ sdk: { turn: true, pending: 0 }, status: 'busy' });
  expect(await listed(terminal.id)).not.toHaveProperty('sdk');
});

describe('vitrine session new --sdk and --terminal', () => {
  const input = (...flags: string[]) => ({ flag: (name: string) => flags.includes(name) });

  test('neither: the setting says; one: that kind; both: refused', () => {
    expect(askedKindOf(input(), {})).toBeNull();
    expect(askedKindOf(input('sdk'), {})).toBe('chat');
    expect(askedKindOf(input('terminal'), {})).toBe('terminal');
    expect(() => askedKindOf(input('sdk', 'terminal'), {})).toThrow(CliError);
  });

  test('refused inside a Claude Code session, as the start options', () => {
    expect(() => askedKindOf(input('sdk'), { VITRINE_TERMINAL: 'h1' })).toThrow(CliError);
    expect(() => askedKindOf(input('terminal'), { CLAUDE_CODE_SESSION_ID: SID })).toThrow(CliError);
    expect(askedKindOf(input(), { VITRINE_TERMINAL: 'h1' })).toBeNull();
  });
});

describe('switching a session between the kinds', () => {
  const move = (id: string, to: unknown) => ask('POST', `/${id}/backing`, { to });
  const asked = () => daemon.calls('switchBacking').map((call) => call.params);

  test('passed to the daemon, and answered with the session as it is then', async () => {
    setSettings(db, { sdkSessions: true });
    const there = await move(terminal.id, 'chat');
    expect(there).toMatchObject({ status: 200, body: { session: { backing: 'chat' } } });
    const back = await move(row.id, 'terminal');
    expect(back).toMatchObject({ status: 200, body: { session: { backing: 'terminal' } } });
    expect(asked()).toEqual([
      { id: terminal.id, to: 'chat' },
      { id: row.id, to: 'terminal' },
    ]);
  });

  test('refused before the daemon is asked: the setting, an older daemon, the trust, the kind', async () => {
    const refused = async (id: string, to: unknown, status: number, error: string) =>
      expect(await move(id, to)).toMatchObject({ status, body: { error } });
    await refused(terminal.id, 'chat', 409, SDK_OFF);
    setSettings(db, { sdkSessions: true });
    await refused(row.id, 'screen', 400, 'to: terminal or chat');
    updateHosted(db, terminal.id, { cwd: strange });
    await refused(terminal.id, 'chat', 409, SDK_NOT_TRUSTED);
    daemon.features = ['wake-queue', 'model', 'start-options', SDK_FEATURE];
    await refused(row.id, 'terminal', 409, RESTART_FIRST);
    expect(asked()).toEqual([]);
    expect((await move('nobody-here', 'chat')).status).toBe(404);
  });

  test('back to a terminal goes with the setting off: the way out once it is', async () => {
    setSettings(db, { sdkSessions: false });
    expect(await move(row.id, 'terminal')).toMatchObject({
      status: 200,
      body: { session: { backing: 'terminal' } },
    });
    const input = {
      cwd: trusted,
      settings: {},
      hello: async () => ({ features: [SDK_SWITCH_FEATURE] }),
    };
    expect(await switchRefusal({ ...input, to: 'terminal' })).toBeNull();
    expect(await switchRefusal({ ...input, to: 'chat' })).toBe(SDK_OFF);
  });

  test('a terminal needs no trust; the daemon’s own refusals pass through', async () => {
    setSettings(db, { sdkSessions: true });
    updateHosted(db, row.id, { cwd: strange });
    expect((await move(row.id, 'terminal')).status).toBe(200);
    daemon.refuses.set('switchBacking', 'Claude works in this session.');
    expect(await move(terminal.id, 'chat')).toMatchObject({
      status: 409,
      body: { error: 'Claude works in this session.' },
    });
    daemon.unknown.add('switchBacking');
    expect(await move(terminal.id, 'chat')).toMatchObject({
      status: 409,
      body: { error: RESTART_FIRST },
    });
  });

  test('the command knows the session it runs in, by either id', () => {
    const own = { id: 'h1', claudeSessionId: SID };
    expect(runsInside(own, { VITRINE_TERMINAL: 'h1' })).toBe(true);
    expect(runsInside(own, { CLAUDE_CODE_SESSION_ID: SID })).toBe(true);
    expect(runsInside(own, { VITRINE_TERMINAL: 'h2', CLAUDE_CODE_SESSION_ID: 'c-2' })).toBe(false);
    expect(runsInside({ id: 'h1', claudeSessionId: null }, {})).toBe(false);
  });
});

describe('Claude Code’s record of trusted folders', () => {
  const record = (name: string, content: string) => {
    const file = join(root, name);
    writeFileSync(file, content);
    return file;
  };

  const folder = (...parts: string[]) => {
    const path = join(root, ...parts);
    mkdirSync(path, { recursive: true });
    return path;
  };
  const trusts = (...paths: string[]) =>
    record(
      'some.json',
      JSON.stringify({
        projects: Object.fromEntries(paths.map((p) => [p, { hasTrustDialogAccepted: true }])),
      }),
    );

  test('outside a repository: the folder and those inside it, by its real path', () => {
    const inside = folder('shop', 'packages', 'web');
    const link = join(root, 'linked');
    symlinkSync(trusted, link);
    expect(folderTrusted(trusted)).toBe(true);
    expect(folderTrusted(inside)).toBe(true);
    expect(folderTrusted(link)).toBe(true);
    expect(folderTrusted(strange)).toBe(false);
    // A longer name is another folder, and a link inside a trusted one leads out of it.
    expect(folderTrusted(folder('shop-old'))).toBe(false);
    const out = join(trusted, 'out');
    symlinkSync(strange, out);
    expect(folderTrusted(out)).toBe(false);
    expect(folderTrusted(join(root, 'not-there'))).toBe(false);
  });

  test('in a repository: by its root, and never by a trusted folder around it', () => {
    const repo = folder('code', 'api');
    folder('code', 'api', '.git');
    const inside = folder('code', 'api', 'src');
    expect(folderTrusted(inside, trusts(repo))).toBe(true);
    expect(folderTrusted(repo, trusts(join(root, 'code')))).toBe(false);
    expect(folderTrusted(inside, trusts(join(root, 'code')))).toBe(false);
  });

  test('a worktree: by its main checkout, which must list it', () => {
    const repo = folder('code', 'web');
    const listed = folder('code', 'web', '.git', 'worktrees', 'fix');
    const worktree = folder('code', 'web-fix');
    writeFileSync(join(worktree, '.git'), `gitdir: ${listed}\n`);
    writeFileSync(join(listed, 'commondir'), '../..\n');
    writeFileSync(join(listed, 'gitdir'), `${join(worktree, '.git')}\n`);
    expect(folderTrusted(worktree, trusts(repo))).toBe(true);
    expect(folderTrusted(worktree, trusts(strange))).toBe(false);
    // A download whose own .git file names the trusted repository is not one of its worktrees.
    const forged = folder('code', 'download');
    writeFileSync(join(forged, '.git'), `gitdir: ${listed}\n`);
    expect(folderTrusted(forged, trusts(repo))).toBe(false);
    expect(folderTrusted(forged, trusts(forged))).toBe(true);
  });

  test('not trusted when asked and declined, not recorded, or the record cannot be read', () => {
    const entry = (value: unknown) =>
      record('one.json', JSON.stringify({ projects: { [strange]: value } }));
    expect(folderTrusted(strange, entry({ hasTrustDialogAccepted: false }))).toBe(false);
    expect(folderTrusted(strange, entry({ hasTrustDialogAccepted: 'yes' }))).toBe(false);
    expect(folderTrusted(strange, entry(null))).toBe(false);
    expect(folderTrusted(strange, record('broken.json', '{ "projects": '))).toBe(false);
    expect(folderTrusted(strange, record('empty.json', 'null'))).toBe(false);
    expect(folderTrusted(strange, join(root, 'no-such.json'))).toBe(false);
  });
});
