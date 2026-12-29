// Two Vitrines on this machine, linked (docs/computers.md): this process serves the first; the
// second is `vitrine serve` as a child with its own folders and port. They reach each other over
// plain http on 127.0.0.1, which VITRINE_LINK_LOOPBACK allows a test. A change there is seen here;
// it is stopped, and its rows stay with when they were right; started again, it is live; and what
// it answers to a wrong key, one with a page's header, and one whose link is over. The second one has
// a session daemon with the fake claude (tests/sessions-env.ts): its session is read, prompted and
// typed to from the first, as far as the level it gives goes.
import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { knownComputerId } from '../src/core/computer.ts';
import { keyHeader, linkKey, makeKey } from '../src/core/computers.ts';
import { type Db, open } from '../src/core/db.ts';
import { createRecord } from '../src/core/records.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { type Running, serve } from '../src/server/serve.ts';
import type {
  AtFailure,
  ComputerCodeResponse,
  ComputerLevel,
  ComputerLinkResponse,
  ComputerRevokeResponse,
  ComputersMineResponse,
  ComputersResponse,
  ConversationResponse,
  HostedSessionResponse,
  HostedSessionsResponse,
  HostedTokenResponse,
  LinkBoard,
  LinkedComputer,
  LinkSharedResponse,
  MachineResponse,
  SessionCallsResponse,
  SessionResponse,
  SettingsResponse,
} from '../src/shared/types.ts';
import { type Daemon, sandbox, startDaemon } from './sessions-env.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-two-'));
const MAIN = join(import.meta.dir, '..', 'src', 'cli', 'main.ts');
const box = sandbox('vitrine-two-second-');
const homes = { first: join(ROOT, 'first'), second: box.data };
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
  // A notification is a line in a file, never one on this machine's screen.
  VITRINE_NOTIFY_LOG: join(home, 'notify.log'),
});
const own = envOf(homes.first, 'First');
const before = Object.fromEntries(Object.keys(own).map((key) => [key, process.env[key]]));

let first: Running;
let second: ReturnType<typeof Bun.spawn> | null = null;
let daemon: Daemon | null = null;
/** Whose process asks the first one: the owner's, or a Claude Code session's. */
let session = false;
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
    ...box.env,
    ...envOf(homes.second, 'Second'),
    CLAUDE_CONFIG_DIR: box.claudeDir,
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

/** A store written to as the command writes it: from another process. */
function inStore<T>(home: string, write: (db: Db) => T): T {
  const kept = process.env.VITRINE_HOME;
  process.env.VITRINE_HOME = home;
  let db: Db | null = null;
  try {
    db = open();
    return write(db);
  } finally {
    db?.sqlite.close();
    process.env.VITRINE_HOME = kept;
  }
}

function put(home: string, id: string, title: string): void {
  const row = { name: title, updatedAt: Date.now() };
  inStore(home, (db) =>
    db
      .insert(t.sessions)
      .values({ id, cwd: '/Users/me/shop', status: 'ended', ...row })
      .onConflictDoUpdate({ target: t.sessions.id, set: row })
      .run(),
  );
}

/** What the second one lets the first one do there, whatever a test before left. */
const givenThere = (level: ComputerLevel) =>
  page('second', 'POST', `/api/computers/${knownComputerId(homes.first)}/level`, { level });

const theme = (which: 'first' | 'second') =>
  page<SettingsResponse>(which, 'GET', '/api/settings').then((r) => r.settings.theme);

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
    findSession: async () => (session ? { sessionId: 'c1', cwd: null, pid: 1 } : null),
    helper: none,
    master: none,
    improve: { claude: none.claude },
  });
  port = freePort();
  put(homes.first, 'c-first', 'Of the first');
  put(homes.second, 'c-second', 'Of the second');
  // What is typed goes to the transcript, as Claude Code writes it.
  writeFileSync(join(box.work, '.transcript'), '');
  daemon = await startDaemon(box);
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
}, 60_000);

