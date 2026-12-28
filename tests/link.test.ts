// Two Vitrines on this machine, linked (docs/computers.md): this process serves the first; the
// second is `vitrine serve` as a child with its own folders and port. They reach each other over
// plain http on 127.0.0.1, which VITRINE_LINK_LOOPBACK allows a test. A change there is seen here;
// it is stopped, and its rows stay with when they were right; started again, it is live; and what
// it answers to a wrong key, one with a page's header, and one whose link is over.
import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { knownComputerId } from '../src/core/computer.ts';
import { keyHeader, linkKey, makeKey } from '../src/core/computers.ts';
import { type Db, open } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { type Running, serve } from '../src/server/serve.ts';
import type {
  ComputerCodeResponse,
  ComputerLinkResponse,
  ComputerRevokeResponse,
  ComputersResponse,
  HostedTokenResponse,
  LinkBoard,
  LinkedComputer,
} from '../src/shared/types.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-two-'));
const MAIN = join(import.meta.dir, '..', 'src', 'cli', 'main.ts');
const homes = { first: join(ROOT, 'first'), second: join(ROOT, 'second') };
const envOf = (home: string, name: string) => ({
  VITRINE_HOME: home,
  CLAUDE_CONFIG_DIR: join(home, 'claude'),
  VITRINE_COMPUTER_NAME: name,
  VITRINE_LINK_LOOPBACK: '1',
  VITRINE_PROVIDER_SYNC: 'off',
  VITRINE_TOKEN_HELPERS: 'off',
  VITRINE_TAILSCALE_BIN: join(ROOT, 'no-such-program'),
  VITRINE_IOREG_BIN: join(ROOT, 'no-such-program'),
  VITRINE_PMSET_BIN: join(ROOT, 'no-such-program'),
});
const own = envOf(homes.first, 'First');
const before = Object.fromEntries(Object.keys(own).map((key) => [key, process.env[key]]));

let first: Running;
let second: ReturnType<typeof Bun.spawn> | null = null;
let port = 0;
/** The page of the first, open: its event stream. */
const events = new AbortController();
const said: string[] = [];

/** A port nothing listens on now: the second one is started on it again. */
function freePort(): number {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  const { port: free } = probe;
  probe.stop(true);
  return free;
}

