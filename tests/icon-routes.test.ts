import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, newId, open } from '../src/core/db.ts';
import { IconSource } from '../src/core/icon-source.ts';
import { setSessionIcon } from '../src/core/icon-store.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type {
  BoardResponse,
  IconSearchResponse,
  IconSuggestResponse,
  IconsResponse,
  ProjectsResponse,
} from '../src/shared/types.ts';
import { type FakeCdn, fakeIconCdn } from './fake-icon-cdn.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-icon-routes-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

let db: Db;
let cdn: FakeCdn;
let app: ReturnType<typeof createApp>;
const notified: (string[] | null)[] = [];
const PROJECT = newId();

beforeAll(() => {
  db = open();
  cdn = fakeIconCdn();
  const hub = new ChangeHub(20);
  hub.subscribe((_at, sessions) => notified.push(sessions));
  const icons = new IconSource({
    dir: join(HOME, 'icons-of-the-first-app'),
    cdn: cdn.url,
    timeoutMs: 2000,
    allowed: () => fetching,
  });
  app = createApp({ db, hub, webRoot: join(HOME, 'web'), icons });
  db.insert(t.projects).values({ id: PROJECT, name: 'shop', createdAt: 1, updatedAt: 1 }).run();
  store.ensureSession(db, 's-cart', { cwd: '/Users/me/Work/shop' });
  db.update(t.sessions)
    .set({ name: 'Fix the cart total bug', projectId: PROJECT, updatedAt: Date.now() })
    .run();
  // A new store takes over 50 migrations, each written to disk: past the default 5 s on a busy CI.
}, 30_000);
afterAll(() => {
  cdn.stop();
  rmSync(HOME, { recursive: true, force: true });
});

let fetching = true;
const get = (path: string, headers: Record<string, string> = {}) =>
  app.request(path, { headers: { Host: 'localhost', ...headers } });
