// Where each session stands on the map, kept in the store (docs/map.md): the server works it out with
// src/shared/map-layout.ts as sessions come, go, join a team or leave one, and writes what changed.
// Nothing is written for being looked at, so a desk and a phone show one map. What the owner puts
// somewhere (`arrange`) stays there; Tidy up (`tidy`) lays all out anew and answers how it was.
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import {
  type MapPlaces,
  moveNode,
  moveRegion,
  NO_PLACES,
  type PlacedBy,
  place,
  soundPlaces,
  type ToPlace,
} from '../../shared/map-layout.ts';
import {
  computerRegion,
  linkedNodeKey,
  linkedOnMap,
  nodeKey,
  onMap,
  projectKeyOf,
  teamRegion,
} from '../../shared/map-regions.ts';
import type { LinkedSession, MapChange, MapResponse } from '../../shared/types.ts';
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

/** The sessions that stand where a person put them. */
export const putByHand = (db: Db): ReadonlySet<string> =>
  new Set(
    db
      .select({ key: t.mapPlaces.key })
      .from(t.mapPlaces)
      .where(and(eq(t.mapPlaces.placedBy, 'person'), isNotNull(t.mapPlaces.region)))
      .all()
      .map((r) => r.key),
  );

/**
 * Everybody who belongs on the map now, each with its region, and those at rest for longer whose
 * place a person chose (`held`, and `away` in the answer): it is kept for them.
 */
export function wantedNow(
  db: Db,
  { live, linked, now }: WhoNow,
  held: ReadonlySet<string> = putByHand(db),
): Wanted[] {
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
    .map((s) => ({
      ...s,
      away: !onMap(s, !!s.claudeSessionId && live.has(s.claudeSessionId), now),
    }))
    .filter((s) => !s.away || held.has(nodeKey(s.id)));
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
        ...(s.away ? { away: true } : {}),
      };
    }),
    ...linked.flatMap(({ computer, sessions }) =>
      sessions
        .map((s) => ({ key: linkedNodeKey(computer, s.key), away: !linkedOnMap(s, now) }))
        .filter((s) => !s.away || held.has(s.key))
        .map(
          ({ key, away }): Wanted => ({
            key,
            region: computerRegion(computer),
            // When it was made is not told: its key keeps the order the same each time.
            since: 0,
            ...(away ? { away: true } : {}),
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

const rowsNow = (db: Db): Row[] => db.select().from(t.mapPlaces).orderBy(t.mapPlaces.key).all();

/** The places as they were last written, each region before the later ones. */
export const readPlaces = (db: Db): MapPlaces => placesOf(rowsNow(db));

/**
 * The same, without the regions of teams that were ended and computers that are linked no more: one
 * that a person put somewhere is kept empty for its next session, and these get none.
 */
function lasting(db: Db, places: MapPlaces): MapPlaces {
  const [team, computer] = [teamRegion(''), computerRegion('')];
  const byHand = places.regions.filter((r) => r.by === 'person').map((r) => r.key);
  const ids = (prefix: string) =>
    byHand.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
  const [teams, computers] = [ids(team), ids(computer)];
  const here = new Set([
    ...(teams.length === 0
      ? []
      : db
          .select({ id: t.teams.id })
          .from(t.teams)
          .where(and(inArray(t.teams.id, teams), isNull(t.teams.dissolvedAt)))
          .all()
          .map((r) => teamRegion(r.id))),
    ...(computers.length === 0
      ? []
      : db
          .select({ id: t.computers.id })
          .from(t.computers)
          .where(and(inArray(t.computers.id, computers), isNull(t.computers.revokedAt)))
          .all()
          .map((r) => computerRegion(r.id))),
  ]);
  const over = new Set(
    byHand.filter((key) => (key.startsWith(team) || key.startsWith(computer)) && !here.has(key)),
  );
  return over.size === 0
    ? places
    : { ...places, regions: places.regions.filter((r) => !over.has(r.key)) };
}

/** What a row says, but for when it was written. */
const saysOf = ({ updatedAt: _, ...row }: Row): string => JSON.stringify(row);

/** Writes what is different from `before`, in the transaction that read it; true when anything was. */
function write(
  db: Db,
  before: readonly Row[],
  { regions, nodes }: MapPlaces,
  wanted: readonly Wanted[],
  now: number,
): boolean {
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
}

/** Gives everybody of `wanted` a place and lets go of the rest's; true when that changed anything. */
export const keepPlaces = (db: Db, wanted: readonly Wanted[], now = Date.now()): boolean =>
  atomic(db, () => {
    const before = rowsNow(db);
    return write(db, before, place(lasting(db, placesOf(before)), wanted), wanted, now);
  });

/** Why the owner's own change was not made: what it names is not there, or it lies on another. */
export type NotArranged = 'gone' | 'taken';

/**
 * What the owner puts elsewhere, on the places as they are at this moment: of two pages that move the
 * same session the later one wins, and neither undoes what the other moved besides. Null once done.
 */
export const arrange = (
  db: Db,
  change: MapChange,
  wanted: readonly Wanted[],
  now = Date.now(),
): NotArranged | null =>
  atomic(db, () => {
    const before = rowsNow(db);
    const current = place(lasting(db, placesOf(before)), wanted);
    let next: MapPlaces | null;
    if ('places' in change) {
      // Those who came, went or changed their team meanwhile are as they are now.
      next = soundPlaces(change.places) ? place(lasting(db, change.places), wanted) : null;
      if (!next) return 'taken';
    } else if ('node' in change) {
      next = moveNode(current, change.node, change);
      if (!next) return 'gone';
    } else {
      if (!current.regions.some((r) => r.key === change.region)) return 'gone';
      const shown = new Set(wanted.filter((w) => !w.away).map((w) => w.region));
      next = moveRegion(current, change.region, change, shown);
      if (!next) return 'taken';
    }
    write(db, before, next, wanted, now);
    return null;
  });

/** Everything laid out anew, as if all came today; how it was, for Undo. */
export const tidy = (db: Db, wanted: readonly Wanted[], now = Date.now()): MapPlaces =>
  atomic(db, () => {
    const before = rowsNow(db);
    write(db, before, place(NO_PLACES, wanted), wanted, now);
    return placesOf(before);
  });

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
