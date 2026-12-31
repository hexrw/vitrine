// Teams from the pages (docs/teams.md), on the terminals bridge's app so every one gets its checks:
// a team with who is and was in it, making one, its name, goal and icon, who is in it and who leads
// it, ending it and taking that back. All writes are the owner's (owner-table.ts); a session has
// `vitrine team` (src/cli/team.ts), whose rules are in src/core/teams.ts. No daemon is asked: a team
// changes nothing of a session.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { getSettings } from '../core/settings.ts';
import {
  changeMembers,
  createTeam,
  dissolveTeam,
  editTeam,
  getTeam,
  restoreTeam,
  TeamError,
  teamRules,
  teamView,
} from '../core/teams.ts';
import type { TeamResponse } from '../shared/types.ts';

export const TEAMS_PREFIX = '/api/teams';

type Body = Record<string, unknown>;

const list = (body: Body, key: string): unknown[] | undefined => {
  const value = body[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) {
    throw new TeamError(`${key}: a list of session ids`);
  }
  return value;
};

/** A session's id, null for none, undefined when it is not named. */
const lead = (body: Body): string | null | undefined => {
  if (body.lead === undefined || body.lead === null) return body.lead;
  if (typeof body.lead !== 'string') throw new TeamError('lead: a session id, or null for none');
  return body.lead;
};

export function teamRoutes(
  app: Hono,
  db: Db,
  readBody: (req: Request) => Promise<Body>,
  notify: () => void,
): void {
  const rules = () => teamRules(getSettings(db));
  const answer = async (
    c: Context,
    run: (body: Body, most: number) => string,
    status: 200 | 201 = 200,
  ) => {
    const { teams, most } = rules();
    const read = c.req.method === 'GET';
    try {
      if (teams === 'off') throw new TeamError('teams are off (Settings, Sessions: Teams)', 409);
      const id = run(read || c.req.method === 'DELETE' ? {} : await readBody(c.req.raw), most);
      if (!read) notify();
      return c.json(teamView(db, id, most) satisfies TeamResponse, status);
    } catch (error) {
      if (error instanceof TeamError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  };

  app.get(`${TEAMS_PREFIX}/:id`, (c) => answer(c, () => getTeam(db, c.req.param('id')).id));

  app.post(TEAMS_PREFIX, (c) =>
    answer(
      c,
      (body, most) =>
        createTeam(
          db,
          {
            name: body.name,
            goal: body.goal,
            icon: body.icon,
            members: list(body, 'members'),
            lead: lead(body),
          },
          { by: 'owner', move: true, most },
        ),
      201,
    ),
  );

  app.patch(`${TEAMS_PREFIX}/:id`, (c) =>
    answer(c, (body) => {
      const id = c.req.param('id');
      if (body.dissolved === false) restoreTeam(db, id);
      else if (body.dissolved !== undefined) throw new TeamError('dissolved: false, to undo it');
      const { name, goal, icon } = body;
      if (name !== undefined || goal !== undefined || icon !== undefined) {
        editTeam(db, id, { name, goal, icon });
      }
      return id;
    }),
  );

  app.put(`${TEAMS_PREFIX}/:id/members`, (c) =>
    answer(c, (body, most) => {
      const id = c.req.param('id');
      changeMembers(
        db,
        id,
        {
          add: list(body, 'add'),
          remove: list(body, 'remove'),
          lead: lead(body),
          undo: body.undo === true,
        },
        { by: 'owner', move: true, most },
      );
      return id;
    }),
  );

  app.delete(`${TEAMS_PREFIX}/:id`, (c) =>
    answer(c, () => {
      const id = c.req.param('id');
      dissolveTeam(db, id, 'owner');
      return id;
    }),
  );
}
