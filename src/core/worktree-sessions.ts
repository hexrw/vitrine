// Which sessions work or worked in each folder, for the worktrees (docs/worktrees.md): the board's,
// and those Vitrine runs, one entry for a session that is both.
import { realpathSync } from 'node:fs';
import type { WorktreeSession } from '../shared/types.ts';
import type { Db } from './db.ts';
import { givenTitles } from './given-titles.ts';
import { HOST } from './paths.ts';
import { holds } from './worktree-verdict.ts';

export interface SessionPlace extends WorktreeSession {
  /** Its folders: where it runs or ran, and where Vitrine would wake it. */
  cwds: string[];
}

interface Row {
  id: string;
  cwd: string | null;
  title: string | null;
  status: string;
  archived: number;
  at: number;
  hostedCwd: string | null;
  hostedState: string | null;
  hostedArchivedAt: number | null;
}

const stateOf = (r: Row): WorktreeSession['state'] => {
  if (r.status !== 'ended' || r.hostedState === 'running') return 'running';
  if (r.archived || r.hostedArchivedAt !== null) return 'archived';
  return r.hostedState === 'sleeping' ? 'resting' : 'ended';
};

/** Every session of this computer with a folder. */
export function sessionPlaces(db: Db): SessionPlace[] {
  const rows = db.sqlite
    .query(
      `SELECT s.id AS id, s.cwd AS cwd, COALESCE(h.title, s.name) AS title,
              COALESCE(s.status, 'ended') AS status, s.archived AS archived,
              MAX(COALESCE(a.ended_at, 0), COALESCE(h.prompted_at, 0),
                  CASE WHEN a.ended_at IS NULL OR s.status <> 'ended'
                       THEN COALESCE(s.updated_at, s.started_at, 0) ELSE 0 END) AS at,
              h.cwd AS hostedCwd, h.state AS hostedState, h.archived_at AS hostedArchivedAt
         FROM sessions s
         LEFT JOIN activity a ON a.session_id = s.id
         LEFT JOIN hosted_sessions h ON h.claude_session_id = s.id
        WHERE s.host = ?1
       UNION ALL
       SELECT COALESCE(h.claude_session_id, h.id), NULL, h.title, 'ended', 0,
              MAX(COALESCE(h.prompted_at, 0), COALESCE(h.started_at, 0)),
              h.cwd, h.state, h.archived_at
         FROM hosted_sessions h
        WHERE h.claude_session_id IS NULL
           OR NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = h.claude_session_id AND s.host = ?1)`,
    )
    .all(HOST) as Row[];
  const given = givenTitles(db);
  return rows
    .map((r) => ({
      id: r.id,
      title: given.get(r.id) ?? r.title,
      state: stateOf(r),
      lastAt: r.at > 0 ? r.at : null,
      cwds: [...new Set([r.cwd, r.hostedCwd].filter((x): x is string => !!x))],
    }))
    .filter((r) => r.cwds.length > 0);
}

/** Says of a folder whose links are followed whether it lies in a tree, which git names that way. */
export function placed(): (cwd: string, tree: string) => boolean {
  const real = new Map<string, string>();
  const follow = (cwd: string): string => {
    const known = real.get(cwd);
    if (known !== undefined) return known;
    let path = cwd;
    try {
      path = realpathSync(cwd);
    } catch {
      // gone: as it was written
    }
    real.set(cwd, path);
    return path;
  };
  const under = (path: string, tree: string) => path === tree || path.startsWith(`${tree}/`);
  return (cwd, tree) => under(cwd, tree) || under(follow(cwd), tree);
}

/**
 * The sessions of each tree, those that hold it first and then the newest. One in a worktree that
 * lies inside another tree (`.claude/worktrees` in the main checkout) is the inner one's.
 */
export function sessionsByTree(
  places: readonly SessionPlace[],
  trees: readonly string[],
): Map<string, SessionPlace[]> {
  const inside = placed();
  const deepest = [...trees].sort((a, b) => b.length - a.length);
  const out = new Map<string, SessionPlace[]>(trees.map((path) => [path, []]));
  for (const place of places) {
    const at = new Set(
      place.cwds
        .map((cwd) => deepest.find((tree) => inside(cwd, tree)))
        .filter((x): x is string => x !== undefined),
    );
    for (const tree of at) out.get(tree)?.push(place);
  }
  for (const list of out.values()) {
    list.sort(
      (a, b) =>
        Number(holds(b.state)) - Number(holds(a.state)) || (b.lastAt ?? 0) - (a.lastAt ?? 0),
    );
  }
  return out;
}
