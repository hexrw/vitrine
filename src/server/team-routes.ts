// Teams from the pages (docs/teams.md), on the terminals bridge's app so every one gets its checks:
// a team with who is and was in it, making one, its name, goal and icon, who is in it and who leads
// it, ending it and taking that back; what the owner writes to it, pausing it and its limits. All
// writes are the owner's (owner-table.ts); a session has `vitrine team` (src/cli/team.ts), whose rules
// are in src/core/teams.ts. A message is only written here: src/server/team-post.ts types it. The
// daemon is asked for one thing, to interrupt what works when the owner pauses a team with that.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { getSettings } from '../core/settings.ts';
import { messagesOf, ownerTells, type TeamTo } from '../core/team-messages.ts';
import { teamCost } from '../core/team-money.ts';
import {
  changeMembers,
  createTeam,
  dissolveTeam,
  editTeam,
  getTeam,
  limitsOf,
  membersOf,
  ownerGoesOn,
  pauseTeam,
  restoreTeam,
  setLimits,
  TeamError,
  teamRules,
  teamView,
} from '../core/teams.ts';
import type { TeamLimits, TeamResponse, TeamSent } from '../shared/types.ts';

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

/** To whom the owner writes. */
const whom = (body: Body): TeamTo => {
  const { to } = body;
  if (to === 'all' || to === 'lead') return to;
  const hostedId = to && typeof to === 'object' ? (to as Body).hostedId : null;
  if (typeof hostedId === 'string') return { hostedId };
  throw new TeamError('to: all, lead, or { hostedId }');
};

/** A number, null for none, undefined when it is not named. */
const number = (body: Body, key: keyof TeamLimits): number | null | undefined => {
  const value = body[key];
  if (value === undefined || value === null || typeof value === 'number') return value;
  throw new TeamError(`${key}: a number, or null for none`);
};

export interface TeamActs {
  notify: () => void;
  /** The owner wrote: what can be typed now is (TeamPost.press). */
  press: () => void;
  /** Interrupts those of these sessions that work now. */
  interrupt: (hostedIds: readonly string[]) => Promise<void>;
}

export function teamRoutes(
  app: Hono,
  db: Db,
  readBody: (req: Request) => Promise<Body>,
  { notify, press, interrupt }: TeamActs,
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
      const view: TeamResponse = {
        ...teamView(db, id, most),
        messages: messagesOf(db, id),
        cost: teamCost(db, id),
        limits: limitsOf(getTeam(db, id)),
      };
      return c.json(view, status);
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

  // One message to one or many; `sendId` makes the same press again harmless.
  app.post(`${TEAMS_PREFIX}/:id/messages`, async (c) => {
    try {
      if (rules().teams === 'off')
        throw new TeamError('teams are off (Settings, Sessions: Teams)', 409);
      const body = await readBody(c.req.raw);
      const sendId = typeof body.sendId === 'string' ? body.sendId.slice(0, 80) : null;
      const { messages } = ownerTells(db, c.req.param('id'), whom(body), body.text, {
        task: body.task === true,
        wake: body.wake === true,
        sendId,
      });
      notify();
      press();
      return c.json({ messages } satisfies TeamSent, 201);
    } catch (error) {
      if (error instanceof TeamError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  });

  app.post(`${TEAMS_PREFIX}/:id/pause`, (c) => {
    const id = c.req.param('id');
    let cut = false;
    return answer(c, (body) => {
      pauseTeam(db, id, 'owner');
      cut = body.interrupt === true;
      return id;
    }).then(async (response) => {
      if (cut)
        await interrupt(membersOf(db, id).map((m) => m.hostedId)).catch((error: unknown) =>
          console.error(error),
        );
      return response;
    });
  });

  app.post(`${TEAMS_PREFIX}/:id/go-on`, (c) =>
    answer(c, () => {
      const id = c.req.param('id');
      ownerGoesOn(db, id);
      press();
      return id;
    }),
  );

  app.patch(`${TEAMS_PREFIX}/:id/limits`, (c) =>
    answer(c, (body) => {
      const id = c.req.param('id');
      setLimits(db, id, {
        maxRunning: number(body, 'maxRunning'),
        budgetUsd: number(body, 'budgetUsd'),
      });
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
