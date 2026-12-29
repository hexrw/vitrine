// The routes of a move (docs/computers.md, "Moving a session"): the page's, to ask what one would do,
// begin it, cancel it and keep the session here; and the link's, by which the computer a session
// leaves has this one take it (in.ts).
//
// The page's are the owner's, from this computer's page, a paired device or their own shell; a
// Claude Code session is refused, for itself and for any other (owner-table.ts), and so is a linked
// computer (computer-may.ts). The link's are a linked computer's at level Host.
import type { Context, Hono } from 'hono';
import { linkedComputers, recordComputerAction } from '../../core/computers.ts';
import type { Db } from '../../core/db.ts';
import { getHosted } from '../../core/hosted.ts';
import { MoveError } from '../../core/move/parts.ts';
import { latestMoveOf, type MoveRow, movedOf, moveView, openMoveOf } from '../../core/moves.ts';
import { sayHere } from '../../core/say.ts';
import type { SessionMove, SessionMoveRefusal, SessionMoveResponse } from '../../shared/types.ts';
import { callerOf, ONLY_ON_MAC } from '../gate.ts';
import { smallBody } from '../remote/routes.ts';
import { targetFacts } from './facts.ts';
import { type MoveIn, MoveRefused } from './in.ts';
import { CannotMove, type MoveOut } from './out.ts';
import {
  type FactsSaid,
  LINK_MOVES,
  type MoveSaid,
  PIECE_MAX,
  readFactsAsk,
  readOpenAsk,
} from './words.ts';

const PAGE = '/api/sessions/:id/move';
export const isMovePath = (path: string): boolean =>
  /^\/api\/sessions\/[^/]+\/move(\/[^/]+)?$/.test(path);

const SESSION = /^[\w-][\w.-]{0,199}$/;
const WANTED =
  'computer: the linked computer’s id; when: now or wrap-up; folder: a path there; take: the names of offered files';

// ------------------------------------------------------------------ the page

export function moveRoutes(app: Hono, moves: { db: Db; out: MoveOut; in: MoveIn }): void {
  const { db, out } = moves;
  /** The Claude session a path names: by its own id, or by its hosted record's. */
  const named = (c: Context): string => {
    const id = c.req.param('id') ?? '';
    if (!SESSION.test(id)) throw new CannotMove('No such session.', 404);
    return getHosted(db, id)?.claudeSessionId ?? id;
  };
  const view = (row: MoveRow | null): SessionMove | null =>
    row === null
      ? null
      : moveView(row, row.direction === 'out' ? out.waits(row.id) : moves.in.waits(row.id));
  const said = (id: string): SessionMoveResponse => ({
    move: view(openMoveOf(db, id) ?? latestMoveOf(db, id)),
    moved: movedOf(db, id),
    plan: null,
  });
  const answer = async (c: Context, fn: () => Promise<SessionMoveResponse>) => {
    const { kind } = callerOf(c);
    if (kind !== 'local' && kind !== 'device') return c.json({ error: sayHere(ONLY_ON_MAC) }, 403);
    try {
      return c.json(await fn());
    } catch (error) {
      if (!(error instanceof CannotMove)) throw error;
      const { message, plan, status } = error;
      const refusal: SessionMoveRefusal = { error: message, ...(plan ? { plan } : {}) };
      return c.json(refusal, status);
    }
  };

  app.get(PAGE, (c) =>
    answer(c, async () => {
      const id = named(c);
      const computer = c.req.query('to');
      if (!computer) return said(id);
      const folder = c.req.query('folder')?.trim() || null;
      const take = c.req.queries('take') ?? [];
      const { plan } = await out.plan(id, { computer, folder, take });
      return { ...said(id), plan };
    }),
  );

  app.post(PAGE, (c) =>
    answer(c, async () => {
      const id = named(c);
      const body = (await smallBody(c)) ?? {};
      const { computer, when = 'now', folder = null, take = [] } = body;
      if (
        typeof computer !== 'string' ||
        (when !== 'now' && when !== 'wrap-up') ||
        !(folder === null || typeof folder === 'string') ||
        !(Array.isArray(take) && take.length <= 100 && take.every((t) => typeof t === 'string'))
      ) {
        throw new CannotMove(WANTED, 400);
      }
      // Files that often hold passwords leave this computer by its own page alone.
      if (take.length > 0 && callerOf(c).kind === 'device') {
        throw new CannotMove(
          sayHere('Files such as .env are taken along only from the page on this Mac.'),
          409,
        );
      }
      await out.begin(id, { computer, when, folder: folder?.trim() || null, take });
      return said(id);
    }),
  );

  app.post(`${PAGE}/cancel`, (c) =>
    answer(c, async () => {
      const id = named(c);
      out.cancel(id);
      return said(id);
    }),
  );

  app.post(`${PAGE}/keep`, (c) =>
    answer(c, async () => {
      const id = named(c);
      out.keep(id);
      return said(id);
    }),
  );
}

