// Answers kept in memory (src/server/kept-answer.ts): built again when any one part of what they
// were built from changed and not otherwise; the store's version (src/core/db.ts); then the two
// lists the pages ask for most, GET /api/sessions and GET /api/hosted-sessions (with the fake
// daemon): asked again unchanged they answer 304 or the same bytes, and every sort of change (a
// write of the server's own or another process's, a transcript that grew, the daemon's list,
// Claude Code's live files, another caller) shows in the very next answer.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open, storeVersion } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { raiseNotification } from '../src/core/inbox.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { KEPT_MS, KeptAnswer } from '../src/server/kept-answer.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type { BoardResponse, HostedSessionsResponse } from '../src/shared/types.ts';
import { SdkDaemonFake } from './sdk-daemon-fake.ts';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-kept-')));
const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
const CLAUDE = join(ROOT, 'claude');
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = CLAUDE;
const CWD = join(ROOT, 'work', 'shop');
const SID = 'dddddddd-1111-4222-8333-444444444444';
const FILE = join(CLAUDE, 'projects', encodeCwd(CWD), `${SID}.jsonl`);

let db: Db;
/** The same store as another process has it open. */
let other: Db;

/** A reply as Claude Code writes it, that wrote so many tokens to an hour's cache just now. */
const reply = (id: string, tokens: number) =>
  `${JSON.stringify({
    parentUuid: 'p',
    isSidechain: false,
    type: 'assistant',
    uuid: id,
    sessionId: SID,
    timestamp: new Date().toISOString(),
    message: {
      model: 'claude-opus-5-5',
      id,
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Done.' }],
      usage: {
        input_tokens: 1,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: tokens,
        cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: tokens },
        output_tokens: 5,
      },
    },
  })}\n`;

beforeAll(() => {
  db = open();
  other = open();
  mkdirSync(CWD, { recursive: true });
  mkdirSync(join(CLAUDE, 'sessions'), { recursive: true });
  mkdirSync(join(CLAUDE, 'projects', encodeCwd(CWD)), { recursive: true });
  writeFileSync(FILE, reply('m1', 1000));
  store.ensureSession(db, SID, { cwd: CWD });
  indexSession(db, SID, CWD);
});

