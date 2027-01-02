// Who is on the map, and in which region: a session stands with its team, else with its project, and
// one of a linked computer with that computer, never in two. Asked by the server, which keeps the
// places (src/core/map/places.ts), and by the page that draws them, so both name a region alike.
// docs/map.md.
import type { HostedSession, LinkedSession } from './types.ts';

/** A folder by its last name. */
export const folderName = (cwd: string): string => cwd.replace(/\/+$/, '').split('/').pop() || cwd;

/** A project's key: the project's id, else its folder's name (no known project holds it). */
export const projectKeyOf = (projectId: string | null | undefined, cwd: string): string =>
  projectId ? `p:${projectId}` : `f:${folderName(cwd)}`;

export const teamRegion = (teamId: string): string => `t:${teamId}`;
export const computerRegion = (computerId: string): string => `c:${computerId}`;

/** A session of this computer on the map. */
export const nodeKey = (hostedId: string): string => `s:${hostedId}`;
/** One of a linked computer's (LinkedSession.key). */
export const linkedNodeKey = (computerId: string, session: string): string =>
  `c:${computerId}/${session}`;

/** A session at rest stays on the map this long, faint; then its place is free. */
export const ON_MAP_MS = 24 * 60 * 60 * 1000;

type Rest = Pick<
  HostedSession,
  'archivedAt' | 'sleptAt' | 'exitedAt' | 'startedAt' | 'promptedAt' | 'createdAt'
> & { state: string };

/**
 * Whether a session of this computer is on the map: it runs, here or elsewhere, or it came to rest
 * less than a day ago. Never an archived one.
 */
export function onMap(s: Rest, elsewhere: boolean, now: number): boolean {
  if (s.archivedAt) return false;
  if (s.state === 'running' || elsewhere) return true;
  const last = Math.max(
    s.sleptAt ?? 0,
    s.exitedAt ?? 0,
    s.startedAt ?? 0,
    s.promptedAt ?? 0,
    s.createdAt,
  );
  return now - last < ON_MAP_MS;
}

/** The same of a linked computer's, by what that one says of it. */
export const linkedOnMap = (s: Pick<LinkedSession, 'state' | 'updatedAt'>, now: number): boolean =>
  s.state === 'running' ||
  s.state === 'elsewhere' ||
  (s.state !== 'ended' && now - s.updatedAt < ON_MAP_MS);