afterAll(async () => {
  events.abort();
  await stopSecond();
  await daemon?.stop();
  await first?.stop();
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(ROOT, { recursive: true, force: true });
  box.cleanup();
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

  test('what waits there is here, the numbers at Look; a question answered there goes', async () => {
    const mine = async () =>
      (await page<ComputersMineResponse>('first', 'GET', '/api/computers/mine')).computers[0];
    expect((await mine())?.counts?.questions).toBe(0);
    const asked = inStore(homes.second, (db) =>
      createRecord(db, 'c-second', { kind: 'question', text: 'Which of the two?' }, 'agent'),
    );
    const took = await until('it is here', async () => (await mine())?.counts?.questions === 1);
    expect(took).toBeLessThan(5000);
    expect(await mine()).toMatchObject({
      state: 'live',
      levelThere: 'look',
      todo: null,
      inbox: null,
    });
    const key = String(linkKey(String(knownComputerId(homes.second)), homes.first));
    const Authorization = keyHeader(String(knownComputerId(homes.first)), key);
    const said = await fetch(`${base('second')}/api/link/mine`, { headers: { Authorization } });
    expect(await said.text()).not.toContain('Which of the two?');
    // The word its own page has, and no more: `unknown` where neither tool answers, `nobody` on a
    // machine without a screen.
    const word = await fetch(`${base('second')}/api/link/presence`, { headers: { Authorization } });
    const { machine } = await page<MachineResponse>('second', 'GET', '/api/machine');
    expect(await word.json()).toEqual({ word: machine.word });

    await givenThere('work');
    await until('the entry itself', async () => (await mine())?.todo?.items.length === 1);
    expect((await mine())?.todo?.items[0]).toMatchObject({
      computer: knownComputerId(homes.second),
      record: { id: asked?.id, text: 'Which of the two?' },
      session: { id: 'c-second' },
    });
    await page('second', 'POST', `/api/records/${asked?.id}/close`, {
      state: 'answered',
      answer: 'The first',
    });
    await until('it is gone', async () => (await mine())?.todo?.items.length === 0, 5000);
  }, 40_000);

  test('the person’s arrangements: changed apart and joined, the later one is on both', async () => {
    // The first one still lets the second one only look: nothing goes either way.
    await givenThere('work');
    await page('second', 'PATCH', '/api/settings', { accent: 'pink' });
    await Bun.sleep(2500);
    const alone = await page<SettingsResponse>('first', 'GET', '/api/settings');
    expect(alone.settings.accent).not.toBe('pink');
    const other = knownComputerId(homes.second);
    await page('first', 'POST', `/api/computers/${other}/level`, { level: 'work' });
    await stopSecond();
    await page('first', 'PATCH', '/api/settings', { theme: 'dark', accent: 'teal' });
    await Bun.sleep(20);
    inStore(homes.second, (db) => setSettings(db, { theme: 'light', keepMacAwake: 'remote' }));
    await startSecond();
    await until('the later one here', async () => (await theme('first')) === 'light', 40_000);
    const second = await page<SettingsResponse>('second', 'GET', '/api/settings');
    expect(second.settings).toMatchObject({ theme: 'light', accent: 'teal' });
    // A setting of the computer's stays on it.
    const here = await page<SettingsResponse>('first', 'GET', '/api/settings');
    expect(here.settings.keepMacAwake).toBe('off');
    // Then a change on either, by a page or by a command, is on the other.
    await page('second', 'PATCH', '/api/settings', { theme: 'dark' });
    expect(await until('from there', async () => (await theme('first')) === 'dark')).toBeLessThan(
      5000,
    );
    inStore(homes.first, (db) => setSettings(db, { theme: 'system' }));
    await until('from here', async () => (await theme('second')) === 'system');
  }, 80_000);

  test('a row that is never copied is not taken, whoever sends it', async () => {
    await givenThere('work');
    const key = String(linkKey(String(knownComputerId(homes.second)), homes.first));
    const id = String(knownComputerId(homes.first));
    const row = { kind: 'setting', at: Date.now() + 1000, n: 0, by: id };
    const res = await fetch(`${base('second')}/api/link/shared`, {
      method: 'POST',
      headers: { Authorization: keyHeader(id, key), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        have: 0,
        from: 0,
        to: 0,
        rows: [
          { ...row, key: 'autoAccept', value: 'everything' },
          { ...row, key: 'startPermissionMode', value: 'bypassPermissions' },
          { ...row, kind: 'secret', key: 'boardToken', value: 'x' },
        ],
      }),
    });
    const said = (await res.json()) as LinkSharedResponse;
    expect([res.status, said.took]).toEqual([200, 0]);
    expect(said.rows.map((r) => r.key).sort()).toEqual(['accent', 'theme']);
    const { settings } = await page<SettingsResponse>('second', 'GET', '/api/settings');
    expect(settings).toMatchObject({ autoAccept: 'nothing', startPermissionMode: 'default' });
    await givenThere('look');
  }, 20_000);

  describe('a session there, from here', () => {
    const there = (path: string) => `/api/at/${knownComputerId(homes.second)}${path}`;
    /** The hosted session there, and Claude's own id of it. */
    let hosted = '';
    let claude = '';

    /** As the first one's page asks: whatever comes back. */
    const ask = async (
      method: string,
      path: string,
      more: { once?: string; body?: unknown } = {},
    ) => {
      const { token } = await page<HostedTokenResponse>(
        'first',
        'GET',
        '/api/hosted-sessions/token',
      );
      return fetch(`${base('first')}${there(path)}`, {
        method,
        keepalive: false,
        headers: {
          Origin: base('first'),
          'Sec-Fetch-Site': 'same-origin',
          'Content-Type': 'application/json',
          'X-Vitrine-Token': token,
          ...(more.once ? { 'X-Vitrine-Once': more.once } : {}),
        },
        body: more.body === undefined ? undefined : JSON.stringify(more.body),
      });
    };
    /** What the second one lets the first one do, chosen on its own page. */
    const give = async (level: ComputerLevel) => {
      const id = knownComputerId(homes.first);
      await page('second', 'POST', `/api/computers/${id}/level`, { level });
      await until(
        `told of ${level}`,
        async () => {
          const other = await theOther();
          return other?.state === 'live' && other.levelThere === level;
        },
        10_000,
      );
    };
    const whyNot = async (res: Response) =>
      `${res.status} ${((await res.json()) as AtFailure).at.why}`;
    const record = async (which: 'first' | 'second') =>
      ((await theOther(which))?.actions ?? []).map(
        (a) => `${a.direction} ${a.method} ${a.path} ${a.status}`,
      );

    test('at Look its card is not read; at Work it is', async () => {
      const made = await page<HostedSessionResponse>('second', 'POST', '/api/hosted-sessions', {
        cwd: box.work,
        title: 'Worked on from here',
      });
      hosted = made.session.id;
      await until('it is ready', async () => {
        const { sessions } = await page<HostedSessionsResponse>(
          'second',
          'GET',
          '/api/hosted-sessions',
        );
        const it = sessions.find((s) => s.id === hosted);
        claude = it?.claudeSessionId ?? '';
        return it?.status === 'idle' && claude !== '';
      });
      await until('its level is known', async () => (await theOther())?.levelThere === 'look');
      expect(await whyNot(await ask('GET', '/api/sessions/c-second'))).toBe('409 level');
      expect(await whyNot(await ask('POST', `/api/hosted-sessions/${hosted}/stop`))).toBe(
        '409 level',
      );
      await give('work');
      const card = await ask('GET', '/api/sessions/c-second');
      expect(card.status).toBe(200);
      expect(((await card.json()) as SessionResponse).session.name).toBe('While it was off');
    }, 40_000);

    test('a prompt sent twice under one id is typed once', async () => {
      const path = `/api/hosted-sessions/${hosted}/chat/prompt`;
      const once = crypto.randomUUID();
      const body = { text: 'say it once' };
      const [one, two] = await Promise.all([
        ask('POST', path, { once, body }),
        ask('POST', path, { once, body }),
      ]);
      expect([one.status, two.status]).toEqual([200, 200]);
      expect(await two.json()).toEqual(await one.json());
      expect((await ask('POST', path, { once, body })).status).toBe(200);
      // One after it, so that a second one of the first would be there by now.
      expect((await ask('POST', path, { body: { text: 'and then this' } })).status).toBe(200);
      let prompts: string[] = [];
      await until('both are in its transcript', async () => {
        const res = await ask('GET', `/api/sessions/${claude}/conversation`);
        const { items } = (await res.json()) as ConversationResponse;
        prompts = items.flatMap((i) => (i.kind === 'prompt' ? [i.text] : []));
        return prompts.includes('and then this');
      });
      expect(prompts.filter((text) => text === 'say it once')).toHaveLength(1);
      const line = `POST ${path} 200`;
      expect((await record('second')).filter((l) => l === `in ${line}`)).toHaveLength(2);
      expect((await record('first')).filter((l) => l === `out ${line}`)).toHaveLength(4);
      const calls = await page<SessionCallsResponse>(
        'second',
        'GET',
        `/api/sessions/${claude}/calls`,
      );
      expect(calls.fromComputers?.map((a) => `${a.computer} ${a.path}`)).toEqual([
        `First ${path}`,
        `First ${path}`,
      ]);
    }, 40_000);

    test('a session here is refused before anything is sent', async () => {
      const before = await record('second');
      session = true;
      try {
        for (const [method, path] of [
          ['GET', `/api/sessions/${claude}`],
          ['POST', `/api/hosted-sessions/${hosted}/stop`],
        ] as const) {
          const res = await ask(method, path);
          expect([path, res.status]).toEqual([path, 403]);
          expect(await res.text()).toContain('Only the owner links computers');
        }
      } finally {
        session = false;
      }
      expect(await record('second')).toEqual(before);
    });

    test('at Host no computer has what is never another’s, asked here or with the key', async () => {
      await give('host');
      const key = String(linkKey(String(knownComputerId(homes.second)), homes.first));
      const Authorization = keyHeader(String(knownComputerId(homes.first)), key);
      expect((await ask('GET', '/api/hosted-sessions/start-options')).status).toBe(200);
      for (const path of [
        '/api/vault',
        '/api/backup',
        '/api/hosted-sessions/token',
        '/api/computers',
        '/api/link/board',
        `/api/at/${knownComputerId(homes.first)}/api/sessions`,
      ]) {
        expect(`${path} ${await whyNot(await ask('GET', path))}`).toBe(`${path} 409 never`);
        const res = await fetch(`${base('second')}/api/link/relay${path}`, {
          headers: { Authorization },
        });
        expect(`${path} ${res.status} ${await res.text()}`).toBe(`${path} 403 Forbidden.\n`);
      }
    }, 20_000);

    test('its events come as they happen, and end when it gives less', async () => {
      const stream = await ask('GET', '/api/events');
      expect(stream.headers.get('content-type')).toContain('text/event-stream');
      const reader = (stream.body as ReadableStream<Uint8Array>).getReader();
      let text = '';
      let over = false;
      void (async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          text += new TextDecoder().decode(value);
        }
      })()
        .catch(() => {})
        .finally(() => {
          over = true;
        });
      await until('it is open', () => text.includes('connected'));
      put(homes.second, 'c-second', 'Heard over the link');
      await until('the change', () => /event: change/.test(text), 5000);
      expect(over).toBe(false);
      await give('look');
      await until('the end', () => over, 5000);
    }, 30_000);

    test('its terminal: keys there, the screen here, closed as it gives less', async () => {
      const { token } = await page<HostedTokenResponse>(
        'first',
        'GET',
        '/api/hosted-sessions/token',
      );
      const open = () => {
        const query = new URLSearchParams({ token, cols: '100', rows: '30' });
        const path = there(`/api/hosted-sessions/${hosted}/terminal`);
        const ws = new WebSocket(`${base('first').replace('http', 'ws')}${path}?${query}`, {
          headers: { Origin: base('first') },
        } as unknown as string[]);
        const seen = { text: '', closed: 0 };
        ws.binaryType = 'arraybuffer';
        ws.onmessage = ({ data }) => {
          seen.text +=
            typeof data === 'string'
              ? data
              : new TextDecoder().decode((data as ArrayBuffer).slice(1));
        };
        ws.onclose = ({ code }) => {
          seen.closed = code;
        };
        return { ws, seen };
      };
      const refused = open();
      await until('it says why not', () => refused.seen.closed !== 0);
      expect(refused.seen.text).toContain('Second does not let this computer do that');
      await give('work');
      const { ws, seen } = open();
      await until('its screen', () => seen.text.includes('reply: and then this'));
      // This computer's page sizes it, as one there does; a device paired with this one does not.
      await until('its size', () => seen.text.includes('"cols":100'));
      const key = String(linkKey(String(knownComputerId(homes.second)), homes.first));
      const relay = `${base('second').replace('http', 'ws')}/api/link/relay/api/hosted-sessions`;
      const phone = new WebSocket(`${relay}/${hosted}/terminal?cols=41&rows=12`, {
        headers: {
          Authorization: keyHeader(String(knownComputerId(homes.first)), key),
          'X-Vitrine-For': 'device',
        },
      } as unknown as string[]);
      const sizes: string[] = [];
      phone.onmessage = ({ data }) => {
        if (typeof data === 'string' && data.includes('"size"')) sizes.push(data);
      };
      await until('the phone’s view', () => sizes.length > 0);
      phone.send(JSON.stringify({ t: 'resize', cols: 42, rows: 12 }));
      await Bun.sleep(400);
      expect(sizes.join()).not.toMatch(/"cols":4[12]/);
      phone.close();
      ws.send(new Uint8Array([2, ...new TextEncoder().encode('over the wire\r')]));
      await until('the reply', () => seen.text.includes('reply: over the wire'));
      expect(await record('second')).toContain(`in WS /api/hosted-sessions/${hosted}/terminal 101`);
      await give('look');
      await until('the socket is closed', () => seen.closed !== 0, 5000);
      expect(seen.closed).toBe(1008);
    }, 40_000);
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
