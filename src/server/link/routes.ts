// What a linked computer asks of this one (docs/computers.md, "On the wire"): the board, that it
// changed, and that the link is over, each with its key, which the gate has read (callerOf); and
// linking itself, by the code (pair.ts). Nothing here answers anybody else, this machine's own page
// included. The gate's table (src/server/computer-may.ts) names what a level reaches.
//
// A linked computer's stream is no page: what works only while a person looks here (the providers,
// this computer's own links) does not work for it. That is also what ends two computers that watch
// each other: with no page open on either, neither stream keeps the other one going. And what
// changed among the linked computers alone is not passed on: each would tell the other for ever.
import { type Context, Hono } from 'hono';
import { recordComputerAction } from '../../core/computers.ts';
import type { Db } from '../../core/db.ts';
import type { LinkChange } from '../../shared/types.ts';
import type { ChangeHub } from '../app.ts';
import { LINK_PAIR, LINK_PREFIX } from '../computer-may.ts';
import { callerOf } from '../gate.ts';
import type { LinkBoard } from './board.ts';
import { isPending, type LinkPairing } from './pair.ts';

/** How often a quiet stream says it is there; the other side takes 35 s of silence for the end. */
export const PING_MS = 15_000;
/** A read this long after the last one, with no stream open, is another visit in the record. */
const VISIT_MS = 5 * 60_000;

export const isLinkPath = (path: string): boolean =>
  path === LINK_PREFIX || path.startsWith(`${LINK_PREFIX}/`);
export const isLinkStream = (path: string): boolean => path === `${LINK_PREFIX}/events`;

const NOT_LINKED = 'Only a linked computer asks for this, with its key.';
/** Its key is only being tried: the other computer has linked, and this one has not heard so yet. */
export const NOT_YET = 425;

export interface LinkRoutesOptions {
  db: Db;
  hub: ChangeHub;
  board: LinkBoard;
  pairing: LinkPairing;
  pingMs?: number;
  now?: () => number;
}

export function linkApp({
  db,
  hub,
  board,
  pairing,
  pingMs = PING_MS,
  now = Date.now,
}: LinkRoutesOptions): Hono {
  const app = new Hono();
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

  app.get(`${LINK_PREFIX}/board`, (c) => {
    const caller = callerOf(c);
    if (caller.kind === 'computer' && isPending(caller.computer)) return board.empty(c);
    const computer = linked(c);
    if (computer === null) return refused(c);
    visit(computer, c.req.path);
    return board.respond(c);
  });

  app.get(`${LINK_PREFIX}/events`, (c) => {
    const caller = callerOf(c);
    if (caller.kind === 'computer' && isPending(caller.computer)) {
      return c.json({ error: 'The two are still being linked: ask again.' }, NOT_YET);
    }
    const computer = linked(c);
    if (computer === null) return refused(c);
    const seen = visit(computer, c.req.path);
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
        const unsubscribe = hub.subscribe(
          (at, sessions, only) => {
            if (only === null) send('change', { at, sessions } satisfies LinkChange);
          },
          { linked: true },
        );
        const beat = setInterval(() => send('ping', {}), pingMs);
        seen.streams++;
        stop = () => {
          if (!open) return;
          open = false;
          clearInterval(beat);
          unsubscribe();
          seen.streams--;
          seen.at = now();
        };
        c.req.raw.signal.addEventListener('abort', () => {
          stop();
          try {
            controller.close();
          } catch {}
        });
        send('ping', {});
      },
      cancel() {
        stop();
      },
    });
    return new Response(body, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' },
    });
  });

  app.post(`${LINK_PREFIX}/forget`, (c) => {
    const computer = linked(c);
    if (computer === null) return refused(c);
    pairing.forgotten(computer);
    return c.json({ ok: true });
  });

  return app;
}
