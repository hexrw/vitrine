// A project's tickets by status (docs/tickets-board.md):
//
//   GET  /api/projects/:id/tickets        as last read. Asks no tracker and changes nothing
//   POST /api/projects/:id/tickets/read   asks GitHub and Jira now, keeps what they say and answers
//                                         the same. `{"now": true}`, the Refresh button, reads what
//                                         was read a moment ago again (src/core/tickets/read.ts)
//
// Both are this computer's alone for now: no paired device and no linked computer (mac-only.ts, which
// computer-may.ts goes by). A Claude Code session here may read the board, as it may the project;
// asking the trackers uses the owner's logins and their limits and is the owner's (owner-table.ts).
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { ticketBoard } from '../core/tickets/board.ts';
import type { TicketReader } from '../core/tickets/read.ts';
import type { TicketBoardResponse } from '../shared/types.ts';

export interface TicketBoardRouteOptions {
  reader: TicketReader;
  /** Tells the open pages that the board is another one now. */
  notify: () => void;
}

/** Whether the body asks for a reading now; null when it says something else. Empty: no. */
async function asksNow(c: Context): Promise<boolean | null> {
  const text = await c.req.text();
  if (!text.trim()) return false;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { now, ...rest } = body as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || (now !== undefined && typeof now !== 'boolean')) return null;
  return now === true;
}

export function ticketBoardRoutes(
  app: Hono,
  db: Db,
  { reader, notify }: TicketBoardRouteOptions,
): void {
  const board = (c: Context, id: string) => {
    const plan = reader.plan(db, id);
    const answer = plan && ticketBoard(db, id, plan);
    if (!answer) return c.json({ error: 'no such project' }, 404);
    return c.json(answer satisfies TicketBoardResponse);
  };

  app.get('/api/projects/:id/tickets', (c) => board(c, c.req.param('id')));

  app.post('/api/projects/:id/tickets/read', async (c) => {
    const id = c.req.param('id');
    const now = await asksNow(c);
    if (now === null) return c.json({ error: 'expected { now?: boolean }' }, 400);
    const plan = reader.plan(db, id);
    if (!plan) return c.json({ error: 'no such project' }, 404);
    if (await reader.read(db, id, plan, { now })) notify();
    return board(c, id);
  });
}
