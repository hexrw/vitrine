// The server's part of start options (src/server/terminals.ts, src/shared/start-options.ts):
// what the create route passes on, the defaults it fills in, a daemon too old to apply them, a
// caller away from the Mac, and the endpoint the dialog and Settings read. A fake daemon on a
// socket answers hello and create and records what reached it; nothing runs claude.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import {
  type CreateParams,
  FRAME_JSON,
  FrameReader,
  jsonFrame,
  parseMessage,
  SDK_FEATURE,
  START_OPTIONS_FEATURE,
} from '../src/daemon/protocol.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import { RESTART_FIRST, SDK_OFF } from '../src/shared/start-options.ts';
import type { HostedStartOptions, StartOptionsResponse } from '../src/shared/types.ts';

const root = mkdtempSync(join(tmpdir(), 'vitrine-start-options-'));
process.env.VITRINE_HOME = join(root, 'data');
const db = open();
const TOKEN = 'start-options-token';
const BOARD = 'start-options-board';
const work = join(root, 'work');
mkdirSync(work, { recursive: true });
// A Claude folder of its own, which trusts `work`: a start through the Agent SDK reads that.
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
mkdirSync(join(root, 'claude'));
writeFileSync(
  join(root, 'claude', '.claude.json'),
  JSON.stringify({ projects: { [realpathSync(work)]: { hasTrustDialogAccepted: true } } }),
);

let features: string[] = [];
let created: CreateParams[] = [];

const socket = join(root, 'fake.sock');
const daemon = Bun.listen<{ reader: FrameReader }>({
  unix: socket,
  socket: {
    open(s) {
      s.data = { reader: new FrameReader() };
    },
    data(s, chunk) {
      for (const frame of s.data.reader.push(chunk)) {
        if (frame.type !== FRAME_JSON) continue;
        const message = parseMessage(frame.payload);
        if (message?.t !== 'call') continue;
        const id = message.id as number;
        if (message.method === 'hello') {
          const value = { protocol: 1, pid: 1, startedAt: 0, socket, running: 0, sessions: 0 };
          s.write(jsonFrame({ t: 'result', id, ok: true, value: { ...value, features } }));
        } else if (message.method === 'create') {
          const params = message.params as CreateParams;
          created.push(params);
          const value = {
            id: `fx-${created.length}`,
            title: params.title ?? 'fx',
            cwd: params.cwd,
            claudeSessionId: null,
            backing: 'terminal',
            state: 'running',
            position: 0,
            origin: 'new',
            originRef: null,
            pid: 4242,
            exitCode: null,
            cols: 80,
            rows: 24,
            createdAt: 1,
            updatedAt: 1,
            startedAt: 1,
            exitedAt: null,
            lastAttachedAt: null,
            status: null,
            waitingFor: null,
            viewers: 0,
            startOptions: params.startOptions ?? null,
          };
          s.write(jsonFrame({ t: 'result', id, ok: true, value }));
        } else {
          s.write(
            jsonFrame({ t: 'result', id, ok: false, error: `unknown method ${message.method}` }),
          );
        }
      }
    },
  },
});

const bridge = new TerminalBridge({
  db,
  host: '127.0.0.1',
  socket,
  token: () => TOKEN,
  boardToken: () => BOARD,
  vaultFindSession: async () => null,
});
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  websocket: bridge.websocket,
  fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response(null, { status: 101 }),
});
const base = `http://127.0.0.1:${server.port}/api/hosted-sessions`;

/** A create as the page sends it; `away`: through a proxy with the board token (not the Mac). */
async function create(body: Record<string, unknown>, away = false) {
  const res = await fetch(base, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Vitrine-Token': TOKEN,
      ...(away ? { 'X-Forwarded-For': '203.0.113.9', 'X-Vitrine-Board-Token': BOARD } : {}),
    },
    body: JSON.stringify({ cwd: work, ...body }),
  });
  return { status: res.status, body: (await res.json()) as { error?: string } };
}

beforeAll(() => {
  resetSettings(db, null);
});

beforeEach(() => {
  features = ['wake-queue', 'restart-resume', 'draft', 'model', START_OPTIONS_FEATURE];
  created = [];
  resetSettings(db, null);
});

