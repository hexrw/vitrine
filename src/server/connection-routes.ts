// Settings' Jira connections (src/shared/types.ts, Jira connections): the Jira sites Vitrine reads,
// where each one's login comes from, testing a login, connecting a site (its login checked against
// the site first, kept in <data>/connections.json, src/core/connections.ts) and removing one
// connected here. Mounted on the terminal bridge, so behind the same checks as every
// hosted-sessions endpoint (src/server/terminals.ts): an endpoint that takes an API token is
// reachable only from this server's own pages on this machine. The token goes one way: nothing
// here answers with it, and every message is scrubbed of it before it leaves or is logged.
import type { Hono } from 'hono';
import {
  basicAuth,
  type CheckOptions,
  checkJiraLogin,
  connectionsFile,
  type JiraLogin,
  jiraLoginInput,
  jiraSiteAddress,
  removeJiraSite,
  saveJiraSite,
  scrub,
} from '../core/connections.ts';
import { type JiraCredential, jiraSites } from '../core/providers/credentials.ts';
import type {
  JiraConnectError,
  JiraConnection,
  JiraConnectionsResponse,
  JiraConnectResponse,
  JiraTestResponse,
} from '../shared/types.ts';

export const CONNECTIONS_PREFIX = '/api/connections';

export interface ConnectionOptions extends CheckOptions {
  /** Where a connection's outcome is said (never with its token); the server's log by default. */
  log?: (line: string) => void;
}

function siteView(site: JiraCredential): JiraConnection {
  const source = site.source === 'env' || site.source === 'file' ? site.source : 'settings';
  return {
    host: site.host,
    url: site.base,
    email: site.email,
    account: site.account ?? null,
    source,
    removable: source === 'settings',
    connectedAt: site.connectedAt ?? null,
  };
}

const WHERE: Record<'env' | 'file', string> = {
  env: "the server's environment",
  file: 'secrets.env',
};
const whereOf = (site: JiraCredential) => WHERE[site.source === 'env' ? 'env' : 'file'];

export function connectionRoutes(
  app: Hono,
  options: ConnectionOptions,
  body: (req: Request) => Promise<Record<string, unknown>>,
): void {
  const log = options.log ?? ((line: string) => console.error(line));
  const find = (host: string) => jiraSites().find((s) => s.host === host) ?? null;

  app.get(`${CONNECTIONS_PREFIX}/jira`, (c) =>
    c.json({
      sites: jiraSites().map(siteView),
      file: connectionsFile(),
    } satisfies JiraConnectionsResponse),
  );

  /** The login a request names: what it typed, or for a test with no token the one kept. */
  const loginOf = (
    input: Record<string, unknown>,
    test: boolean,
  ): { login: JiraLogin } | { problem: string; field: JiraConnectError['field'] } => {
    if (test && (typeof input.token !== 'string' || input.token.trim() === '')) {
      const site = jiraSiteAddress(typeof input.site === 'string' ? input.site : '');
      if ('problem' in site) return { problem: site.problem, field: 'site' };
      const kept = find(site.host);
      if (!kept) {
        return {
          problem: `Paste the API token: no login is kept for ${site.host}.`,
          field: 'token',
        };
      }
      return {
        login: { url: kept.base, host: kept.host, email: kept.email, token: kept.token },
      };
    }
    return jiraLoginInput(input);
  };

  app.post(`${CONNECTIONS_PREFIX}/jira/test`, async (c) => {
    const input = loginOf(await body(c.req.raw), true);
    if ('problem' in input) {
      return c.json({ error: input.problem, field: input.field } satisfies JiraConnectError, 400);
    }
    const { login } = input;
    try {
      const checked = await checkJiraLogin(login, options);
      if (!checked.ok) {
        return c.json(
          { error: checked.problem, field: checked.field } satisfies JiraConnectError,
          422,
        );
      }
      return c.json({ account: checked.account } satisfies JiraTestResponse);
    } catch (error) {
      const why = scrub(error instanceof Error ? error.message : String(error), login.token);
      return c.json({ error: `The test did not run: ${why}`, field: null }, 500);
    }
  });

  app.put(`${CONNECTIONS_PREFIX}/jira`, async (c) => {
    const input = jiraLoginInput(await body(c.req.raw));
    if ('problem' in input) {
      return c.json({ error: input.problem, field: input.field } satisfies JiraConnectError, 400);
    }
    const { login } = input;
    const secrets = [login.token, basicAuth(login)];
    try {
      const existing = find(login.host);
      if (existing && existing.source !== 'settings') {
        return c.json(
          {
            error: `${login.host} is connected through ${whereOf(existing)}: change its login there.`,
            field: 'site',
          } satisfies JiraConnectError,
          409,
        );
      }
      const checked = await checkJiraLogin(login, options);
      if (!checked.ok) {
        log(`vitrine: jira ${login.host}: not connected: ${checked.problem}`);
        return c.json(
          { error: checked.problem, field: checked.field } satisfies JiraConnectError,
          422,
        );
      }
      saveJiraSite({
        url: login.url,
        email: login.email,
        token: login.token,
        account: checked.account,
        connectedAt: Date.now(),
      });
      log(`vitrine: jira ${login.host}: connected as ${checked.account}`);
      const site = find(login.host);
      if (!site) throw new Error(`${login.host} was saved but cannot be read back`);
      return c.json({ site: siteView(site) } satisfies JiraConnectResponse, 201);
    } catch (error) {
      const why = scrub(error instanceof Error ? error.message : String(error), ...secrets);
      log(`vitrine: jira ${login.host}: not connected: ${why}`);
      return c.json(
        {
          error: `${login.host} was not connected: ${why}`,
          field: null,
        } satisfies JiraConnectError,
        500,
      );
    }
  });

  app.delete(`${CONNECTIONS_PREFIX}/jira/:host`, (c) => {
    const host = c.req.param('host').toLowerCase();
    const site = find(host);
    if (site && site.source !== 'settings') {
      return c.json({ error: `${host} comes from ${whereOf(site)}: remove it there.` }, 409);
    }
    if (!removeJiraSite(host)) return c.json({ error: `${host} is not connected here.` }, 404);
    log(`vitrine: jira ${host}: removed`);
    return c.json({ ok: true });
  });
}
