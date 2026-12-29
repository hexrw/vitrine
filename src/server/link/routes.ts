// What a linked computer asks of this one (docs/computers.md, "On the wire"): the board, that it
// changed, and that the link is over, each with its key, which the gate has read (callerOf); and
// linking itself, by the code (pair.ts). Nothing here answers anybody else, this machine's own page
// included. The gate's table (src/server/computer-may.ts) names what a level reaches.
//
// A linked computer's stream is no page: what works only while a person looks here (the providers,
// this computer's own links) does not work for it. That is also what ends two computers that watch
// each other: with no page open on either, neither stream keeps the other one going. And what
// changed among the linked computers alone is not passed on: each would tell the other for ever.
// With no page open there it listens quietly (`?quiet=1`, modes.ts): it hears only that what waits
// here changed, and this computer looks at its store every ten seconds for it, not each second.
import { type Context, Hono } from 'hono';
import { readKeyHeader, recordComputerAction, VISIT_MS } from '../../core/computers.ts';
import type { Db } from '../../core/db.ts';
import type {
  LinkChange,
  LinkKeyResponse,
  LinkPresence,
  LinkShared as LinkSharedEvent,
  LinkTells,
  LinkWaits,
} from '../../shared/types.ts';
import type { ChangeHub } from '../app.ts';
import { LINK_PAIR, LINK_PREFIX } from '../computer-may.ts';
import { callerOf } from '../gate.ts';
import type { MoveIn } from '../move/in.ts';
import { linkMoves } from '../move/routes.ts';
import type { LinkBoard } from './board.ts';
import type { LinkMine } from './mine.ts';
import { type LineMode, WAITS } from './modes.ts';
import { isPending, type LinkPairing } from './pair.ts';
import { LEVEL_HEADER } from './paths.ts';
import type { Self } from './self.ts';
import { type LinkShared, readRequest, SHARED_MAX, SHARED_PATH } from './shared.ts';
import { WaitsWatch } from './waits.ts';
import { NoAnswer, readJson } from './wire.ts';

export const isLinkPath = (path: string): boolean =>
  path === LINK_PREFIX || path.startsWith(`${LINK_PREFIX}/`);
export const isForget = (path: string): boolean => path === `${LINK_PREFIX}/forget`;
export const isLinkStream = (path: string): boolean => path === `${LINK_PREFIX}/events`;

const NOT_THIS_KEY = 'A new key is given for the one in use alone, once it is some days old.';
const NOT_FOR_LOOK = 'It may only look here: what is the person’s own is not shared with it.';
const NOT_LINKED = 'Only a linked computer asks for this, with its key.';
/** Its key is only being tried: the other computer has linked, and this one has not heard so yet. */
export const NOT_YET = 425;

export interface LinkRoutesOptions {
  db: Db;
  hub: ChangeHub;
  board: LinkBoard;
  mine: LinkMine;
  shared: LinkShared;
  pairing: LinkPairing;
  self: Pick<Self, 'presence'>;
  /** A linked computer opened its stream: it is there, and may be tried from here. */
  arrived?: (computer: string) => void;
  /** Whether the person is told here what begins to wait on that computer (notices.ts). */
  tells?: (computer: string) => Promise<boolean>;
  /** Whether this computer's own notifications were held back for that one (held-back.ts). */
  heldFor?: (computer: string) => boolean;
  /** Sessions that move here (src/server/move/). */
  moves?: MoveIn;
  /** Tests make them short. */
  pingMs?: number;
  waitsEveryMs?: number;
  now?: () => number;
}