afterAll(() => {
  server.stop(true);
  daemon.stop(true);
  bridge.close();
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

describe('the create route', () => {
  test('options asked for go to the daemon as asked, checked for their form', async () => {
    const asked: HostedStartOptions = { permissionMode: 'plan', effort: 'high', addDirs: [work] };
    expect((await create({ startOptions: asked })).status).toBe(201);
    expect(created.at(-1)?.startOptions).toEqual(asked);
    // Claude Code's own default is left out of the record.
    await create({ startOptions: { permissionMode: 'default', effort: 'default', addDirs: [] } });
    expect(created.at(-1)?.startOptions).toEqual({});
  });

  test('none asked for: none named, so the daemon fills in the defaults itself', async () => {
    setSettings(db, { startEffort: 'low' });
    expect((await create({})).status).toBe(201);
    expect(created.at(-1)).not.toHaveProperty('startOptions');
  });

  test('a mode, an effort or a folder outside the lists is refused before the daemon', async () => {
    for (const startOptions of [
      { permissionMode: 'yolo' },
      { effort: 'extreme' },
      { addDirs: ['relative/docs'] },
      { addDirs: Array.from({ length: 9 }, (_, i) => `/Users/me/f${i}`) },
      { extraArgs: '--dangerously-skip-permissions' },
    ]) {
      const { status, body } = await create({ startOptions });
      expect(status).toBe(400);
      expect(body.error).toMatch(/^start options: /);
    }
    expect(created).toEqual([]);
  });
});

describe('a daemon without start-options', () => {
  test('an option other than the default is refused with the words, never started without it', async () => {
    features = ['wake-queue', 'restart-resume', 'draft', 'model'];
    const { status, body } = await create({ startOptions: { permissionMode: 'plan' } });
    expect(status).toBe(409);
    expect(body.error).toBe(RESTART_FIRST);
    expect(created).toEqual([]);
  });

  test('defaults other than Claude Code’s own refuse a create that names none too', async () => {
    features = ['wake-queue', 'model'];
    setSettings(db, { startPermissionMode: 'bypassPermissions' });
    expect((await create({})).body.error).toBe(RESTART_FIRST);
    expect(created).toEqual([]);
  });

  test('with every option at Claude Code’s own default it starts as before', async () => {
    features = ['wake-queue', 'model'];
    expect((await create({ startOptions: {} })).status).toBe(201);
    expect((await create({})).status).toBe(201);
    expect(created).toHaveLength(2);
  });
});

describe('what a session runs in', () => {
  test('a terminal, named or not, goes to the daemon as before', async () => {
    expect((await create({ backing: 'terminal' })).status).toBe(201);
    expect((await create({})).status).toBe(201);
    for (const params of created) expect(params).not.toHaveProperty('backing');
  });

  test('the Agent SDK is refused with the setting’s name while it is off', async () => {
    const { status, body } = await create({ backing: 'chat' });
    expect(status).toBe(409);
    expect(body.error).toBe(SDK_OFF);
    expect(body.error).toContain('sdkSessions');
    expect(created).toEqual([]);
  });

  test('with the setting on it goes to a daemon that runs the kind; an older one needs a restart', async () => {
    setSettings(db, { sdkSessions: true, startBacking: 'chat' });
    const { status, body } = await create({ backing: 'chat' });
    expect(status).toBe(409);
    expect(body.error).toBe(RESTART_FIRST);
    expect(created).toEqual([]);
    features = [...features, SDK_FEATURE];
    expect((await create({ backing: 'chat' })).status).toBe(201);
    expect(created.at(-1)).toMatchObject({ backing: 'chat' });
    // None asked for: startBacking says.
    expect((await create({})).status).toBe(201);
    expect(created.at(-1)).toMatchObject({ backing: 'chat' });
    expect((await create({ backing: 'terminal' })).status).toBe(201);
    expect(created.at(-1)).not.toHaveProperty('backing');
  });

  test('any other word is refused before the daemon', async () => {
    for (const backing of ['sdk', '', null, 1]) {
      expect((await create({ backing })).status).toBe(400);
    }
    expect(created).toEqual([]);
  });
});

describe('a caller away from the Mac', () => {
  const modes = ['manual', 'plan', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];

  test('with Claude Code’s default as the default: only a mode that asks more', async () => {
    for (const mode of modes) {
      const { status } = await create({ startOptions: { permissionMode: mode } }, true);
      expect([mode, status]).toEqual([mode, mode === 'plan' || mode === 'manual' ? 201 : 403]);
    }
    expect((await create({ startOptions: {} }, true)).status).toBe(201);
    // Naming none: the defaults.
    expect((await create({}, true)).status).toBe(201);
  });

  test('with a looser default: that one too, never another loose one', async () => {
    setSettings(db, { startPermissionMode: 'acceptEdits' });
    const status = async (permissionMode: string | null) =>
      (await create({ startOptions: { permissionMode } }, true)).status;
    expect(await status('acceptEdits')).toBe(201);
    expect(await status('plan')).toBe(201);
    expect(await status('bypassPermissions')).toBe(403);
    expect(await status('dontAsk')).toBe(403);
    // Claude Code's own default may be looser than the one chosen.
    expect(await status(null)).toBe(403);
  });

  test('other folders only among the defaults; the effort is anyone’s', async () => {
    setSettings(db, { startAddDirs: [work] });
    expect((await create({ startOptions: { addDirs: [work], effort: 'max' } }, true)).status).toBe(
      201,
    );
    const refused = await create({ startOptions: { addDirs: ['/Users/me/elsewhere'] } }, true);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toContain('/Users/me/elsewhere');
  });

  test('the owner at the Mac may choose any', async () => {
    expect((await create({ startOptions: { permissionMode: 'bypassPermissions' } })).status).toBe(
      201,
    );
  });
});

describe('what the dialog and Settings read', () => {
  const read = async () =>
    (await (
      await fetch(`${base}/start-options`, { headers: { 'X-Vitrine-Token': TOKEN } })
    ).json()) as StartOptionsResponse;

  test('whether the running daemon applies them, and the defaults', async () => {
    const sdk = { applies: false, why: SDK_OFF, startBacking: 'terminal' as const };
    expect(await read()).toEqual({ applies: true, defaults: {}, sdk });
    features = ['wake-queue'];
    setSettings(db, { startPermissionMode: 'plan', startAddDirs: ['/Users/me/docs'] });
    expect(await read()).toEqual({
      applies: false,
      defaults: { permissionMode: 'plan', addDirs: ['/Users/me/docs'] },
      sdk,
    });
  });

  test('whether a session can run through the Agent SDK, why not, and the default', async () => {
    setSettings(db, { sdkSessions: true, startBacking: 'chat' });
    expect((await read()).sdk).toEqual({
      applies: false,
      why: RESTART_FIRST,
      startBacking: 'chat',
    });
  });
});