afterAll(() => {
  db.sqlite.close();
  other.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
  for (const [name, value] of [
    ['VITRINE_HOME', before.home],
    ['CLAUDE_CONFIG_DIR', before.claude],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe('an answer kept in memory', () => {
  /** A kept answer on a clock, what it says, and how often it was built. */
  function made() {
    const at = { now: 1_000_000, says: 'one', key: 'k', until: undefined as number | undefined };
    let built = 0;
    const kept = new KeptAnswer(() => at.now);
    const file = join(ROOT, `beside-${Math.random().toString(36).slice(2)}`);
    const read = () =>
      kept.read({
        key: at.key,
        files: () => [file],
        build: () => {
          built++;
          return { answer: { says: at.says }, until: at.until };
        },
      });
    return { at, file, read, built: () => built };
  }

  test('is built once while nothing changed', () => {
    const { read, built } = made();
    const first = read();
    expect(read()).toMatchObject({ text: '{"says":"one"}', etag: first.etag });
    expect(built()).toBe(1);
  });

  test('is built again when its key changed, and has another version when it says something else', () => {
    const { at, read, built } = made();
    const { etag } = read();
    at.key = 'k2';
    // The store changed, the answer did not: its version stands.
    expect(read().etag).toBe(etag);
    expect(built()).toBe(2);
    Object.assign(at, { key: 'k3', says: 'two' });
    expect(read()).toMatchObject({ text: '{"says":"two"}' });
    expect(read().etag).not.toBe(etag);
    expect(built()).toBe(3);
  });

  test('is built again when a file it reads came, grew or went', () => {
    const { file, read, built } = made();
    read();
    writeFileSync(file, 'a');
    read();
    expect(built()).toBe(2);
    appendFileSync(file, 'b');
    read();
    expect(built()).toBe(3);
    rmSync(file);
    read();
    read();
    expect(built()).toBe(4);
  });

  test('is built again once a part of it goes with time, and after a while whatever its key says', () => {
    const { at, read, built } = made();
    at.until = at.now + 500;
    read();
    at.now += 499;
    read();
    expect(built()).toBe(1);
    at.now += 1;
    at.until = undefined;
    read();
    expect(built()).toBe(2);
    at.now += KEPT_MS - 1;
    read();
    expect(built()).toBe(2);
    at.now += 1;
    read();
    expect(built()).toBe(3);
    // A clock set back does not keep it for longer.
    at.now -= 60_000;
    read();
    expect(built()).toBe(4);
  });
});

describe("the store's version", () => {
  test("moves with this connection's writes and with another's, not with reads", () => {
    const start = storeVersion(db);
    db.select().from(t.sessions).all();
    expect(storeVersion(db)).toBe(start);
    db.update(t.sessions).set({ ticket: 'PRJ-1' }).run();
    const own = storeVersion(db);
    expect(own).not.toBe(start);
    other.update(t.sessions).set({ ticket: 'PRJ-2' }).run();
    expect(storeVersion(db)).not.toBe(own);
  });
});

describe("the board's list", () => {
  const app = () => createApp({ db, hub: new ChangeHub(), webRoot: join(ROOT, 'web') });
  type App = ReturnType<typeof app>;
  const ask = (on: App, etag?: string, path = '/api/sessions') =>
    on.request(path, etag ? { headers: { 'If-None-Match': etag } } : undefined);
  const versionOf = (res: Response) => res.headers.get('ETag') ?? '';

  test('unchanged, a page that holds it gets 304 and another caller all of it, with the time now', async () => {
    const on = app();
    const first = await ask(on);
    const body = (await first.json()) as BoardResponse;
    const etag = versionOf(first);
    expect(etag).not.toBe('');
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    const held = await ask(on, etag);
    expect(held.status).toBe(304);
    expect(await held.text()).toBe('');
    // Compressed on its way, the version comes back marked weak.
    expect((await ask(on, `W/${etag}`)).status).toBe(304);
    await Bun.sleep(5);
    const again = await ask(on);
    expect(again.status).toBe(200);
    const { now, ...rest } = (await again.json()) as BoardResponse;
    const { now: then, ...was } = body;
    expect(rest).toEqual(was);
    expect(now).toBeGreaterThan(then);
  });

  test("a write of the server's own and one of another process show in the next answer", async () => {
    const on = app();
    const title = async (etag?: string) => {
      const res = await ask(on, etag);
      expect(res.status).toBe(200);
      const body = (await res.json()) as BoardResponse;
      return { etag: versionOf(res), name: body.sessions.find((s) => s.id === SID)?.name };
    };
    db.update(t.sessions).set({ name: 'Fix the cart' }).run();
    const first = await title();
    expect(first.name).toBe('Fix the cart');
    db.update(t.sessions).set({ name: 'Fix the coupon' }).run();
    const second = await title(first.etag);
    expect(second.name).toBe('Fix the coupon');
    other.update(t.sessions).set({ name: 'Fix the basket' }).run();
    expect((await title(second.etag)).name).toBe('Fix the basket');
  });

  test('what a person does on the page shows in the next answer: a new title, Archive, Bring back', async () => {
    const on = app();
    const card = async (etag?: string) => {
      const res = await ask(on, etag);
      expect(res.status).toBe(200);
      const body = (await res.json()) as BoardResponse;
      const found = body.sessions.find((s) => s.id === SID);
      return { etag: versionOf(res), title: found?.name, archived: found?.archived };
    };
    const change = async (body: object) => {
      const res = await on.request(`/api/sessions/${SID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
    };
    const first = await card();
    await change({ name: 'The till' });
    const named = await card(first.etag);
    expect(named.title).toBe('The till');
    await change({ archived: true });
    const gone = await card(named.etag);
    expect(gone.archived).toBe(true);
    await change({ archived: false, name: 'The cart' });
    expect(await card(gone.etag)).toMatchObject({ title: 'The cart', archived: false });
  });

  test('a transcript that grew shows its cache in the next answer, without a write', async () => {
    const on = app();
    db.update(t.sessions).set({ status: 'busy' }).run();
    const tokens = async () => {
      const body = (await (await ask(on)).json()) as BoardResponse;
      return body.sessions.find((s) => s.id === SID)?.cache?.tokens;
    };
    const first = await tokens();
    const version = storeVersion(db);
    appendFileSync(FILE, reply('m2', 7000));
    expect(await tokens()).not.toBe(first);
    expect(storeVersion(db)).toBe(version);
  });

  test("the phone's short list and the whole one are kept apart", async () => {
    const on = app();
    const whole = await ask(on);
    const brief = await ask(on, undefined, '/api/sessions?brief=1');
    expect(await brief.text()).not.toBe(await whole.text());
    expect((await ask(on, versionOf(whole), '/api/sessions?brief=1')).status).toBe(200);
    expect((await ask(on, versionOf(whole))).status).toBe(304);
  });

  test('a new notification shows in the next answer', async () => {
    const on = app();
    const unread = async () => ((await (await ask(on)).json()) as BoardResponse).inbox?.unread ?? 0;
    const was = await unread();
    raiseNotification(db, { kind: 'store', title: 'Store at schema 18', key: 'store:18' });
    expect(await unread()).toBe(was + 1);
  });
});

describe("the hosted sessions' list", () => {
  test('asks the daemon each time, and answers from memory only while nothing changed', async () => {
    const daemon = new SdkDaemonFake(join(ROOT, 'kept.sock'));
    const bridge = new TerminalBridge({
      db,
      host: '127.0.0.1',
      socket: daemon.socket,
      token: () => 'kept-token',
      boardToken: () => undefined,
    });
    const server = Bun.serve<BridgeSocket>({
      hostname: '127.0.0.1',
      port: 0,
      websocket: bridge.websocket,
      fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response(null, { status: 404 }),
    });
    /** Asks as a page that holds `etag`: the status, the version and the first record. */
    const ask = async (etag?: string) => {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/hosted-sessions`, {
        headers: { 'X-Vitrine-Token': 'kept-token', ...(etag ? { 'If-None-Match': etag } : {}) },
      });
      const text = await res.text();
      const body = text ? (JSON.parse(text) as HostedSessionsResponse) : null;
      return { status: res.status, etag: res.headers.get('ETag') ?? '', body };
    };
    const lists = () => daemon.asked.filter((a) => a.method === 'list').length;
    try {
      const make = (claudeSessionId: string | null, state: 'running' | 'sleeping') =>
        createHosted(db, { cwd: CWD, claudeSessionId, state, origin: 'new', title: null });
      const row = make(SID, 'sleeping');
      const fake = daemon.add(row);
      const first = await ask();
      expect(first.status).toBe(200);
      expect(first.body?.daemon).toBe(true);
      expect(await ask(first.etag)).toMatchObject({ status: 304, body: null });
      expect(await ask()).toMatchObject({ status: 200, etag: first.etag, body: first.body });
      expect(lists()).toBe(3);

      // The daemon's list alone changed: nothing was written.
      const version = storeVersion(db);
      fake.session = { ...fake.session, title: 'The cart' };
      const named = await ask(first.etag);
      expect(named.body?.sessions[0]?.title).toBe('The cart');
      expect(storeVersion(db)).toBe(version);

      // A status the daemon alone knows, both ways: never a round late.
      const was = fake.session;
      fake.session = { ...was, state: 'running', status: 'busy' };
      const busy = await ask(named.etag);
      expect(busy.body?.sessions[0]?.status).toBe('busy');
      fake.session = { ...was, state: 'running', status: 'waiting', waitingFor: 'input needed' };
      expect((await ask(busy.etag)).body?.sessions[0]?.status).toBe('waiting');
      fake.session = was;

      // A write: the board's own title.
      db.update(t.sessions).set({ givenTitle: 'The basket' }).run();
      const given = await ask(named.etag);
      expect(given.body?.sessions[0]?.boardTitle).toBe('The basket');

      // Claude Code's live file: its session runs elsewhere now (this process stands for it).
      const live = join(CLAUDE, 'sessions', `${process.pid}.json`);
      const at = Date.now();
      writeFileSync(
        live,
        JSON.stringify({
          pid: process.pid,
          sessionId: SID,
          cwd: CWD,
          status: 'idle',
          updatedAt: at,
        }),
      );
      const elsewhere = await ask(given.etag);
      expect(elsewhere.body?.sessions[0]?.liveElsewhere).toBe(true);
      rmSync(live);
      const back = await ask(elsewhere.etag);
      expect(back.body?.sessions[0]?.liveElsewhere).toBe(false);

      // Its transcript grew: how full its context is.
      appendFileSync(FILE, reply('m3', 9000));
      const grown = await ask(back.etag);
      expect(grown.status).toBe(200);
      expect(grown.body?.sessions[0]?.context?.tokens).toBeGreaterThan(
        back.body?.sessions[0]?.context?.tokens ?? 0,
      );

      // No daemon: the records alone, and it says so.
      daemon.stop();
      const alone = await ask(grown.etag);
      expect(alone.status).toBe(200);
      expect(alone.body?.daemon).toBe(false);
    } finally {
      bridge.close();
      server.stop(true);
      daemon.stop();
    }
  });
});
