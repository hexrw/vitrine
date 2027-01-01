// The map's places (docs/map.md). GET /api/map: where each session stands and who started whom, a read
// of the store and nothing else: the places are written by src/server/map-keeper.ts as sessions come
// and go. PUT /api/map/places: what the owner puts elsewhere, a session, a region, or all as it was
// (Undo). POST /api/map/tidy: all laid out anew. A paired device may do all three (mac-only.ts);
// never a linked computer, which has a map of its own, nor a Claude Code session, since the linked
// computers' sessions are on it and its places are the owner's (owner-table.ts).
import type { Hono } from 'hono';
import { type Db, storeVersion } from '../core/db.ts';
import { mapView, type NotArranged } from '../core/map/places.ts';
import type { MapPlaces, NodePlace, PlacedBy, RegionPlace } from '../shared/map-layout.ts';
import type { MapChange, MapTidied } from '../shared/types.ts';
import { KeptAnswer } from './kept-answer.ts';
import type { MapKeeper } from './map-keeper.ts';

const NOT_ARRANGED: Record<NotArranged, { status: 404 | 409; error: string }> = {
  gone: { status: 404, error: 'That is not on the map any more.' },
  taken: { status: 409, error: 'There is no room there: another group is in the way.' },
};
const NO_CHANGE =
  'a change names a session with its col and row, a region with its x and y, or all places';

/** More than any map has; a longer list is no map's. */
const MOST_REGIONS = 1000;
const MOST_NODES = 5000;
const KEY_LONGEST = 500;

type Body = Record<string, unknown>;

const isBody = (v: unknown): v is Body => typeof v === 'object' && v !== null && !Array.isArray(v);
const isKey = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= KEY_LONGEST;
const isWhole = (v: unknown): v is number => Number.isSafeInteger(v);
const byOf = (v: unknown): { by?: PlacedBy } => (v === 'person' ? { by: 'person' } : {});

function regionOf(v: unknown): RegionPlace | null {
  if (!isBody(v)) return null;
  const { key, x, y, cols, rows } = v;
  if (!isKey(key) || !isWhole(x) || !isWhole(y) || !isWhole(cols) || !isWhole(rows)) return null;
  return { key, x, y, cols, rows, ...byOf(v.by) };
}

function nodeOf(v: unknown): NodePlace | null {
  if (!isBody(v)) return null;
  const { key, region, col, row } = v;
  if (!isKey(key) || !isKey(region) || !isWhole(col) || !isWhole(row)) return null;
  return { key, region, col, row, ...byOf(v.by) };
}

function placesOf(v: unknown): MapPlaces | null {
  if (!isBody(v) || !Array.isArray(v.regions) || !Array.isArray(v.nodes)) return null;
  if (v.regions.length > MOST_REGIONS || v.nodes.length > MOST_NODES) return null;
  const regions = v.regions.map(regionOf);
  const nodes = v.nodes.map(nodeOf);
  return regions.every((r) => r !== null) && nodes.every((n) => n !== null)
    ? { regions, nodes }
    : null;
}

/** What a request asks to change; null when it says nothing that can be done. */
function changeOf(body: unknown): MapChange | null {
  if (!isBody(body)) return null;
  const { node, region, col, row, x, y } = body;
  if (isKey(node) && isWhole(col) && isWhole(row)) return { node, col, row };
  // Anywhere a pointer can let go of it: it is put on the map's own steps (moveRegion).
  if (isKey(region) && Number.isFinite(x) && Number.isFinite(y)) {
    return { region, x: Number(x), y: Number(y) };
  }
  const places = placesOf(body.places);
  return places && { places };
}

export function mapRoutes(app: Hono, db: Db, keeper: () => MapKeeper): void {
  const kept = new KeptAnswer();
  app.get('/api/map', (c) =>
    kept.respond(c, { key: storeVersion(db), build: () => ({ answer: mapView(db) }) }),
  );
  app.put('/api/map/places', async (c) => {
    const change = changeOf(await c.req.json().catch(() => null));
    if (!change) return c.json({ error: NO_CHANGE }, 400);
    const refused = keeper().arrange(change);
    if (refused)
      return c.json({ error: NOT_ARRANGED[refused].error }, NOT_ARRANGED[refused].status);
    return c.json(mapView(db));
  });
  app.post('/api/map/tidy', (c) => {
    const before = keeper().tidy();
    return c.json({ before, map: mapView(db) } satisfies MapTidied);
  });
}
