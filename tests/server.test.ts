import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReadableStreamDefaultReader } from 'node:stream/web';
import { type Db, open } from '../src/core/db.ts';
import { dbPath } from '../src/core/paths.ts';
import { syncLive } from '../src/core/sessions.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { watchChanges } from '../src/server/serve.ts';
import type { BoardResponse, Item, SessionResponse } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-server-'));
const CLAUDE = join(HOME, 'claude');
const WEB = join(HOME, 'web');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const SID = '11111111-2222-3333-4444-555555555555';
const PAGES = '22222222-3333-4444-5555-666666666666';
let db: Db;
let hub: ChangeHub;
let app: ReturnType<typeof createApp>;
let logKey = '';
let htmlKey = '';
let svgKey = '';
let xmlKey = '';
let pngKey = '';
let pdfKey = '';
let xhtmlKey = '';
let unknownKey = '';

function fixture(name: string, content: string): string {
  const path = join(HOME, 'in', name);
  mkdirSync(join(HOME, 'in'), { recursive: true });
  writeFileSync(path, content);
  return path;
}

beforeAll(async () => {
  mkdirSync(join(WEB, 'assets'), { recursive: true });
  writeFileSync(join(WEB, 'index.html'), '<!doctype html><title>Vitrine</title>');
  writeFileSync(join(WEB, 'assets', 'app-1a2b3c.js'), 'console.log(1)');
  db = open();
  hub = new ChangeHub(20);
  app = createApp({ db, hub, webRoot: WEB, heartbeatMs: 50 });

  store.ensureSession(db, SID, { cwd: '/Users/me/Work/acme/shop' });
  await store.addItem(db, SID, {
    kind: 'text',
    title: 'Run log',
    caption: 'ten digits, ten times',
    src: fixture('run.log', '0123456789'.repeat(10)),
  });
  await store.addItem(db, SID, { kind: 'diagram', title: 'Flow', body: 'flowchart LR\n A-->B\n' });
  await store.addItem(db, SID, { kind: 'link', title: 'Example', url: 'https://example.com' });
  store.setSession(db, SID, { summary: 'It works.', ticket: 'ABC-12' });
  logKey = store.sessionItems(db, SID)[0]!.objectKey!;

  store.ensureSession(db, PAGES);
  await store.addItem(db, PAGES, { kind: 'html', src: fixture('page.html', '<script>1</script>') });
  await store.addItem(db, PAGES, { kind: 'image', src: fixture('logo.svg', '<svg></svg>') });
  await store.addItem(db, PAGES, { kind: 'text', src: fixture('report.xml', '<report/>') });
  await store.addItem(db, PAGES, { kind: 'image', src: fixture('shot.png', 'png') });
  await store.addItem(db, PAGES, { kind: 'pdf', src: fixture('paper.pdf', '%PDF-1.4') });
  await store.addItem(db, PAGES, { kind: 'file', src: fixture('page.xhtml', '<html/>') });
  await store.addItem(db, PAGES, { kind: 'file', src: fixture('data.unheard', 'x') });
  const pages = store.sessionItems(db, PAGES);
  htmlKey = pages[0]!.objectKey!;
  svgKey = pages[1]!.objectKey!;
  xmlKey = pages[2]!.objectKey!;
  pngKey = pages[3]!.objectKey!;
  pdfKey = pages[4]!.objectKey!;
  xhtmlKey = pages[5]!.objectKey!;
  unknownKey = pages[6]!.objectKey!;
});

