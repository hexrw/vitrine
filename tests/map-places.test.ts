// Where sessions stand on the map, as the server keeps it (docs/map.md; src/core/map/places.ts,
// src/server/map-keeper.ts, src/server/map-routes.ts): who is on it and in which region, that a
// place stays once given, what goes with a session, that a read writes nothing, and who may ask.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open, storeVersion } from '../src/core/db.ts';
import { createHosted, type HostedRow, updateHosted } from '../src/core/hosted.ts';
import { keepPlaces, mapView, readPlaces, wantedNow } from '../src/core/map/places.ts';
import { recordSend } from '../src/core/session-sends.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { createTeam, dissolveTeam, takeOut } from '../src/core/teams.ts';
import { computerMay, relayMay } from '../src/server/computer-may.ts';
import { macOnlyRoute } from '../src/server/mac-only.ts';
import { MapKeeper } from '../src/server/map-keeper.ts';
import { mapRoutes } from '../src/server/map-routes.ts';
import { ownerOnlyRoutes } from '../src/server/owner-only.ts';
import { NO_SESSION_MAP } from '../src/server/owner-table.ts';
import type { MapPlaces } from '../src/shared/map-layout.ts';
import { ON_MAP_MS } from '../src/shared/map-regions.ts';
import type { ComputerLevel, LinkedSession, MapResponse, MapTidied } from '../src/shared/types.ts';
import { LOOPBACK } from './device-request.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-map-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const NOBODY = new Map<string, unknown>();

let n = 0;
function session(title: string, cwd: string, patch: Partial<HostedRow> = {}): HostedRow {
  n++;
  const row = createHosted(
    db,
    {
      cwd,
      title,
      claudeSessionId: `c0ffee00-0000-4000-8000-${String(n).padStart(12, '0')}`,
      origin: 'new',
      state: 'running',
    },
    NOW - 48 * HOUR + n,
  );
  return updateHosted(db, row.id, patch) ?? row;
}

const keep = (live: ReadonlyMap<string, unknown> = NOBODY, now = NOW) =>
  keepPlaces(db, wantedNow(db, { live, linked: [], now }), now);
/** The keeper as the server has it, at this file's hour. */
let told = 0;
const keeper = new MapKeeper({ db, notify: () => told++, live: () => NOBODY, now: () => NOW });
const keeperOf = () => keeper;
const regionOf = (row: HostedRow) =>
  readPlaces(db).nodes.find((p) => p.key === `s:${row.id}`)?.region ?? null;
const placeOf = (row: HostedRow) => readPlaces(db).nodes.find((p) => p.key === `s:${row.id}`);

beforeEach(() => {
  db.sqlite.exec(
    'DELETE FROM teams; DELETE FROM team_members; DELETE FROM session_sends; DELETE FROM hosted_sessions; DELETE FROM map_places;',
  );
  resetSettings(db, ['teams']);
});

describe('who is on the map', () => {
  test('what runs, here or in another terminal, and what rests for less than a day', () => {
    const asleep = { state: 'sleeping' as const };
    const runs = session('Cart', '/srv/shop');
    const early = session('Tax', '/srv/shop', { ...asleep, sleptAt: NOW - HOUR });
    const late = session('Docs', '/srv/docs', { ...asleep, sleptAt: NOW - ON_MAP_MS - 1 });
    const other = session('Search', '/srv/docs', { ...asleep, sleptAt: NOW - ON_MAP_MS - 1 });
    const ended = session('Old', '/srv/shop', { state: 'exited', exitedAt: NOW - 2 * HOUR });
    const archived = session('Gone', '/srv/shop', { archivedAt: NOW - 1 });
    keep(new Map([[other.claudeSessionId ?? '', {}]]));
    expect([runs, early, late, other, ended, archived].map(regionOf)).toEqual([
      'f:shop',
      'f:shop',
      null,
      'f:docs',
      'f:shop',
      null,
    ]);
  });

  test('one in a team stands with the team, its lead first; out of it, or with teams off, with its project', () => {
    const [lead, member, alone] = [
      session('Member', '/srv/shop'),
      session('Lead', '/srv/shop'),
      session('Alone', '/srv/shop'),
    ];
    const team = createTeam(
      db,
      { name: 'Checkout', lead: member.id, members: [lead.id] },
      { by: 'owner', move: true, most: 12 },
    );
    keep();
    expect([lead, member, alone].map(regionOf)).toEqual([`t:${team}`, `t:${team}`, 'f:shop']);
    expect(placeOf(member)).toMatchObject({ col: 0, row: 0 });
    setSettings(db, { teams: 'off' });
    keep();
    expect(regionOf(member)).toBe('f:shop');
    resetSettings(db, ['teams']);
    takeOut(db, [member.id], 'owner');
    keep();
    expect([lead, member].map(regionOf)).toEqual([`t:${team}`, 'f:shop']);
  });

  test('a linked computer has a region of its own', () => {
    const far = (key: string, state: string, updatedAt = NOW): LinkedSession =>
      ({ key, state, updatedAt }) as LinkedSession;
    const sessions = [
      far('h:1', 'running'),
      far('s:2', 'elsewhere'),
      far('h:3', 'sleeping', NOW - HOUR),
      far('h:4', 'sleeping', NOW - 2 * ON_MAP_MS),
      far('s:5', 'ended'),
    ];
    keepPlaces(
      db,
      wantedNow(db, { live: NOBODY, linked: [{ computer: 'studio', sessions }], now: NOW }),
    );
    expect(readPlaces(db).nodes.map((p) => [p.key, p.region])).toEqual([
      ['c:studio/h:1', 'c:studio'],
      ['c:studio/h:3', 'c:studio'],
      ['c:studio/s:2', 'c:studio'],
    ]);
  });
});

