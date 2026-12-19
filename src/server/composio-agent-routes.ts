// The relay's routes (docs/composio.md, "The relay"; src/shared/types.ts, Composio relay), under
// /api/composio/agent on the terminals bridge: the bridge's checks (a loopback peer, the terminal
// token), and on top of them a command, never a page (no Origin, no Sec-Fetch header), from this
// machine, not through a proxy, as `vitrine vault`'s routes. `vitrine mcp` is the caller; the
// session behind it is found as the vault finds it (src/core/vault/caller.ts), and only a session
// Vitrine hosts gets tools. The key stays in the server: no answer and no log line carries it,
// and nothing here logs a call's arguments or result.
import type { Context, Hono, Next } from 'hono';
import type { AppsContext } from '../core/composio/apps.ts';
import { ComposioClient } from '../core/composio/client.ts';
import { COMPOSIO_OFF, composioOn } from '../core/composio/login.ts';
import { listRelayTools, relayCall, relayVersion } from '../core/composio/relay.ts';
import { composioLogin } from '../core/connections.ts';
import type { Db } from '../core/db.ts';
import type { FetchLike } from '../core/providers/http.ts';
import { type FindSession, sessionByProcess } from '../core/vault/caller.ts';
import type {
  ComposioAgentCallResponse,
  ComposioAgentToolsResponse,
  ComposioAgentVersionResponse,
} from '../shared/types.ts';
import { NO_COMPOSIO_KEY } from './composio-routes.ts';
import { agentCallerOf, fromCommand } from './vault-agent-routes.ts';

export const COMPOSIO_AGENT_PREFIX = '/api/composio/agent';
export const COMPOSIO_AGENT_COMMAND_ONLY = 'These routes answer vitrine mcp on this machine only.';

export interface ComposioAgentOptions {
  /** Finds the session behind a connection; tests hand their own. */
  findSession?: FindSession;
  fetch?: FetchLike;
  now?: () => number;
}

/**
 * The store, the kept login and a client for it; null while no key is kept. Shared with
 * `vitrine access` (its listing refresh) and `vitrine mail` (a mailbox through Composio).
 */
export function composioContext(
  db: Db,
  options: Pick<ComposioAgentOptions, 'fetch' | 'now'> = {},
): AppsContext | null {
  const login = composioLogin();
  if (!login) return null;
  const client = new ComposioClient({
    region: login.region,
    key: login.key,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  return { db, login, client, ...(options.now ? { now: options.now } : {}) };
}

export function composioAgentRoutes(app: Hono, db: Db, options: ComposioAgentOptions = {}): void {
  const P = COMPOSIO_AGENT_PREFIX;
  const findSession = options.findSession ?? sessionByProcess;

  const guard = async (c: Context, next: Next) => {
    if (!composioOn(db)) return c.json({ error: COMPOSIO_OFF, code: 'off' }, 403);
    if (!fromCommand(c)) {
      return c.json({ error: COMPOSIO_AGENT_COMMAND_ONLY, code: 'refused' }, 403);
    }
    await next();
  };
  app.use(P, guard);
  app.use(`${P}/*`, guard);

  const contextOf = () => composioContext(db, options);
  const noKey = (c: Context) => c.json({ error: NO_COMPOSIO_KEY, code: 'no-key' }, 422);

  app.get(`${P}/version`, async (c) => {
    const ctx = contextOf();
    if (!ctx) return noKey(c);
    const caller = await agentCallerOf(db, findSession, c);
    return c.json({ version: relayVersion(ctx, caller) } satisfies ComposioAgentVersionResponse);
  });

  app.get(`${P}/tools`, async (c) => {
    const ctx = contextOf();
    if (!ctx) return noKey(c);
    const caller = await agentCallerOf(db, findSession, c);
    const listed = await listRelayTools(ctx, caller);
    if (!listed.ok) return c.json({ error: listed.error, code: listed.code }, listed.status);
    return c.json(listed.value satisfies ComposioAgentToolsResponse);
  });

  app.post(`${P}/call`, async (c) => {
    const ctx = contextOf();
    if (!ctx) return noKey(c);
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ error: 'Send { name, arguments } as JSON.', code: 'bad-input' }, 400);
    }
    const o =
      typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
    if (typeof o.name !== 'string' || o.name.trim() === '' || o.name.length > 200) {
      return c.json({ error: 'Name the tool.', code: 'bad-input' }, 400);
    }
    const caller = await agentCallerOf(db, findSession, c);
    const called = await relayCall(ctx, caller, o.name.trim(), o.arguments);
    if (!called.ok) return c.json({ error: called.error, code: called.code }, called.status);
    return c.json(called.value satisfies ComposioAgentCallResponse);
  });
}