export function linkApp({
  db,
  hub,
  board,
  mine,
  shared,
  pairing,
  self,
  arrived,
  tells,
  heldFor,
  moves,
  pingMs,
  waitsEveryMs,
  now = Date.now,
}: LinkRoutesOptions): Hono {
  const app = new Hono();
  const waits = new WaitsWatch({ hub, read: () => mine.key(), everyMs: waitsEveryMs, now });
  /** Each computer's visit: its open streams, and when it last asked. */
  const visits = new Map<string, { streams: number; at: number }>();

  /** The linked computer asking, or null; one whose key is only being tried is none yet. */
  const linked = (c: Context): string | null => {
    const caller = callerOf(c);
    return caller.kind === 'computer' && !isPending(caller.computer) ? caller.computer : null;
  };
  const refused = (c: Context) => c.json({ error: NOT_LINKED }, 403);

  /** Its reads are one line a visit in the record (src/core/computers.ts). */
  const visit = (computer: string, path: string) => {
    const at = now();
    const known = visits.get(computer);
    if (!known || (known.streams === 0 && at - known.at >= VISIT_MS)) {
      recordComputerAction(db, {
        computerId: computer,
        at,
        direction: 'in',
        method: 'GET',
        path,
        status: 200,
      });
    }
    const next = known ?? { streams: 0, at };
    next.at = at;
    visits.set(computer, next);
    return next;
  };

  app.use('*', async (c, next) => {
    await next();
    c.res.headers.set('Cache-Control', 'no-store');
  });

  app.post(LINK_PAIR, (c) => pairing.answer(c));

  app.get(`${LINK_PREFIX}/board`, async (c) => {
    const caller = callerOf(c);
    if (caller.kind === 'computer' && isPending(caller.computer)) return board.empty(c);
    const computer = linked(c);
    if (computer === null) return refused(c);
    visit(computer, c.req.path);
    const answer = await board.respond(c);
    // What it may do here, for its page to offer no more; beside the answer, whose version is one
    // for every computer.
    if (caller.kind === 'computer') answer.headers.set(LEVEL_HEADER, caller.level);
    return answer;
  });

  app.get(`${LINK_PREFIX}/mine`, async (c) => {
    const caller = callerOf(c);
    const computer = linked(c);
    if (computer === null || caller.kind !== 'computer') return refused(c);
    visit(computer, c.req.path);
    const answer = await mine.respond(c, caller.level);
    answer.headers.set(LEVEL_HEADER, caller.level);
    return answer;
  });

  // One word, and whether it was left to that computer to tell the person (notices.ts).
  app.get(`${LINK_PREFIX}/presence`, async (c) => {
    const computer = linked(c);
    if (computer === null) return refused(c);
    visit(computer, c.req.path);
    const { word } = await self.presence();
    const quiet = heldFor?.(computer) === true;
    return c.json({ word, ...(quiet ? { quiet } : {}) } satisfies LinkPresence);
  });

  app.get(`${LINK_PREFIX}/events`, (c) => {
    const caller = callerOf(c);
    if (caller.kind === 'computer' && isPending(caller.computer)) {
      return c.json({ error: 'The two are still being linked: ask again.' }, NOT_YET);
    }
    const computer = linked(c);
    if (computer === null) return refused(c);
    const seen = visit(computer, c.req.path);
    const mode: LineMode = c.req.query('quiet') === '1' ? 'quiet' : 'open';
    const encoder = new TextEncoder();
    let stop = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let open = true;
        const send = (event: string, data: unknown) => {
          if (!open) return;
          try {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
            );
          } catch {
            stop();
          }
        };
        const unsubscribe =
          mode === 'quiet'
            ? waits.watch(() => send('waits', { at: now() } satisfies LinkWaits))
            : hub.subscribe(
                (at, sessions, only) => {
                  if (only === null) send('change', { at, sessions } satisfies LinkChange);
                },
                { linked: true },
              );
        const leave = shared.listen(computer, (to) =>
          send('shared', { to } satisfies LinkSharedEvent),
        );
        // With each sign of life while it is so, and once when it no longer is.
        let told = false;
        const tell = async () => {
          const on = (await tells?.(computer)) === true;
          if (on || told) send('tells', { on } satisfies LinkTells);
          told = on;
        };
        const alive = () => {
          send('ping', {});
          tell().catch((error: unknown) =>
            console.error('vitrine: where the person is told could not be said:', error),
          );
        };
        const beat = setInterval(alive, pingMs ?? WAITS[mode].pingMs);
        seen.streams++;
        stop = () => {
          if (!open) return;
          open = false;
          clearInterval(beat);
          unsubscribe();
          leave();
          seen.streams--;
          seen.at = now();
        };
        c.req.raw.signal.addEventListener('abort', () => {
          stop();
          try {
            controller.close();
          } catch {}
        });
        alive();
        arrived?.(computer);
      },
      cancel() {
        stop();
      },
    });
    return new Response(body, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' },
    });
  });

  app.post(SHARED_PATH, async (c) => {
    const computer = linked(c);
    if (computer === null) return refused(c);
    // Its rows are its reader's to check, one by one.
    const body = await readJson(new Response(c.req.raw.body), { max: SHARED_MAX }).catch(
      (error: unknown) => {
        if (error instanceof NoAnswer) return null;
        throw error;
      },
    );
    const asked = readRequest(body);
    if (asked === null) return c.json({ error: 'expected { have, from, to, rows }' }, 400);
    // The level it has now: it may have gone down while the body was on its way.
    const answer = shared.answer(computer, asked);
    return answer === null ? c.json({ error: NOT_FOR_LOOK }, 403) : c.json(answer);
  });

  app.post(`${LINK_PREFIX}/key`, (c) => {
    const computer = linked(c);
    if (computer === null) return refused(c);
    const given = readKeyHeader(c.req.header('authorization') ?? '');
    const key = given === null ? null : pairing.nextKey(computer, given.key);
    recordComputerAction(db, {
      computerId: computer,
      at: now(),
      direction: 'in',
      method: 'POST',
      path: c.req.path,
      status: key === null ? 409 : 200,
    });
    if (key === null) return c.json({ error: NOT_THIS_KEY }, 409);
    return c.json({ key } satisfies LinkKeyResponse);
  });

  app.post(`${LINK_PREFIX}/forget`, (c) => {
    const computer = linked(c);
    if (computer === null) return refused(c);
    pairing.forgotten(computer);
    return c.json({ ok: true });
  });

  if (moves) linkMoves(app, { db, moves, linked });

  return app;
}