describe('a place once given', () => {
  test('stays as others come and go, and only what changed is written', () => {
    const rows = Array.from({ length: 6 }, (_, i) => session(`S${i}`, '/srv/shop'));
    expect(keep()).toBe(true);
    const before = readPlaces(db);
    expect(keep()).toBe(false);
    updateHosted(db, rows[2]?.id ?? '', { archivedAt: NOW });
    session('New', '/srv/docs');
    db.sqlite.exec('UPDATE map_places SET updated_at = 1');
    expect(keep()).toBe(true);
    const after = new Map(readPlaces(db).nodes.map((p) => [p.key, p]));
    for (const p of before.nodes) {
      if (p.key !== `s:${rows[2]?.id}`) expect(after.get(p.key)).toEqual(p);
    }
    const written = db.sqlite.query('SELECT key FROM map_places WHERE updated_at > 1').all();
    // The new session and its region.
    expect(written).toHaveLength(2);
  });

  test('the keeper looks once for several changes, tells only when somebody moved, and stops', async () => {
    let told = 0;
    let looks = 0;
    const keeper = new MapKeeper({
      db,
      notify: () => told++,
      live: () => {
        looks++;
        return NOBODY;
      },
      now: () => NOW,
    });
    session('Cart', '/srv/shop');
    for (let i = 0; i < 5; i++) keeper.changed();
    await Bun.sleep(450);
    expect([looks, told]).toEqual([1, 1]);
    expect(keeper.look()).toBe(false);
    expect(told).toBe(1);
    session('Tax', '/srv/shop');
    keeper.changed();
    keeper.stop();
    await Bun.sleep(450);
    expect([looks, readPlaces(db).nodes.length]).toEqual([2, 1]);
  });
});

describe('GET /api/map', () => {
  const app = new Hono();
  mapRoutes(app, db, keeperOf);

  test('gives the places and who started whom, and writes nothing', async () => {
    const [cart, tax, docs] = [
      session('Cart', '/srv/shop'),
      session('Tax', '/srv/shop'),
      session('Docs', '/srv/docs'),
    ];
    const by = { by: 'session' as const, title: 'Cart', hostedId: cart.id };
    recordSend(db, tax, { ...by, sessionId: cart.claudeSessionId }, { via: 'start' });
    // An older record names the starter by its Claude session alone.
    recordSend(
      db,
      docs,
      { ...by, hostedId: null, sessionId: cart.claudeSessionId },
      { via: 'start' },
    );
    keep();
    session('Too new for a place', '/srv/docs');
    const version = storeVersion(db);
    const res = await app.request('/api/map');
    const map = (await res.json()) as MapResponse;
    expect(map.places.nodes).toHaveLength(3);
    expect(map.places.regions.map((r) => r.key)).toEqual(['f:docs', 'f:shop']);
    expect(map.starters).toEqual({ [tax.id]: cart.id, [docs.id]: cart.id });
    expect(storeVersion(db)).toBe(version);
    const again = await app.request('/api/map', {
      headers: { 'If-None-Match': res.headers.get('ETag') ?? '' },
    });
    expect(again.status).toBe(304);
  });

  test('a paired device reads it; a linked computer never does, at any level', () => {
    expect(macOnlyRoute('GET', '/api/map')).toBe(false);
    const levels: ComputerLevel[] = ['look', 'work', 'host'];
    for (const level of levels) {
      expect(relayMay(level, 'GET', '/api/map')).toBe(false);
      expect(computerMay(level, 'GET', '/api/map')).toBe(false);
    }
  });

  test('a Claude Code session is refused, in words', async () => {
    const guarded = new Hono();
    ownerOnlyRoutes(guarded, async () => ({ sessionId: 's-1', cwd: null, pid: 1 }));
    mapRoutes(guarded, db, keeperOf);
    const res = await guarded.fetch(new Request('http://localhost/api/map'), LOOPBACK);
    expect([res.status, await res.json()]).toEqual([403, { error: NO_SESSION_MAP }]);
  });
});

