// What only the owner does with a session, by the routes (src/server/owner-only.ts): a request
// made below a Claude Code session is refused in words on each; the owner at this Mac and a paired
// device go through. The walk itself is tests/remote-own-page.test.ts's.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { createHosted, updateHosted } from '../src/core/hosted.ts';
import type { FindSession, ProcessSession } from '../src/core/vault/caller.ts';
import { SDK_FEATURE } from '../src/daemon/protocol.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { KNOWN_MS, OWNER_DOES, rememberOwners } from '../src/server/owner-only.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import { deviceRequest, LOOPBACK } from './device-request.ts';
import { SdkDaemonFake } from './sdk-daemon-fake.ts';

const SESSION: ProcessSession = {
  sessionId: 'c0ffee00-0000-4000-8000-000000000002',
  cwd: null,
  pid: 300,
};

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-owner-only-')));
const home = process.env.VITRINE_HOME;
process.env.VITRINE_HOME = join(root, 'data');
const db = open();
const TOKEN = 'owner-only-token';
const daemon = new SdkDaemonFake(join(root, 'fake.sock'));
const chat = new ChatLive();
/** What each request's process is found below; null: no session. */
let above: ProcessSession | null = null;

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
const at = (path: string) => path.replace(':id', row.id);

async function answer(req: Request): Promise<{ status: number; error: string | null }> {
  const res = await bridge.fetch(req, LOOPBACK as unknown as Bun.Server<BridgeSocket>);
  if (!res) throw new Error('upgraded');
  const said = (await res.json()) as { error?: string };
  return { status: res.status, error: said.error ?? null };
}

/** As a program on this Mac asks, with the terminal token any of them can fetch. */
const local = (method: string, path: string) =>
  answer(
    new Request(`http://localhost:4747${at(path)}`, {
      method,
      headers: {
        Host: 'localhost:4747',
        'X-Vitrine-Token': TOKEN,
        'Sec-Fetch-Site': 'same-origin',
        'Content-Type': 'application/json',
      },
      ...(method === 'GET' ? {} : { body: JSON.stringify(bodyOf(path)) }),
    }),
  );

describe('the owner’s own acts on a session', () => {
  test('each is refused in words to a request made below a session, and nothing is done', async () => {
    above = SESSION;
    for (const [method, path, why] of OWNER_DOES) {
      expect({ path, ...(await local(method, path)) }).toEqual({ path, status: 403, error: why });
      expect(why).toContain('Only the owner');
    }
    expect(daemon.asked).toEqual([]);
    expect(db.sqlite.query('SELECT count(*) AS n FROM chat_drafts').get()).toEqual({ n: 0 });
  });

  test('the owner’s page and command go through, and so does a paired device', async () => {
    for (const [method, path, why] of OWNER_DOES) {
      expect({ path, refused: (await local(method, path)).error === why }).toEqual({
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
      const said = await answer(
        deviceRequest(at(path), {
          method,
          headers: { 'X-Vitrine-Token': TOKEN },
          ...(method === 'GET' ? {} : { body: bodyOf(path) }),
        }),
      );
      expect({ path, refused: said.error === why }).toEqual({ path, refused: false });
    }
  });

  test('a connection that is no session’s is not traced again for a while; a session’s always is', async () => {
    let asked = 0;
    let found: ProcessSession | null = null;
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
  });
});