afterAll(() => {
  hub.close();
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const get = (path: string, headers: Record<string, string> = {}) => app.request(path, { headers });

function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function board(): Promise<BoardResponse> {
  return (await (await get('/api/sessions')).json()) as BoardResponse;
}

async function page(id = SID): Promise<SessionResponse> {
  return (await (await get(`/api/sessions/${id}`)).json()) as SessionResponse;
}

describe('JSON API', () => {
  test('GET /api/sessions lists the session with its counts, in camelCase', async () => {
    syncLive(db); // no live Claude session behind it
    const res = await get('/api/sessions');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const data = await board();
    expect(typeof data.host).toBe('string');
    expect(typeof data.now).toBe('number');
    const found = data.sessions.filter((s) => s.id === SID);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      counts: { text: 1, diagram: 1, link: 1 },
      ticket: 'ABC-12',
      status: 'ended',
      project: 'shop',
      archived: false,
      covers: [],
    });
    const keys = Object.keys(found[0]!);
    for (const key of ['lastItemAt', 'prUrl', 'waitingFor', 'startedAt'])
      expect(keys).toContain(key);
    for (const key of ['last_item_at', 'pr_url', 'pid', 'cover']) expect(keys).not.toContain(key);
  });

  test('GET /api/sessions/:id returns the session and its items', async () => {
    const data = await page();
    expect(data.session.summary).toBe('It works.');
    expect(data.items.map((i) => i.kind)).toEqual(['text', 'diagram', 'link']);
    expect(data.items[0]).toMatchObject({ size: 100, objectKey: logKey, sessionId: SID, meta: {} });
    expect(Object.keys(data.items[0]!)).toContain('thumbKey');
  });

  test('an unknown session is a 404 with an error', async () => {
    const res = await get('/api/sessions/nope');
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBeTruthy();
    expect((await get('/api/sessions/..%2f..')).status).toBe(404);
    expect((await get('/api/nothing')).status).toBe(404);
  });

  test('PATCH /api/sessions/:id updates the given fields', async () => {
    const res = await send('PATCH', `/api/sessions/${SID}`, {
      archived: true,
      name: 'Renamed',
      prUrl: 'https://github.com/o/r/pull/9',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect((await page()).session).toMatchObject({
      archived: true,
      name: 'Renamed',
      prUrl: 'https://github.com/o/r/pull/9',
      summary: 'It works.',
    });
    await send('PATCH', `/api/sessions/${SID}`, { archived: false });
    expect((await page()).session.archived).toBe(false);
  });

  test('PATCH /api/sessions/:id refuses bad bodies and unknown sessions', async () => {
    expect((await send('PATCH', `/api/sessions/${SID}`, { archived: 'yes' })).status).toBe(400);
    expect((await send('PATCH', `/api/sessions/${SID}`, [1, 2])).status).toBe(400);
    const broken = await app.request(`/api/sessions/${SID}`, { method: 'PATCH', body: '{nope' });
    expect(broken.status).toBe(400);
    expect((await send('PATCH', '/api/sessions/nope', { summary: 'x' })).status).toBe(404);
  });

  test('PATCH /api/items/:id sets title, caption and section', async () => {
    const id = (await page()).items[1]!.id;
    const res = await send('PATCH', `/api/items/${id}`, {
      title: 'Flow v2',
      caption: 'now with B',
      section: 'After',
    });
    expect(res.status).toBe(200);
    expect((await page()).items[1]).toMatchObject({
      title: 'Flow v2',
      caption: 'now with B',
      section: 'After',
    });
    await send('PATCH', `/api/items/${id}`, { section: null });
    expect((await page()).items[1]?.section).toBeNull();
    expect((await send('PATCH', '/api/items/999999', { title: 'x' })).status).toBe(404);
    expect((await send('PATCH', `/api/items/${id}`, { section: 3 })).status).toBe(400);
  });
});

describe('writes from other sites', () => {
  test('are refused with a 403', async () => {
    const id = (await page()).items[0]!.id;
    for (const origin of ['http://evil.example', 'null', 'http://localhost:9999']) {
      const res = await send('DELETE', `/api/items/${id}`, undefined, {
        Origin: origin,
        Host: 'localhost:4747',
      });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toBeTruthy();
    }
    const patch = await send(
      'PATCH',
      `/api/sessions/${SID}`,
      { archived: true },
      { Origin: 'http://evil.example' },
    );
    expect(patch.status).toBe(403);
    expect((await page()).items[0]?.id).toBe(id);
    expect((await page()).session.archived).toBe(false);
  });

  // A read from another site's page: the gate refuses it before the app (tests/gate.test.ts).
  test('a same-origin write is allowed', async () => {
    const write = await send(
      'PATCH',
      `/api/sessions/${SID}`,
      { summary: 'It works.' },
      { Origin: 'http://localhost:4747', Host: 'localhost:4747' },
    );
    expect(write.status).toBe(200);
  });
});

describe('stored files', () => {
  test('a whole file comes with the right headers', async () => {
    const res = await get(`/files/${logKey}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('0123456789'.repeat(10));
    expect(res.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('Content-Length')).toBe('100');
    expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=3600');
    expect(res.headers.get('Content-Disposition')).toBeNull();
  });

  test.each([
    ['bytes=10-19', '0123456789', 'bytes 10-19/100'],
    ['bytes=-5', '56789', 'bytes 95-99/100'],
    ['bytes=95-', '56789', 'bytes 95-99/100'],
    ['bytes=98-500', '89', 'bytes 98-99/100'],
    ['bytes=0-0', '0', 'bytes 0-0/100'],
    ['bytes=-500', '0123456789'.repeat(10), 'bytes 0-99/100'],
  ])('Range %s is a 206', async (range, body, contentRange) => {
    const res = await get(`/files/${logKey}`, { Range: range });
    expect(res.status).toBe(206);
    expect(await res.text()).toBe(body);
    expect(res.headers.get('Content-Range')).toBe(contentRange);
    expect(res.headers.get('Content-Length')).toBe(String(body.length));
  });

  test.each(['bytes=100-', 'bytes=100-200', 'bytes=-0'])('Range %s is a 416', async (range) => {
    const res = await get(`/files/${logKey}`, { Range: range });
    expect(res.status).toBe(416);
    expect(res.headers.get('Content-Range')).toBe('bytes */100');
    expect(await res.text()).toBe('');
  });

  test.each(['bytes=5-2', 'bytes=0-1,4-5', 'items=0-5', 'bytes=-', 'bytes=x-y'])(
    'Range %s is ignored and the whole file is sent',
    async (range) => {
      const res = await get(`/files/${logKey}`, { Range: range });
      expect(res.status).toBe(200);
      expect((await res.text()).length).toBe(100);
    },
  );

  test('HEAD answers the headers only', async () => {
    const res = await app.request(`/files/${logKey}`, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    expect(await res.text()).toBe('');
  });

  test('?download=1 makes it an attachment', async () => {
    const res = await get(`/files/${logKey}?download=1`);
    const name = logKey.split('/')[1];
    expect(res.headers.get('Content-Disposition')).toBe(`attachment; filename="${name}"`);
  });

  test('stored HTML and SVG are sandboxed', async () => {
    for (const key of [htmlKey, svgKey]) {
      const res = await get(`/files/${key}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Security-Policy')).toBe('sandbox allow-scripts');
    }
    expect((await get(`/files/${svgKey}`)).headers.get('Content-Type')).toBe('image/svg+xml');
  });

  test('any other stored document runs nothing, and a picture or a PDF needs no rule', async () => {
    for (const key of [xmlKey, logKey, xhtmlKey, unknownKey]) {
      const res = await get(`/files/${key}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
    }
    expect((await get(`/files/${xmlKey}`)).headers.get('Content-Type')).toBe('application/xml');
    for (const key of [pngKey, pdfKey]) {
      expect((await get(`/files/${key}`)).headers.get('Content-Security-Policy')).toBeNull();
    }
  });

  test.each([
    '/files/../vitrine.db',
    '/files/..%2fvitrine.db',
    '/files/..%2Fvitrine.db',
    '/files/%2e%2e/vitrine.db',
    '/files/%2e%2e%2fvitrine.db',
    '/files/..%252fvitrine.db',
    `/files/${SID}/..%2f..%2fvitrine.db`,
    '/files/%2fetc%2fpasswd',
    '/files/',
    '/files/nope.txt',
    '/..%2fvitrine.db',
    '/..%2flib/vitrine/store.py',
    '/assets/..%2f..%2fvitrine.db',
  ])('%s stays inside the store', async (path) => {
    expect(existsSync(dbPath())).toBe(true);
    const res = await get(path);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('SQLite format');
  });
});

describe('the UI', () => {
  test('serves index.html for / and for client-side routes, never cached', async () => {
    for (const path of ['/', '/s/abc', '/board']) {
      const res = await get(path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('<title>Vitrine</title>');
      expect(res.headers.get('Cache-Control')).toBe('no-cache');
      expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
      // No picture from elsewhere, and no other site puts the page in a frame.
      expect(res.headers.get('Content-Security-Policy')).toBe(
        "img-src 'self' data: blob:; frame-ancestors 'self'",
      );
    }
  });

  test('hashed assets are cached for good', async () => {
    const res = await get('/assets/app-1a2b3c.js');
    expect(res.headers.get('Content-Security-Policy')).toBeNull();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('Content-Type')).toBe('text/javascript; charset=utf-8');
  });

  test('a hashed asset is read once, and each answer has all of it', async () => {
    const files = spyOn(Bun, 'file');
    const ui = createApp({ db, hub: new ChangeHub(), webRoot: WEB });
    const path = '/assets/app-1a2b3c.js';
    const text = async () => (await ui.request(path)).text();
    const said = await Promise.all([text(), text()]);
    said.push(await text());
    const reads = files.mock.calls.filter(([file]) => String(file).endsWith('app-1a2b3c.js'));
    files.mockRestore();
    expect(new Set(said)).toEqual(new Set([readFileSync(join(WEB, path), 'utf8')]));
    expect(reads).toHaveLength(1);
  });

  test('a missing file with an extension is a 404', async () => {
    expect((await get('/missing.js')).status).toBe(404);
  });

  test('without a built UI the answer is a 503 that says how to build it', async () => {
    const bare = createApp({ db, hub: new ChangeHub(), webRoot: join(HOME, 'no-web') });
    const res = await bare.request('/');
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('bun run build:web');
    expect((await bare.request('/api/sessions')).status).toBe(200);
  });
});

describe('deleting', () => {
  test('DELETE /api/items/:id moves the item to the trash; its file goes with the purge', async () => {
    const item = (await page()).items[0] as Item;
    const path = store.objectPath(item.objectKey!)!;
    expect(existsSync(path)).toBe(true);
    const res = await send('DELETE', `/api/items/${item.id}`);
    expect(await res.json()).toEqual({ ok: true });
    expect(existsSync(path)).toBe(true);
    expect((await page()).items).toHaveLength(2);
    expect(await (await send('DELETE', `/api/items/${item.id}`)).json()).toEqual({ ok: false });
    expect((await send('DELETE', `/api/trash/${item.id}`)).status).toBe(200);
    expect(existsSync(path)).toBe(false);
  });
});

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  needle: string,
  ms = 2000,
): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  const deadline = Date.now() + ms;
  while (!text.includes(needle)) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error(`no "${needle}" in ${JSON.stringify(text)}`);
    const chunk = await Promise.race([
      reader.read(),
      Bun.sleep(left).then(() => ({ done: true, value: undefined })),
    ]);
    if (chunk.done) break;
    text += decoder.decode(chunk.value, { stream: true });
  }
  if (!text.includes(needle)) throw new Error(`no "${needle}" in ${JSON.stringify(text)}`);
  return text;
}

describe('live updates', () => {
  test('GET /api/events sends a change event after a write, and heartbeats', async () => {
    const res = await get('/api/events');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    expect(hub.clients).toBe(1);
    // One as it opens, then one each interval: an event, which a page can see.
    const beat = 'event: beat\ndata: 50\n\n';
    const heartbeat = await readUntil(reader, beat + beat);
    expect(heartbeat).not.toContain('event: change');
    await send('PATCH', `/api/sessions/${SID}`, { summary: 'Changed.' });
    const text = await readUntil(reader, 'event: change');
    const data = /event: change\ndata: (.*)\n\n/.exec(text)?.[1];
    // `at` as before; `sessions` names the session the write changed.
    expect(JSON.parse(data!)).toEqual({ at: expect.any(Number), sessions: [SID] });
    await reader.cancel();
    expect(hub.clients).toBe(0);
  });

  test('a stream opened shortly after a change says how long ago it was', async () => {
    const quiet = new ChangeHub(1);
    const other = createApp({ db, hub: quiet, webRoot: WEB, heartbeatMs: 50 });
    const beat = 'event: beat\ndata: 50\n\n';
    const opened = async () => {
      const reader = (await other.request('/api/events')).body!.getReader();
      // The second beat: all that is said as it opens has come.
      let text = await readUntil(reader, beat);
      if (text.split(beat).length < 3) text += await readUntil(reader, beat);
      await reader.cancel();
      return text;
    };
    expect(await opened()).not.toContain('event: missed');
    // Nobody listens as it changes: the page that opens its stream next still hears of it.
    quiet.notify([SID]);
    const text = await opened();
    const ago = /event: missed\ndata: \{"ago":(\d+)\}\n\n/.exec(text)?.[1];
    expect(Number(ago)).toBeLessThan(5000);
    expect(text).not.toContain('event: change');
  });

  test('HEAD /api/events answers its headers and keeps no listener (head.ts)', async () => {
    const res = await app.request('/api/events', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/event-stream');
    expect(hub.clients).toBe(0);
  });

  test('bursts of changes are folded into one event', async () => {
    const seen: number[] = [];
    const stop = hub.subscribe((at) => seen.push(at));
    for (let i = 0; i < 5; i++) hub.notify();
    await Bun.sleep(80);
    stop();
    expect(seen).toHaveLength(1);
  });

  test('a folded event names every session of the burst, or null when one named none', async () => {
    const seen: (string[] | null)[] = [];
    const stop = hub.subscribe((_at, sessions) => seen.push(sessions));
    hub.notify(['b']);
    hub.notify(['a', 'b']);
    await Bun.sleep(80);
    hub.notify(['a']);
    hub.notify();
    await Bun.sleep(80);
    stop();
    expect(seen).toEqual([['a', 'b'], null]);
  });

  test('writes from another process are noticed while a client listens', async () => {
    const stop = watchChanges({ db, hub, pollMs: 20, sweepMs: 60_000, debounceMs: 20 });
    const seen: number[] = [];
    const unsubscribe = hub.subscribe((at) => seen.push(at));
    try {
      await Bun.sleep(60);
      seen.length = 0;
      const other = new Database(dbPath());
      other.exec(
        "INSERT INTO items (session_id, kind, body, created_at) VALUES ('x', 'note', 'n', 1)",
      );
      other.close();
      const deadline = Date.now() + 2000;
      while (seen.length === 0 && Date.now() < deadline) await Bun.sleep(20);
      expect(seen.length).toBeGreaterThan(0);
    } finally {
      unsubscribe();
      stop();
    }
  });

  test('a session whose live file changes is read soon even while another one changes all the time', async () => {
    const dir = join(CLAUDE, 'sessions');
    mkdirSync(dir, { recursive: true });
    // Folded for 100 ms of quiet; the files are read at most 300 ms after a change however busy.
    const stop = watchChanges({
      db,
      hub,
      pollMs: 60_000,
      sweepMs: 60_000,
      debounceMs: 100,
      maxWaitMs: 300,
    });
    const busy = '99999999-0000-0000-0000-00000000000a';
    const quiet = '99999999-0000-0000-0000-00000000000b';
    const write = (name: string, sid: string, status: string, n = 0) =>
      writeFileSync(
        join(dir, name),
        JSON.stringify({ pid: process.pid, sessionId: sid, status, cwd: '/w/live', updatedAt: n }),
      );
    let writing = true;
    const writer = (async () => {
      for (let n = 1; writing; n++) {
        write('busy.json', busy, 'busy', n);
        await Bun.sleep(30);
      }
    })();
    try {
      await Bun.sleep(300);
      const from = Date.now();
      write('quiet.json', quiet, 'waiting');
      const deadline = from + 2500;
      while (store.getSession(db, quiet)?.status !== 'waiting' && Date.now() < deadline) {
        await Bun.sleep(20);
      }
      expect(store.getSession(db, quiet)?.status).toBe('waiting');
      // Read while the other file still changed every 30 ms, not once it stopped.
      expect(Date.now() - from).toBeLessThan(1500);
    } finally {
      writing = false;
      await writer;
      stop();
    }
  });

  test('a read of the live sessions folder that failed is made again by the next sweep', async () => {
    const dir = join(CLAUDE, 'sessions');
    mkdirSync(dir, { recursive: true });
    const sid = '99999999-0000-0000-0000-00000000000c';
    // Another process holds the store's write lock: the read waits 50 ms for it, then fails.
    db.sqlite.exec('PRAGMA busy_timeout = 50');
    const other = new Database(dbPath());
    other.exec('BEGIN IMMEDIATE');
    const errors = spyOn(console, 'error').mockImplementation(() => {});
    const stop = watchChanges({ db, hub, pollMs: 60_000, sweepMs: 150, debounceMs: 20 });
    try {
      writeFileSync(
        join(dir, 'locked.json'),
        JSON.stringify({ pid: process.pid, sessionId: sid, status: 'waiting', cwd: '/w/live' }),
      );
      const failed = Date.now() + 1500;
      while (errors.mock.calls.length < 2 && Date.now() < failed) await Bun.sleep(20);
      expect(errors.mock.calls.length).toBeGreaterThan(1);
      other.exec('COMMIT');
      // Nothing in the folder changes again: only the sweep can bring the status in.
      const deadline = Date.now() + 2000;
      while (store.getSession(db, sid)?.status !== 'waiting' && Date.now() < deadline) {
        await Bun.sleep(20);
      }
      expect(store.getSession(db, sid)?.status).toBe('waiting');
    } finally {
      stop();
      errors.mockRestore();
      other.close();
      db.sqlite.exec('PRAGMA busy_timeout = 15000');
    }
  });

  test('a change in the live sessions folder updates the board and notifies', async () => {
    const dir = join(CLAUDE, 'sessions');
    mkdirSync(dir, { recursive: true });
    const stop = watchChanges({ db, hub, pollMs: 60_000, sweepMs: 60_000, debounceMs: 20 });
    const seen: number[] = [];
    const unsubscribe = hub.subscribe((at) => seen.push(at));
    const sid = '99999999-0000-0000-0000-000000000009';
    try {
      await Bun.sleep(50);
      writeFileSync(
        join(dir, 'live.json'),
        JSON.stringify({ pid: process.pid, sessionId: sid, status: 'busy', cwd: '/w/live' }),
      );
      const deadline = Date.now() + 3000;
      while (store.getSession(db, sid) === null && Date.now() < deadline) await Bun.sleep(20);
      expect(store.getSession(db, sid)?.status).toBe('busy');
      while (seen.length === 0 && Date.now() < deadline) await Bun.sleep(20);
      expect(seen.length).toBeGreaterThan(0);
    } finally {
      unsubscribe();
      stop();
    }
  });
});