async function startSecond(): Promise<void> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...envOf(homes.second, 'Second'),
  };
  for (const key of Object.keys(env)) {
    if (key.startsWith('CLAUDE_CODE_') || key === 'CLAUDECODE' || key === 'VITRINE_ROOT') {
      delete env[key];
    }
  }
  second = Bun.spawn(
    [process.execPath, MAIN, 'serve', '--host', '127.0.0.1', '--port', `${port}`],
    { env, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' },
  );
  await until('the second one answers', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/settings`).catch(() => null);
    await res?.body?.cancel();
    return res?.ok === true;
  });
}

async function stopSecond(): Promise<void> {
  const child = second;
  second = null;
  child?.kill('SIGKILL');
  await child?.exited;
}

async function until(
  what: string,
  is: () => boolean | Promise<boolean>,
  limitMs = 15_000,
): Promise<number> {
  const from = Date.now();
  while (!(await is())) {
    if (Date.now() - from > limitMs) throw new Error(`waited ${limitMs} ms: ${what}`);
    await Bun.sleep(50);
  }
  return Date.now() - from;
}

const base = (which: 'first' | 'second') =>
  which === 'first' ? `http://127.0.0.1:${first.server.port}` : `http://127.0.0.1:${port}`;

/** What a computer's own page asks of it. */
async function page<T>(
  which: 'first' | 'second',
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const at = base(which);
  const { token } = (await (
    await fetch(`${at}/api/hosted-sessions/token`)
  ).json()) as HostedTokenResponse;
  const res = await fetch(`${at}${path}`, {
    method,
    headers: {
      Origin: at,
      'Sec-Fetch-Site': 'same-origin',
      'Content-Type': 'application/json',
      'X-Vitrine-Token': token,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return JSON.parse(text) as T;
}

const theOther = async (which: 'first' | 'second' = 'first'): Promise<LinkedComputer | undefined> =>
  (await page<ComputersResponse>(which, 'GET', '/api/computers')).computers[0];

/** The board of the second, asked as the first asks it. */
const board = (headers: Record<string, string>) =>
  fetch(`${base('second')}/api/link/board`, { headers });

/** A session's row, written into a store as the command writes it: from another process. */
function put(home: string, id: string, title: string): void {
  const kept = process.env.VITRINE_HOME;
  process.env.VITRINE_HOME = home;
  let db: Db | null = null;
  try {
    db = open();
    const row = { name: title, updatedAt: Date.now() };
    db.insert(t.sessions)
      .values({ id, cwd: '/Users/me/shop', status: 'ended', ...row })
      .onConflictDoUpdate({ target: t.sessions.id, set: row })
      .run();
  } finally {
    db?.sqlite.close();
    process.env.VITRINE_HOME = kept;
  }
}

beforeAll(async () => {
  Object.assign(process.env, own);
  for (const home of Object.values(homes)) mkdirSync(join(home, 'claude'), { recursive: true });
  const none = {
    sdk: async () => {
      throw new Error('no agent runs in this test');
    },
    claude: async () => ({ ok: false, why: 'no claude in this test' }) as const,
  };
  first = serve({
    host: '127.0.0.1',
    port: 0,
    findSession: async () => null,
    helper: none,
    master: none,
    improve: { claude: none.claude },
  });
  port = freePort();
  put(homes.first, 'c-first', 'Of the first');
  put(homes.second, 'c-second', 'Of the second');
  await startSecond();
  const stream = await fetch(`${base('first')}/api/events`, { signal: events.signal });
  void (async () => {
    const reader = (stream.body as ReadableStream<Uint8Array>).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      said.push(new TextDecoder().decode(value));
    }
  })().catch(() => {});
}, 30_000);

afterAll(async () => {
  events.abort();
  await stopSecond();
  await first?.stop();
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(ROOT, { recursive: true, force: true });
});

describe('two linked computers', () => {
  test('a code made there and typed here: each sees the other', async () => {
    expect((await page<ComputersResponse>('first', 'GET', '/api/computers')).computers).toEqual([]);
    const made = await page<ComputerCodeResponse>('second', 'POST', '/api/computers/code');
    expect(made.url).toBe(base('second'));
    const linked = await page<ComputerLinkResponse>('first', 'POST', '/api/computers', {
      url: made.url,
      code: `${made.code.slice(0, 4)} ${made.code.slice(4)}`,
    });
    expect(linked).toMatchObject({ twoWay: true, id: knownComputerId(homes.second) });
    await until('live', async () => (await theOther())?.state === 'live', 5000);
    const there = await theOther();
    expect(there).toMatchObject({ name: 'Second', url: base('second'), callsHere: true });
    expect(there?.sessions.map((s) => `${s.title} ${s.path}`)).toEqual([
      'Of the second /s/c-second',
    ]);
    expect(await theOther('second')).toMatchObject({ name: 'First', url: base('first') });
  }, 20_000);

  test('a change there is here within three seconds, and tells the pages of that alone', async () => {
    // What linking itself told the pages (the Inbox's line) is over first.
    await Bun.sleep(500);
    said.length = 0;
    put(homes.second, 'c-second', 'Changed there');
    const took = await until(
      'the change',
      async () => (await theOther())?.sessions[0]?.title === 'Changed there',
    );
    expect(took).toBeLessThan(3000);
    await until('the pages hear', () => said.join('').includes('"only":["computers"]'), 2000);
  }, 20_000);

  test('it is told of its own sessions alone: nothing goes on to a third computer', async () => {
    const key = String(linkKey(String(knownComputerId(homes.second)), homes.first));
    const headers = { Authorization: keyHeader(String(knownComputerId(homes.first)), key) };
    const text = await (await board(headers)).text();
    expect((JSON.parse(text) as LinkBoard).sessions.map((s) => s.sessionId)).toEqual(['c-second']);
    expect(text).not.toContain('Of the first');
    expect(text).not.toContain('/Users/me');
  });

  test('a wrong key, a page’s header, another path: refused, and never as this machine', async () => {
    const id = String(knownComputerId(homes.first));
    const key = String(linkKey(String(knownComputerId(homes.second)), homes.first));
    expect((await board({ Authorization: keyHeader(id, makeKey()) })).status).toBe(401);
    const Authorization = keyHeader(id, key);
    expect((await board({ Authorization, Origin: base('second') })).status).toBe(403);
    expect((await board({ Authorization, 'Sec-Fetch-Site': 'same-origin' })).status).toBe(403);
    for (const path of ['/api/sessions', '/api/hosted-sessions/token', '/api/backup', '/']) {
      const res = await fetch(`${base('second')}${path}`, { headers: { Authorization } });
      expect(`${path} ${res.status}`).toBe(`${path} 403`);
    }
    expect((await board({ Authorization })).status).toBe(200);
  });

  test('stopped, its rows stay with when they were right; started again, it is live', async () => {
    await stopSecond();
    await until('away', async () => (await theOther())?.state === 'away');
    const away = await theOther();
    expect(away?.sessions[0]?.title).toBe('Changed there');
    expect(Date.now() - Number(away?.seenAt)).toBeLessThan(30_000);
    put(homes.second, 'c-second', 'While it was off');
    await startSecond();
    await until('live again', async () => (await theOther())?.state === 'live', 35_000);
    const back = await theOther();
    expect(back).toMatchObject({ seenAt: null, why: null });
    expect(back?.sessions[0]?.title).toBe('While it was off');
  }, 70_000);

  test('neither key is in a store; each is in its own computer’s file', async () => {
    const ids = [String(knownComputerId(homes.first)), String(knownComputerId(homes.second))];
    const keys = [linkKey(String(ids[1]), homes.first), linkKey(String(ids[0]), homes.second)];
    expect(keys.every((key) => key !== null)).toBe(true);
    for (const home of Object.values(homes)) {
      const db = new Database(join(home, 'vitrine.db'), { readonly: true });
      const rows = JSON.stringify(db.query('SELECT * FROM computers').all());
      db.close();
      for (const key of keys) expect(rows).not.toContain(String(key));
    }
    expect(readFileSync(join(homes.first, 'links.json'), 'utf8')).not.toContain(String(keys[1]));
  });

  test('ended here, it is over there too, and the key opens nothing', async () => {
    const id = String(knownComputerId(homes.second));
    const key = String(linkKey(id, homes.first));
    const ended = await page<ComputerRevokeResponse>(
      'first',
      'POST',
      `/api/computers/${id}/revoke`,
    );
    expect(ended).toMatchObject({ told: true, computers: [] });
    expect(await theOther('second')).toBeUndefined();
    const Authorization = keyHeader(String(knownComputerId(homes.first)), key);
    expect((await board({ Authorization })).status).toBe(401);
  });
});