const send = (method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { Host: 'localhost', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe('GET /api/icons: the drawings for the rows on screen, in one request', () => {
  test('fetched once from the CDN; the browser keeps an answer where every name drew', async () => {
    const res = await get('/api/icons?names=lucide:bug,lucide:rocket');
    expect(res.status).toBe(200);
    const body = (await res.json()) as IconsResponse;
    expect(Object.keys(body.icons)).toEqual(['lucide:bug', 'lucide:rocket']);
    expect(body.icons['lucide:bug']?.body).toContain('<circle');
    expect(body.pending).toEqual([]);
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=604800, immutable');
    const etag = res.headers.get('ETag') ?? '';
    expect(etag).not.toBe('');
    // The same names again: unchanged, 304 without a body, and no second request to the CDN.
    const again = await get('/api/icons?names=lucide:bug,lucide:rocket', { 'If-None-Match': etag });
    expect(again.status).toBe(304);
    expect(cdn.asked.filter((a) => a.path.includes('lucide'))).toHaveLength(1);
  });

  test('a name that cannot draw is null, and that answer is not kept by the browser', async () => {
    const res = await get('/api/icons?names=lucide:bug,lucide:evil,nope:x');
    const body = (await res.json()) as IconsResponse;
    expect(body.icons['lucide:evil']).toBeNull();
    expect(body.icons['nope:x']).toBeNull();
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  test('with fetching off a set not kept draws nothing and nothing is asked', async () => {
    fetching = false;
    const before = cdn.asked.length;
    const body = (await (await get('/api/icons?names=tabler:bug')).json()) as IconsResponse;
    expect(body.icons['tabler:bug']).toBeNull();
    expect(cdn.asked.length).toBe(before);
    fetching = true;
  });
});

describe('search and suggestions', () => {
  test('search answers names across the sets asked, and how many it could search', async () => {
    const res = await get('/api/icons/search?q=bug&set=lucide,tabler&limit=5');
    const body = (await res.json()) as IconSearchResponse;
    expect(body.names).toEqual(['lucide:bug', 'tabler:bug', 'lucide:bug-off']);
    expect(body).toMatchObject({ searched: 2, sets: 2, offline: false });
  });

  test('suggestions fit the session’s words, colours least used in its project first', async () => {
    const body = (await (
      await get('/api/icons/suggest?session=s-cart')
    ).json()) as IconSuggestResponse;
    expect(body.names.slice(0, 2)).toEqual(['lucide:wrench', 'lucide:bandage']);
    expect(body.names).toContain('lucide:shopping-cart');
    expect(body.names).toContain('lucide:bug');
    expect(body.colors).toHaveLength(13);
  });
});

describe('the owner chooses a session’s and a project’s icon', () => {
  test('a session: shown on the board and kept from the session’s own later pick', async () => {
    expect(setSessionIcon(db, 's-cart', { name: 'lucide:bug', color: 'teal' }, 'agent')).toBe(
      'set',
    );
    expect(
      (await send('PUT', '/api/sessions/s-cart/icon', { name: 'lucide:rocket', color: 'violet' }))
        .status,
    ).toBe(200);
    await Bun.sleep(60); // the hub gathers changes for 20 ms
    expect(notified.at(-1)).toEqual(['s-cart']);
    const board = (await (await get('/api/sessions')).json()) as BoardResponse;
    expect(board.sessions.find((s) => s.id === 's-cart')?.icon).toEqual({
      name: 'lucide:rocket',
      color: 'violet',
      by: 'owner',
    });
    expect(setSessionIcon(db, 's-cart', { name: 'lucide:house', color: 'red' }, 'agent')).toBe(
      'kept',
    );
    // Let the session choose: its own pick shows again.
    expect((await send('DELETE', '/api/sessions/s-cart/icon')).status).toBe(200);
    expect(store.getSession(db, 's-cart')?.icon).toEqual({
      name: 'lucide:bug',
      color: 'teal',
      by: 'agent',
    });
  });

  test('a bad choice is refused with why; an unknown session is 404', async () => {
    const bad = await send('PUT', '/api/sessions/s-cart/icon', {
      name: 'lucide:bug',
      color: '#ff0000',
    });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toStartWith('color: one of red');
    expect(
      (await send('PUT', '/api/sessions/s-cart/icon', { name: 'evil:x', color: 'red' })).status,
    ).toBe(400);
    expect(
      (await send('PUT', '/api/sessions/nobody/icon', { name: 'lucide:bug', color: 'red' })).status,
    ).toBe(404);
  });

  test('a project: its icon comes with every project the server sends, and goes back to the default', async () => {
    expect(
      (await send('PUT', `/api/projects/${PROJECT}/icon`, { name: 'lucide:house', color: 'gold' }))
        .status,
    ).toBe(200);
    const projects = (await (await get('/api/projects')).json()) as ProjectsResponse;
    expect(projects.projects.find((p) => p.id === PROJECT)?.icon).toEqual({
      name: 'lucide:house',
      color: 'gold',
      by: 'owner',
    });
    const board = (await (await get('/api/sessions')).json()) as BoardResponse;
    expect(board.projects?.find((p) => p.id === PROJECT)?.icon?.name).toBe('lucide:house');
    expect((await send('DELETE', `/api/projects/${PROJECT}/icon`)).status).toBe(200);
    expect(
      ((await (await get('/api/projects')).json()) as ProjectsResponse).projects.find(
        (p) => p.id === PROJECT,
      )?.icon,
    ).toBeUndefined();
  });
});

describe('the server’s own source follows the setting', () => {
  test('Fetch icons off: nothing is asked and nothing new draws; on: the set is fetched', async () => {
    process.env.VITRINE_ICON_CDN = cdn.url;
    const own = createApp({ db, hub: new ChangeHub(20), webRoot: join(HOME, 'web') });
    const ask = async () =>
      (await (
        await own.request('/api/icons?names=tabler:database', { headers: { Host: 'localhost' } })
      ).json()) as IconsResponse;
    setSettings(db, { iconFetch: false });
    const before = cdn.asked.length;
    expect((await ask()).icons['tabler:database']).toBeNull();
    expect(cdn.asked.length).toBe(before);
    setSettings(db, { iconFetch: true });
    expect((await ask()).icons['tabler:database']?.body).toContain('M12 6');
    expect(cdn.asked.length).toBe(before + 1);
  });
});
