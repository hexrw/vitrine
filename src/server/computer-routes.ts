// The linked computers for this computer's own page (docs/computers.md, "The routes for the page"),
// on the terminal bridge, so each meets its checks. Making a code and typing one give and take
// trust, so they are this board's own page's on this computer alone: refused to a paired device
// (src/server/mac-only.ts), to a command without a page's headers, and to a request made below a
// Claude Code session whatever headers it wrote (owner-only.ts). So is letting a linked computer do
// more here. While it cannot be told who asks, these three do nothing, though the request reads as
// the page's: a session can make the trace fail and write the header. Ending a link, or letting one do less, only takes away: a paired device may, since the
// phone must be able to when the laptop is gone.
import type { Context, Hono } from 'hono';
import { computerName, knownComputerId } from '../core/computer.ts';
import {
  computerActions,
  isLevel,
  keyExpiresAt,
  linkedComputers,
  raises,
} from '../core/computers.ts';
import type { Db } from '../core/db.ts';
import { sayHere } from '../core/say.ts';
import type {
  ComputerCodeResponse,
  ComputerLinkResponse,
  ComputerRevokeResponse,
  ComputersMineResponse,
  ComputersResponse,
  OnComputer,
} from '../shared/types.ts';
import { versioned } from './app.ts';
import { callerOf, ONLY_ON_MAC } from './gate.ts';
import type { LinkClient } from './link/client.ts';
import type { LinkDoor } from './link/door.ts';
import { LinkError, type LinkPairing } from './link/pair.ts';
import type { Self } from './link/self.ts';
import { callerTold } from './owner-only.ts';
import { NOT_TOLD } from './peers.ts';
import { fromOwnPage } from './remote/own-page.ts';
import { smallBody } from './remote/routes.ts';

export const COMPUTERS_PREFIX = '/api/computers';
export const COMPUTERS_PAGE_ONLY = "Computers are linked only from Vitrine's own page on this Mac.";
const NOT_REACHED =
  'Another computer cannot reach this Mac yet: turn Remote access on first, in Settings.';

const LEVEL_WANTED = "level: 'look', 'work' or 'host'";
const NOT_LINKED = 'No such linked computer.';

export interface ComputerRoutesOptions {
  db: Db;
  self: Self;
  linking: LinkPairing;
  client: LinkClient;
  door: LinkDoor;
}

/** Every linked computer with its state and its rows; `record`: with what crossed the link too. */
export function computersResponse(
  { db, self, linking, client }: Omit<ComputerRoutesOptions, 'door'>,
  { record }: { record: boolean },
): ComputersResponse {
  return {
    self: { id: knownComputerId(), name: computerName(), url: self.url() },
    code: linking.code.state,
    computers: linkedComputers(db).map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      url: row.url,
      level: row.level ?? 'look',
      callsHere: row.callsHere,
      pairedAt: row.pairedAt,
      lastSeenAt: row.lastSeenAt,
      keyUntil: row.callsHere ? keyExpiresAt(row) : null,
      ...(row.url === null
        ? {
            state: 'inward' as const,
            seenAt: null,
            why: null,
            daemon: false,
            sessions: [],
            levelThere: null,
          }
        : client.view(row.id)),
      actions: record ? computerActions(db, row.id) : [],
    })),
    now: Date.now(),
  };
}

/** Every linked computer with what waits for the person there, each entry naming its computer. */
export function minesResponse({
  db,
  client,
}: Pick<ComputerRoutesOptions, 'db' | 'client'>): ComputersMineResponse {
  return {
    computers: linkedComputers(db).map(({ id, name, kind, url }) => {
      const at = { id, name, kind, url };
      if (url === null) {
        const none = { seenAt: null, why: null, levelThere: null, ahead: 0 };
        return { ...at, state: 'inward' as const, ...none, counts: null, todo: null, inbox: null };
      }
      const { said, ...view } = client.mine(id);
      const here = <T extends object>(entries: readonly T[]): OnComputer<T>[] =>
        entries.map((entry) => ({ ...entry, computer: id }));
      const todo = said?.todo ?? null;
      return {
        ...at,
        ...view,
        counts: said?.counts ?? null,
        todo: todo && {
          items: here(todo.items),
          waiting: here(todo.waiting),
          waitingGone: here(todo.waitingGone),
          dialogs: here(todo.dialogs),
          reminders: here(todo.reminders),
          expiryDays: todo.expiryDays,
          retentionDays: todo.retentionDays,
        },
        inbox: said?.inbox ? here(said.inbox) : null,
      };
    }),
    now: Date.now(),
  };
}