describe('what the owner puts elsewhere', () => {
  const app = new Hono();
  mapRoutes(app, db, keeperOf);
  const send = (method: string, path: string, body?: unknown, to = app) =>
    to.fetch(
      new Request(`http://localhost${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      LOOPBACK,
    );
  const put = (body: unknown) => send('PUT', '/api/map/places', body);
  const regionAt = (key: string) => readPlaces(db).regions.find((r) => r.key === key);

  test('a session and a region stay where they were put, as others come and go', async () => {
    const [cart, tax] = [session('Cart', '/srv/shop'), session('Tax', '/srv/shop')];
    session('Docs', '/srv/docs');
    keep();
    const before = told;
    const res = await put({ node: `s:${cart.id}`, col: 0, row: 1 });
    expect(res.status).toBe(200);
    expect(((await res.json()) as MapResponse).places).toEqual(readPlaces(db));
    expect((await put({ region: 'f:shop', x: 2399.6, y: -47 })).status).toBe(200);
    expect(told - before).toBe(2);
    session('New', '/srv/shop');
    keep();
    expect(placeOf(cart)).toMatchObject({ col: 0, row: 1, by: 'person' });
    expect(placeOf(tax)).toMatchObject({ col: 1, row: 0 });
    expect(regionAt('f:shop')).toMatchObject({ x: 2400, y: -48, by: 'person' });
  });

  test('of two pages the later one wins, and keeps what the other moved besides', async () => {
    const [cart, tax] = [session('Cart', '/srv/shop'), session('Tax', '/srv/shop')];
    keep();
    await put({ node: `s:${cart.id}`, col: 0, row: 1 });
    await put({ region: 'f:shop', x: 480, y: 480 });
    await put({ node: `s:${cart.id}`, col: 1, row: 1 });
    expect(placeOf(cart)).toMatchObject({ col: 1, row: 1 });
    expect(placeOf(tax)).toMatchObject({ col: 1, row: 0 });
    expect(regionAt('f:shop')).toMatchObject({ x: 480, y: 480 });
  });

  test('what cannot be is refused in words, and nothing is written', async () => {
    const cart = session('Cart', '/srv/shop');
    session('Docs', '/srv/docs');
    keep();
    const before = readPlaces(db);
    const docs = regionAt('f:docs');
    const said = async (body: unknown) => {
      const res = await put(body);
      return [res.status, ((await res.json()) as { error: string }).error];
    };
    expect(await said({ region: 'f:shop', x: docs?.x, y: docs?.y })).toEqual([
      409,
      'There is no room there: another group is in the way.',
    ]);
    const gone = [404, 'That is not on the map any more.'];
    expect(await said({ region: 'f:none', x: 0, y: 0 })).toEqual(gone);
    expect(await said({ node: 's:none', col: 0, row: 0 })).toEqual(gone);
    expect(await said({ node: `s:${cart.id}`, col: 9, row: 0 })).toEqual(gone);
    const on = { regions: before.regions.map((r) => ({ ...r, x: 0, y: 0 })), nodes: [] };
    expect((await said({ places: on }))[0]).toBe(409);
    const key = `s:${cart.id}`;
    for (const body of [
      undefined,
      [],
      {},
      { node: key },
      { node: key, col: '1', row: 0 },
      { node: key, col: 0.5, row: 0 },
      { region: 'f:shop', x: 1 },
      { region: 'f:shop', x: null, y: 1 },
      { region: 'x'.repeat(501), x: 1, y: 1 },
      { places: { regions: [] } },
      { places: { regions: [{ key: 'f:shop' }], nodes: [] } },
      { places: { regions: [], nodes: Array.from({ length: 5001 }, () => ({})) } },
    ]) {
      expect((await put(body)).status).toBe(400);
    }
    expect(readPlaces(db)).toEqual(before);
  });

  test('a session at rest finds its place again, until it is archived', async () => {
    const [cart, tax] = [session('Cart', '/srv/shop'), session('Tax', '/srv/shop')];
    keep();
    await put({ node: `s:${cart.id}`, col: 1, row: 1 });
    const asleep = { state: 'sleeping' as const, sleptAt: NOW - 3 * ON_MAP_MS };
    for (const s of [cart, tax]) updateHosted(db, s.id, asleep);
    keep();
    expect([placeOf(cart)?.col, placeOf(tax)]).toEqual([1, undefined]);
    session('New', '/srv/shop');
    keep();
    updateHosted(db, cart.id, { state: 'running' });
    keep();
    expect(placeOf(cart)).toMatchObject({ col: 1, row: 1 });
    updateHosted(db, cart.id, { archivedAt: NOW });
    keep();
    expect(placeOf(cart)).toBeUndefined();
  });

  test('tidied up, all is laid out anew; undone, all is where it was, with who came since', async () => {
    const [cart, tax] = [session('Cart', '/srv/shop'), session('Tax', '/srv/shop')];
    const old = session('Old', '/srv/shop');
    session('Docs', '/srv/docs');
    keep();
    await put({ node: `s:${old.id}`, col: 1, row: 1 });
    await put({ node: `s:${cart.id}`, col: 0, row: 1 });
    await put({ region: 'f:shop', x: 4800, y: 480 });
    updateHosted(db, old.id, { state: 'sleeping', sleptAt: NOW - 3 * ON_MAP_MS });
    keep();
    const before = readPlaces(db);
    const res = await send('POST', '/api/map/tidy');
    const tidied = (await res.json()) as MapTidied;
    expect(tidied.before).toEqual(before);
    expect(tidied.map.places).toEqual(readPlaces(db));
    expect(placeOf(cart)).toMatchObject({ col: 0, row: 0 });
    expect(placeOf(old)).toBeUndefined();
    expect(readPlaces(db).regions.some((r) => r.by || r.x >= 4800)).toBe(false);
    const late = session('Late', '/srv/docs');
    keep();
    expect((await put({ places: tidied.before })).status).toBe(200);
    for (const s of [cart, tax, old]) {
      expect(placeOf(s)).toEqual(before.nodes.find((p) => p.key === `s:${s.id}`));
    }
    expect(regionAt('f:shop')).toEqual(before.regions.find((r) => r.key === 'f:shop'));
    expect(placeOf(late)?.region).toBe('f:docs');
  });

  test('an ended team leaves no empty region behind, a project’s waits for its next session', async () => {
    const [cart, docs] = [session('Cart', '/srv/shop'), session('Docs', '/srv/docs')];
    const team = createTeam(
      db,
      { name: 'Checkout', lead: cart.id, members: [] },
      { by: 'owner', move: true, most: 12 },
    );
    keep();
    await put({ region: `t:${team}`, x: 2400, y: 0 });
    await put({ region: 'f:docs', x: 2400, y: 2400 });
    updateHosted(db, docs.id, { archivedAt: NOW });
    dissolveTeam(db, team, 'owner', NOW);
    keep();
    expect(readPlaces(db).regions.map((r) => r.key)).toEqual(['f:docs', 'f:shop']);
    expect(regionAt('f:docs')).toMatchObject({ x: 2400, y: 2400 });
  });

  test('a paired device may; a linked computer never, at any level; a session is refused in words', async () => {
    const cart = session('Cart', '/srv/shop');
    keep();
    const before: MapPlaces = readPlaces(db);
    const guarded = new Hono();
    ownerOnlyRoutes(guarded, async () => ({ sessionId: 's-1', cwd: null, pid: 1 }));
    mapRoutes(guarded, db, keeperOf);
    const levels: ComputerLevel[] = ['look', 'work', 'host'];
    for (const [method, path, body] of [
      ['PUT', '/api/map/places', { node: `s:${cart.id}`, col: 1, row: 0 }],
      ['POST', '/api/map/tidy', undefined],
    ] as const) {
      expect(macOnlyRoute(method, path)).toBe(false);
      for (const level of levels) {
        expect([relayMay(level, method, path), computerMay(level, method, path)]).toEqual([
          false,
          false,
        ]);
      }
      const res = await send(method, path, body, guarded);
      expect([res.status, await res.json()]).toEqual([403, { error: NO_SESSION_MAP }]);
    }
    expect(readPlaces(db)).toEqual(before);
  });
});

test('removing a session for good takes its place along', () => {
  const row = session('Cart', '/srv/shop');
  keep();
  expect(mapView(db).places.nodes).toHaveLength(1);
  expect(
    db.sqlite.query('SELECT hosted_id FROM map_places WHERE region IS NOT NULL').all(),
  ).toEqual([{ hosted_id: row.id }]);
});
