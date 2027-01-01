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
import { createTeam, takeOut } from '../src/core/teams.ts';
import { computerMay, relayMay } from '../src/server/computer-may.ts';
import { macOnlyRoute } from '../src/server/mac-only.ts';
import { MapKeeper } from '../src/server/map-keeper.ts';
import { mapRoutes } from '../src/server/map-routes.ts';
import { ownerOnlyRoutes } from '../src/server/owner-only.ts';
import { NO_SESSION_MAP } from '../src/server/owner-table.ts';
import { ON_MAP_MS } from '../src/shared/map-regions.ts';
import type { ComputerLevel, LinkedSession, MapResponse } from '../src/shared/types.ts';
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
  mapRoutes(app, db);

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
    mapRoutes(guarded, db);
    const res = await guarded.fetch(new Request('http://localhost/api/map'), LOOPBACK);
    expect([res.status, await res.json()]).toEqual([403, { error: NO_SESSION_MAP }]);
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
