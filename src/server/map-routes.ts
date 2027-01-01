// GET /api/map (docs/map.md): where each session stands on the map, and who started whom. A read of
// the store and nothing else: the places are written by src/server/map-keeper.ts as sessions come
// and go. A paired device may read it (mac-only.ts); never a linked computer, which has a map of its
// own, nor a Claude Code session, since the linked computers' sessions are on it (owner-table.ts).
import type { Hono } from 'hono';
import { type Db, storeVersion } from '../core/db.ts';
import { mapView } from '../core/map/places.ts';
import { KeptAnswer } from './kept-answer.ts';

export function mapRoutes(app: Hono, db: Db): void {
  const kept = new KeptAnswer();
  app.get('/api/map', (c) =>
    kept.respond(c, { key: storeVersion(db), build: () => ({ answer: mapView(db) }) }),
  );
}
