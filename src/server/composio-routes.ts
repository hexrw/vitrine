// Composio's apps in Settings (src/shared/types.ts, Composio apps; docs/composio.md, "Apps"): the
// list, the catalogue's search, Connect (a sign-in link the page opens in the tab it reserved),
// the poll, Reconnect, Remove, Scope and Mode. Mounted by connectionRoutes, so on the terminal
// bridge behind the same checks as every Connections route. Each answers 409 while the `composio`
// setting is off and 422 while no key is kept, before any request leaves the Mac. The key goes
// only to Composio, through the client, and no answer or log line carries it or a sign-in link.
import type { Context, Hono } from 'hono';
import {
  type AppOutcome,
  type AppsContext,
  connectApp,
  listApps,
  pollApp,
  reconnectApp,
  removeApp,
  searchToolkits,
  setMode,
  setScope,
} from '../core/composio/apps.ts';
import { ComposioClient } from '../core/composio/client.ts';
import { COMPOSIO_OFF, composioOn } from '../core/composio/login.ts';
import { dropEmptyScopes } from '../core/composio/scopes.ts';
import { composioLogin } from '../core/connections.ts';
import type { Db } from '../core/db.ts';
import type { FetchLike } from '../core/providers/http.ts';
import type {
  ComposioAppRemoveResponse,
  ComposioAppResponse,
  ComposioAppsResponse,
  ComposioConnectResponse,
  ComposioToolkitsResponse,
} from '../shared/types.ts';

export const COMPOSIO_APPS_PREFIX = '/api/connections/composio';

/** Said while no key is kept. */
export const NO_COMPOSIO_KEY = 'No Composio key is kept: add one in Settings, Composio, first.';

export interface ComposioAppRouteOptions {
  log: (line: string) => void;
  fetch?: FetchLike;
  now?: () => number;
}

export function composioAppRoutes(
  app: Hono,
  options: ComposioAppRouteOptions,
  body: (req: Request) => Promise<Record<string, unknown>>,
  db: Db | null,
): void {
  const P = COMPOSIO_APPS_PREFIX;

  /** The store, the kept login and a client for it; or the refusal, before anything is sent. */
  const contextOf = (): AppsContext | { status: 409 | 422; error: string } => {
    if (!db || !composioOn(db)) return { status: 409, error: COMPOSIO_OFF };
    const login = composioLogin();
    if (!login) return { status: 422, error: NO_COMPOSIO_KEY };
    const client = new ComposioClient({
      region: login.region,
      key: login.key,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
    return { db, login, client, ...(options.now ? { now: options.now } : {}) };
  };

  const refused = (c: Context, r: { status: 409 | 422; error: string }) =>
    c.json({ error: r.error }, r.status);

  function answer<T, A>(c: Context, outcome: AppOutcome<T>, shape: (v: T) => A, status = 200) {
    if (!outcome.ok) return c.json({ error: outcome.error }, outcome.status);
    return c.json(shape(outcome.value), status as 200 | 201);
  }

  const readBody = async (req: Request) => {
    try {
      return await body(req);
    } catch {
      return {};
    }
  };

  app.get(`${P}/apps`, async (c) => {
    const ctx = contextOf();
    if ('error' in ctx) return refused(c, ctx);
    const listed = await listApps(ctx);
    return c.json(listed satisfies ComposioAppsResponse);
  });

  app.get(`${P}/toolkits`, async (c) => {
    const ctx = contextOf();
    if ('error' in ctx) return refused(c, ctx);
    const found = await searchToolkits(ctx, c.req.query('q') ?? '');
    return answer(c, found, (toolkits): ComposioToolkitsResponse => ({ toolkits }));
  });

  app.post(`${P}/apps`, async (c) => {
    const ctx = contextOf();
    if ('error' in ctx) return refused(c, ctx);
    const outcome = await connectApp(ctx, await readBody(c.req.raw));
    if (outcome.ok) {
      options.log(`vitrine: composio app ${outcome.value.app.toolkit}: sign-in started`);
    } else {
      options.log(`vitrine: composio app: not started: ${outcome.error}`);
    }
    return answer(c, outcome, (v): ComposioConnectResponse => v, 201);
  });

  // A read that stores, as the list does: only what the service says of the account, never anything
  // of the caller's, so it needs no table's answer as a write (docs/composio.md).
  app.get(`${P}/apps/:id`, async (c) => {
    const ctx = contextOf();
    if ('error' in ctx) return refused(c, ctx);
    const outcome = await pollApp(ctx, c.req.param('id'));
    return answer(c, outcome, (app): ComposioAppResponse => ({ app }));
  });

  app.post(`${P}/apps/:id/reconnect`, async (c) => {
    const ctx = contextOf();
    if ('error' in ctx) return refused(c, ctx);
    const outcome = await reconnectApp(ctx, c.req.param('id'));
    if (outcome.ok) {
      options.log(`vitrine: composio app ${outcome.value.app.toolkit}: sign-in started again`);
    }
    return answer(c, outcome, (v): ComposioConnectResponse => v);
  });

  app.delete(`${P}/apps/:id`, async (c) => {
    const ctx = contextOf();
    if ('error' in ctx) return refused(c, ctx);
    const outcome = await removeApp(ctx, c.req.param('id'));
    // A scope left without apps loses its Composio session (src/core/composio/scopes.ts).
    if (outcome.ok) dropEmptyScopes(ctx.db, ctx.login.userId);
    options.log(
      outcome.ok
        ? `vitrine: composio app removed${outcome.value.revoked ? ' (revoked at its provider)' : ''}`
        : `vitrine: composio app: removal not finished: ${outcome.error}`,
    );
    return answer(c, outcome, (v): ComposioAppRemoveResponse => ({ ok: true, revoked: v.revoked }));
  });

  app.put(`${P}/apps/:id/scope`, async (c) => {
    const ctx = contextOf();
    if ('error' in ctx) return refused(c, ctx);
    const outcome = setScope(ctx, c.req.param('id'), await readBody(c.req.raw));
    if (outcome.ok) dropEmptyScopes(ctx.db, ctx.login.userId);
    return answer(c, outcome, (app): ComposioAppResponse => ({ app }));
  });

  app.put(`${P}/apps/:id/mode`, async (c) => {
    const ctx = contextOf();
    if ('error' in ctx) return refused(c, ctx);
    const outcome = setMode(ctx, c.req.param('id'), await readBody(c.req.raw));
    if (outcome.ok) dropEmptyScopes(ctx.db, ctx.login.userId);
    return answer(c, outcome, (app): ComposioAppResponse => ({ app }));
  });
}