// ------------------------------------------------------------------ the link

export interface LinkMovesOptions {
  db: Db;
  moves: MoveIn;
  /** The linked computer that asks; null: nobody it answers. */
  linked: (c: Context) => string | null;
}

export function linkMoves(app: Hono, { db, moves, linked }: LinkMovesOptions): void {
  const nameOf = (id: string) =>
    linkedComputers(db).find((one) => one.id === id)?.name ?? 'another computer';
  const answer = async (c: Context, fn: (computer: string) => Promise<MoveSaid | FactsSaid>) => {
    const computer = linked(c);
    if (computer === null) {
      return c.json({ error: 'Only a linked computer asks for this, with its key.' }, 403);
    }
    try {
      return c.json(await fn(computer));
    } catch (error) {
      if (error instanceof MoveRefused) return c.json({ error: error.message }, error.status);
      if (error instanceof MoveError) return c.json({ error: error.message }, 409);
      throw error;
    }
  };
  /** Each thing done here for another computer is a line in its record. */
  const record = (c: Context, computer: string, sessionId: string | null, status = 200) =>
    recordComputerAction(db, {
      computerId: computer,
      at: Date.now(),
      direction: 'in',
      method: c.req.method,
      path: c.req.path.slice(0, 500),
      sessionId,
      status,
    });
  const bad = () => new MoveRefused('That is no request of a move.', 400);

  app.post(`${LINK_MOVES}/facts`, (c) =>
    answer(c, async (computer) => {
      const ask = readFactsAsk(await smallBody(c));
      const caller = callerOf(c);
      if (ask === null || caller.kind !== 'computer') throw bad();
      return targetFacts(db, ask, { name: nameOf(computer), level: caller.level });
    }),
  );

  app.post(LINK_MOVES, (c) =>
    answer(c, async (computer) => {
      const ask = readOpenAsk(await smallBody(c));
      if (ask === null) throw bad();
      const said = await moves.open({ id: computer, name: nameOf(computer) }, ask);
      record(c, computer, ask.session);
      return said;
    }),
  );

  app.get(`${LINK_MOVES}/:id`, (c) =>
    answer(c, (computer) => moves.said(computer, c.req.param('id'))),
  );

  app.put(`${LINK_MOVES}/:id/parts/:name`, (c) =>
    answer(c, async (computer) => {
      const at = Number(c.req.query('at') ?? '');
      if (!Number.isSafeInteger(at) || at < 0) throw bad();
      if (Number(c.req.header('content-length')) > PIECE_MAX) {
        throw new MoveRefused('That piece is too large.', 413);
      }
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      return moves.put(computer, c.req.param('id'), c.req.param('name'), at, bytes);
    }),
  );

  const act = (name: string, fn: (c: Context, computer: string, id: string) => Promise<MoveSaid>) =>
    app.post(`${LINK_MOVES}/:id/${name}`, (c) =>
      answer(c, async (computer) => {
        const said = await fn(c, computer, c.req.param('id') ?? '');
        record(c, computer, null);
        return said;
      }),
    );
  act('unpack', (_, computer, id) => moves.unpack(computer, id));
  act('start', (_, computer, id) => moves.start(computer, id));
  act('arrived', (_, computer, id) => moves.arrived(computer, id));
  act('cancel', async (c, computer, id) => {
    const { count } = (await smallBody(c)) ?? {};
    return moves.cancel(computer, id, Number.isSafeInteger(count) ? Number(count) : 0);
  });
}
