// Where each session stands on the map, kept in the store (docs/map.md): the server works it out with
// src/shared/map-layout.ts as sessions come, go, join a team or leave one, and writes what changed.
// No page writes here, and nothing is written for being looked at, so a desk and a phone show one map.
import { eq, inArray, isNull } from 'drizzle-orm';
import { type MapPlaces, type PlacedBy, place, type ToPlace } from '../../shared/map-layout.ts';
import {
  computerRegion,
  linkedNodeKey,
  linkedOnMap,
  nodeKey,
  onMap,
  projectKeyOf,
  teamRegion,
} from '../../shared/map-regions.ts';
import type { LinkedSession, MapResponse } from '../../shared/types.ts';
import { atomic, type Db } from '../db.ts';
import { projectIdsOf } from '../hosted-rows.ts';
import * as t from '../schema.ts';
import { startersOf } from '../session-cap.ts';
import { getSettings } from '../settings.ts';
import { teamPlaces, teamRules } from '../teams.ts';

/** What a linked computer runs, as last heard. */
export interface LinkedNow {
  computer: string;
  sessions: readonly Pick<LinkedSession, 'key' | 'state' | 'updatedAt'>[];
}

export interface WhoNow {
  /** The Claude sessions whose process runs now, here or in another terminal. */
  live: ReadonlyMap<string, unknown>;
  linked: readonly LinkedNow[];
  now: number;
}

/** A session that belongs on the map; `hostedId` of one of this computer. */
export interface Wanted extends ToPlace {
  hostedId?: string;
}

/** Everybody who belongs on the map now, each with its region. */
export function wantedNow(db: Db, { live, linked, now }: WhoNow): Wanted[] {
  const h = t.hostedSessions;
  const here = db
    .select({
      id: h.id,
      cwd: h.cwd,
      claudeSessionId: h.claudeSessionId,
      state: h.state,
      archivedAt: h.archivedAt,
      sleptAt: h.sleptAt,
      exitedAt: h.exitedAt,
      startedAt: h.startedAt,
      promptedAt: h.promptedAt,
      createdAt: h.createdAt,
    })
    .from(h)
    .where(isNull(h.archivedAt))
    .all()
    .filter((s) => onMap(s, !!s.claudeSessionId && live.has(s.claudeSessionId), now));
  const ids = here.map((s) => s.id);
  const teams =
    teamRules(getSettings(db)).teams === 'off' ? new Map<string, never>() : teamPlaces(db, ids);
  const projects = projectIdsOf(
    db,
    here.filter((s) => !teams.has(s.id)),
    now,
  );
  return [
    ...here.map((s): Wanted => {
      const team = teams.get(s.id);
      return {
        key: nodeKey(s.id),
        hostedId: s.id,
        region: team ? teamRegion(team.id) : projectKeyOf(projects.get(s.id), s.cwd),
        ...(team?.role === 'lead' ? { lead: true } : {}),
        since: s.createdAt,
      };
    }),
    ...linked.flatMap(({ computer, sessions }) =>
      sessions
        .filter((s) => linkedOnMap(s, now))
        .map(
          (s): Wanted => ({
            key: linkedNodeKey(computer, s.key),
            region: computerRegion(computer),
            // When it was made is not told: its key keeps the order the same each time.
            since: 0,
          }),
        ),
    ),
  ];
}

type Row = typeof t.mapPlaces.$inferSelect;

const byOf = (row: Row): { by?: PlacedBy } => (row.placedBy === 'person' ? { by: 'person' } : {});

function placesOf(rows: readonly Row[]): MapPlaces {
  const places: MapPlaces = { regions: [], nodes: [] };
  for (const r of rows) {
    if (r.region === null) {
      const { key, x, y, cols, rows } = r;
      places.regions.push({ key, x, y, cols, rows, ...byOf(r) });
    } else {
      places.nodes.push({ key: r.key, region: r.region, col: r.x, row: r.y, ...byOf(r) });
    }
  }
  return places;
}

/** The places as they were last written, each region before the later ones. */
export const readPlaces = (db: Db): MapPlaces =>
  placesOf(db.select().from(t.mapPlaces).orderBy(t.mapPlaces.key).all());

/** What a row says, but for when it was written. */
const saysOf = ({ updatedAt: _, ...row }: Row): string => JSON.stringify(row);

/** Gives everybody of `wanted` a place and lets go of the rest's; true when that changed anything. */
export function keepPlaces(db: Db, wanted: readonly Wanted[], now = Date.now()): boolean {
  return atomic(db, () => {
    const before = db.select().from(t.mapPlaces).orderBy(t.mapPlaces.key).all();
    const { regions, nodes } = place(placesOf(before), wanted);
    const hosted = new Map(wanted.map((w) => [w.key, w.hostedId ?? null]));
    const rows: Row[] = [
      ...regions.map(({ by = 'auto', ...r }) => ({
        ...r,
        hostedId: null,
        region: null,
        placedBy: by,
        updatedAt: now,
      })),
      ...nodes.map(({ key, region, col, row, by = 'auto' }) => ({
        key,
        hostedId: hosted.get(key) ?? null,
        region,
        x: col,
        y: row,
        cols: 0,
        rows: 0,
        placedBy: by,
        updatedAt: now,
      })),
    ];
    const was = new Map(before.map((r) => [r.key, r]));
    // Column by column in the table's order, so two rows that say the same read the same.
    const inOrder = (r: Row): Row => ({
      key: r.key,
      hostedId: r.hostedId,
      region: r.region,
      x: r.x,
      y: r.y,
      cols: r.cols,
      rows: r.rows,
      placedBy: r.placedBy,
      updatedAt: r.updatedAt,
    });
    const changed = rows.map(inOrder).filter((r) => {
      const old = was.get(r.key);
      was.delete(r.key);
      return !old || saysOf(inOrder(old)) !== saysOf(r);
    });
    const gone = [...was.keys()];
    if (gone.length > 0) {
      db.delete(t.mapPlaces).where(inArray(t.mapPlaces.key, gone)).run();
    }
    for (const row of changed) {
      db.insert(t.mapPlaces)
        .values(row)
        .onConflictDoUpdate({ target: t.mapPlaces.key, set: row })
        .run();
    }
    return gone.length + changed.length > 0;
  });
}

/** The map's own answer: the places, and who started whom of those on it. */
export function mapView(db: Db): MapResponse {
  const places = readPlaces(db);
  const ids = db
    .select({ id: t.mapPlaces.hostedId, claude: t.hostedSessions.claudeSessionId })
    .from(t.mapPlaces)
    .innerJoin(t.hostedSessions, eq(t.hostedSessions.id, t.mapPlaces.hostedId))
    .all();
  // A start may name its starter by the Claude session alone.
  const hostedOf = new Map(
    ids.flatMap(({ id, claude }) => (id && claude ? [[claude, id] as const] : [])),
  );
  const known = new Set(ids.map((r) => r.id));
  const starters: Record<string, string> = {};
  for (const [id, starter] of startersOf(
    db,
    ids.flatMap((r) => (r.id ? [r.id] : [])),
  )) {
    if (!starter.startsWith('session:')) continue;
    const by = starter.slice('session:'.length);
    const from = known.has(by) ? by : hostedOf.get(by);
    if (from && from !== id) starters[id] = from;
  }
  return { places, starters };
}