export function computerRoutes(app: Hono, options: ComputerRoutesOptions): void {
  const { linking } = options;
  const pageOnly = (c: Context) => c.json({ error: sayHere(COMPUTERS_PAGE_ONLY) }, 403);
  /** Why what gives a computer something here is not done for this caller; null when it may be. */
  const mayNotGive = (c: Context) => {
    if (!fromOwnPage(c)) return pageOnly(c);
    // Not a 5xx, after which a page may ask again by itself (peers.ts); its page shows a 409's words.
    return callerTold(c.req.raw) ? null : c.json({ error: NOT_TOLD }, 409);
  };
  /** What crossed the link is told on this computer, as a paired device's record is. */
  const all = (c: Context) => computersResponse(options, { record: callerOf(c).kind === 'local' });

  // What a page here asks of a linked computer (link/door.ts).
  options.door.routes(app);

  // Asked again on every change the pages hear of: unchanged, 304 and no body.
  for (const path of [COMPUTERS_PREFIX, `${COMPUTERS_PREFIX}/mine`]) {
    app.use(path, async (c, next) => {
      await next();
      await versioned(c);
    });
  }
  app.get(COMPUTERS_PREFIX, (c) => c.json(all(c)));
  app.get(`${COMPUTERS_PREFIX}/mine`, (c) => c.json(minesResponse(options)));

  app.post(`${COMPUTERS_PREFIX}/code`, async (c) => {
    const no = mayNotGive(c);
    if (no) return no;
    const { level = 'look' } = (await smallBody(c)) ?? {};
    if (!isLevel(level)) return c.json({ error: LEVEL_WANTED }, 400);
    if (!linking.reachable) return c.json({ error: sayHere(NOT_REACHED) }, 409);
    const { code, expiresAt } = linking.issueCode(level);
    return c.json({
      code,
      expiresAt,
      level,
      url: options.self.url(),
      now: Date.now(),
    } satisfies ComputerCodeResponse);
  });

  app.post(COMPUTERS_PREFIX, async (c) => {
    const no = mayNotGive(c);
    if (no) return no;
    const body = await smallBody(c);
    const { url, code } = body ?? {};
    if (typeof url !== 'string' || typeof code !== 'string') {
      return c.json({ error: 'url: its address; code: the code it shows' }, 400);
    }
    try {
      const { id, twoWay } = await linking.link({ url, code });
      return c.json({ id, twoWay, ...all(c) } satisfies ComputerLinkResponse);
    } catch (error) {
      if (!(error instanceof LinkError)) throw error;
      return c.json({ error: sayHere(error.message) }, error.status);
    }
  });

  app.post(`${COMPUTERS_PREFIX}/:id/level`, async (c) => {
    const { kind } = callerOf(c);
    if (kind !== 'local' && kind !== 'device') return pageOnly(c);
    const { level } = (await smallBody(c)) ?? {};
    if (!isLevel(level)) return c.json({ error: LEVEL_WANTED }, 400);
    const row = linkedComputers(options.db).find((one) => one.id === c.req.param('id'));
    if (row && raises(row.level, level)) {
      if (kind === 'device') return c.json({ error: sayHere(ONLY_ON_MAC) }, 403);
      const no = mayNotGive(c);
      if (no) return no;
    }
    if (!row || !linking.setLevel(row.id, level)) return c.json({ error: NOT_LINKED }, 404);
    return c.json(all(c));
  });

  app.post(`${COMPUTERS_PREFIX}/:id/revoke`, async (c) => {
    const device = callerOf(c).kind === 'device';
    if (!device && !fromOwnPage(c)) return pageOnly(c);
    const from = device ? 'from a paired device' : sayHere('from Settings on this Mac');
    const ended = await linking.end(c.req.param('id'), from);
    if (ended === null) return c.json({ error: NOT_LINKED }, 404);
    return c.json({ told: ended.told, ...all(c) } satisfies ComputerRevokeResponse);
  });
}
