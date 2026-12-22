// Settings' Connections (src/shared/types.ts, Jira connections and Connections): every login
// Vitrine reads for GitHub, GitLab and Jira and where each comes from (src/core/connection-list.ts),
// and the Composio login (docs/composio.md; tested and added only while its setting is on),
// testing a login, adding one (checked against the provider first, kept in
// <data>/connections.json, src/core/connections.ts), removing one added here, and Move into
// Vitrine for one from the environment or secrets.env. Mounted on the terminal bridge, so behind the same checks as every
// hosted-sessions endpoint (src/server/terminals.ts): an endpoint that takes an API token is
// reachable only from this server's own pages on this machine. The token goes one way: nothing
// here answers with it, and every message is scrubbed of it before it leaves or is logged.
import type { Hono } from 'hono';
import { checkComposioKey } from '../core/composio/client.ts';
import {
  COMPOSIO_OFF,
  composioHost,
  composioLoginInput,
  composioOn,
} from '../core/composio/login.ts';
import {
  allLogins,
  checkLogin,
  composioLoginOf,
  connectionView,
  keepLogin,
  listConnections,
  projectsUsing,
} from '../core/connection-list.ts';
import {
  basicAuth,
  type CheckOptions,
  type ConnectionKind,
  checkJiraLogin,
  checkTokenLogin,
  composioLogin,
  connectionsFile,
  type ForgeKind,
  forgeAddress,
  type JiraLogin,
  jiraLoginInput,
  jiraSiteAddress,
  rememberCheck,
  rememberComposioCheck,
  removeComposioLogin,
  removeJiraSite,
  removeLogin,
  saveComposioLogin,
  saveGitHubLogin,
  saveGitLabLogin,
  saveJiraSite,
  scrub,
  tokenLoginInput,
} from '../core/connections.ts';
import type { Db } from '../core/db.ts';
import {
  type Credentials,
  githubLogin,
  gitlabLogin,
  type JiraCredential,
  jiraSites,
  machineCredentials,
} from '../core/providers/credentials.ts';
import type {
  Connection,
  ConnectionMoveResponse,
  ConnectionProvider,
  ConnectionRemoveResponse,
  ConnectionsResponse,
  ConnectResponse,
  JiraConnectError,
  JiraConnection,
  JiraConnectionsResponse,
  JiraConnectResponse,
  JiraTestResponse,
} from '../shared/types.ts';
import { composioAppRoutes } from './composio-routes.ts';

export const CONNECTIONS_PREFIX = '/api/connections';

export interface ConnectionOptions extends CheckOptions {
  /** Where a connection's outcome is said (never with its token); the server's log by default. */
  log?: (line: string) => void;
  /** Where gh's and glab's logins are asked; the machine's by default. */
  credentials?: Credentials;
}

let machine: Credentials | null = null;

/** gh's and glab's logins on this machine, asked through one cache for every route. */
export function sharedCredentials(): Credentials {
  machine ??= machineCredentials();
  return machine;
}
const FORGES: readonly string[] = ['github', 'gitlab'];
const isForge = (p: string): p is ForgeKind => FORGES.includes(p);
const isProvider = (p: string): p is ConnectionKind => p === 'jira' || isForge(p);
const NAME: Record<ConnectionProvider, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  jira: 'Jira',
  composio: 'Composio',
};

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
  db: Db | null = null,
): void {
  const log = options.log ?? ((line: string) => console.error(line));
  const find = (host: string) => jiraSites().find((s) => s.host === host) ?? null;
  const credentials = () => {
    if (options.credentials) return options.credentials;
    return sharedCredentials();
  };
  const using = () => projectsUsing(db);
  const loginOfHost = async (provider: ConnectionProvider, host: string) =>
    (await allLogins(db, credentials())).find((l) => l.provider === provider && l.host === host) ??
    null;
  const viewOf = async (provider: ConnectionProvider, host: string): Promise<Connection | null> => {
    const login = await loginOfHost(provider, host);
    return login ? connectionView(login, using()) : null;
  };

  app.get(`${CONNECTIONS_PREFIX}/jira`, (c) =>
    c.json({
      sites: jiraSites().map(siteView),
      file: connectionsFile(),
    } satisfies JiraConnectionsResponse),
  );

  /** Whether a request carries a token of its own; a test without one tests the login kept. */
  const typedToken = (input: Record<string, unknown>): boolean =>
    typeof input.token === 'string' && input.token.trim() !== '';

  /** The login a request names: what it typed, or for a test with no token the one kept. */
  const loginOf = (
    input: Record<string, unknown>,
    test: boolean,
  ): { login: JiraLogin } | { problem: string; field: JiraConnectError['field'] } => {
    if (test && !typedToken(input)) {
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
    const typed = await body(c.req.raw);
    const input = loginOf(typed, true);
    if ('problem' in input) {
      return c.json({ error: input.problem, field: input.field } satisfies JiraConnectError, 400);
    }
    const { login } = input;
    try {
      const checked = await checkJiraLogin(login, options);
      // Only a test of the kept login says what the kept login is: a typed token is not it.
      if (!typedToken(typed)) rememberCheck('jira', login.host, checked);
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
    const typed = await body(c.req.raw);
    if (typeof typed.token !== 'string' || typed.token.trim() === '') {
      // Edit: the token of the site added here, kept as it is.
      const site = jiraSiteAddress(typeof typed.site === 'string' ? typed.site : '');
      const kept = 'host' in site ? find(site.host) : null;
      if (kept?.source === 'settings') typed.token = kept.token;
    }
    const input = jiraLoginInput(typed);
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
      rememberCheck('jira', login.host, checked);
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
    const projects = using()('jira', host);
    if (!removeJiraSite(host)) return c.json({ error: `${host} is not connected here.` }, 404);
    log(`vitrine: jira ${host}: removed`);
    return c.json({ ok: true, projects } satisfies ConnectionRemoveResponse);
  });

  // ------------------------------------------- Composio (docs/composio.md), before the rest
  // One login: a project API key, its region and the user Vitrine acts as. Test and add make a
  // request to Composio, so they are refused while the `composio` setting is off; removing is not.

  const composioOff = () => ({ error: COMPOSIO_OFF, field: null }) satisfies JiraConnectError;
  const composioView = (): Connection | null => {
    const kept = composioLogin();
    return kept ? connectionView(composioLoginOf(kept), using()) : null;
  };

  app.post(`${CONNECTIONS_PREFIX}/composio/test`, async (c) => {
    if (!composioOn(db)) return c.json(composioOff(), 409);
    const kept = composioLogin();
    const input = composioLoginInput(await body(c.req.raw), kept);
    if ('problem' in input) {
      return c.json({ error: input.problem, field: input.field } satisfies JiraConnectError, 400);
    }
    const { login } = input;
    try {
      const checked = await checkComposioKey(login, options);
      // Only a test of the kept key, in its own region, says what the kept login is.
      if (login.keptKey && kept?.region === login.region) rememberComposioCheck(checked, login.key);
      if (!checked.ok) {
        return c.json(
          { error: checked.problem, field: checked.field } satisfies JiraConnectError,
          422,
        );
      }
      return c.json({ account: checked.account } satisfies JiraTestResponse);
    } catch (error) {
      const why = scrub(error instanceof Error ? error.message : String(error), login.key);
      return c.json({ error: `The test did not run: ${why}`, field: null }, 500);
    }
  });

  app.put(`${CONNECTIONS_PREFIX}/composio`, async (c) => {
    if (!composioOn(db)) return c.json(composioOff(), 409);
    const kept = composioLogin();
    const input = composioLoginInput(await body(c.req.raw), kept);
    if ('problem' in input) {
      return c.json({ error: input.problem, field: input.field } satisfies JiraConnectError, 400);
    }
    const { login } = input;
    const host = composioHost(login.region);
    try {
      const checked = await checkComposioKey(login, options);
      if (!checked.ok) {
        log(`vitrine: composio ${host}: not connected: ${checked.problem}`);
        return c.json(
          { error: checked.problem, field: checked.field } satisfies JiraConnectError,
          422,
        );
      }
      const now = Date.now();
      saveComposioLogin({
        region: login.region,
        key: login.key,
        userId: login.userId,
        account: checked.account,
        problem: null,
        checkedAt: now,
        connectedAt: login.keptKey && kept ? (kept.connectedAt ?? now) : now,
      });
      log(`vitrine: composio ${host}: connected as ${checked.account}, user ${login.userId}`);
      const connection = composioView();
      if (!connection) throw new Error('the Composio login was saved but cannot be read back');
      return c.json({ connection } satisfies ConnectResponse, 201);
    } catch (error) {
      const why = scrub(error instanceof Error ? error.message : String(error), login.key);
      log(`vitrine: composio ${host}: not connected: ${why}`);
      return c.json(
        { error: `Composio was not connected: ${why}`, field: null } satisfies JiraConnectError,
        500,
      );
    }
  });

  app.delete(`${CONNECTIONS_PREFIX}/composio/:host`, (c) => {
    const host = c.req.param('host').toLowerCase();
    const kept = composioLogin();
    if (!kept || composioHost(kept.region) !== host) {
      return c.json({ error: `No Composio key is kept for ${host}.` }, 404);
    }
    removeComposioLogin();
    log(`vitrine: composio ${host}: removed`);
    return c.json({ ok: true, projects: [] } satisfies ConnectionRemoveResponse);
  });

  // Composio's apps (src/server/composio-routes.ts), before the routes every provider shares.
  composioAppRoutes(app, { log, ...(options.fetch ? { fetch: options.fetch } : {}) }, body, db);

  // ------------------------------------------------- every provider (Connections)

  app.get(CONNECTIONS_PREFIX, async (c) =>
    c.json({
      connections: await listConnections(db, credentials()),
      file: connectionsFile(),
    } satisfies ConnectionsResponse),
  );

  app.post(`${CONNECTIONS_PREFIX}/:provider/test`, async (c) => {
    const provider = c.req.param('provider');
    if (!isForge(provider)) return c.json({ error: `No provider called ${provider}.` }, 404);
    const typed = await body(c.req.raw);
    let token: string;
    let address: { url: string; host: string };
    if (!typedToken(typed)) {
      const site = forgeAddress(provider, typeof typed.site === 'string' ? typed.site : '');
      if ('problem' in site) {
        return c.json({ error: site.problem, field: 'site' } satisfies JiraConnectError, 400);
      }
      const kept = await loginOfHost(provider, site.host);
      if (!kept) {
        const error = `Paste the token: no login is kept for ${site.host}.`;
        return c.json({ error, field: 'token' } satisfies JiraConnectError, 400);
      }
      token = kept.credential.token;
      address = { url: kept.url, host: kept.host };
    } else {
      const input = tokenLoginInput(provider, typed);
      if ('problem' in input) {
        return c.json({ error: input.problem, field: input.field } satisfies JiraConnectError, 400);
      }
      token = input.login.token;
      address = input.login;
    }
    try {
      const checked = await checkTokenLogin({ kind: provider, ...address, token }, options);
      // Only a test of the kept login says what the kept login is: a typed token is not it.
      if (!typedToken(typed)) rememberCheck(provider, address.host, checked);
      if (!checked.ok) {
        return c.json(
          { error: checked.problem, field: checked.field } satisfies JiraConnectError,
          422,
        );
      }
      return c.json({ account: checked.account } satisfies JiraTestResponse);
    } catch (error) {
      const why = scrub(error instanceof Error ? error.message : String(error), token);
      return c.json({ error: `The test did not run: ${why}`, field: null }, 500);
    }
  });

  app.put(`${CONNECTIONS_PREFIX}/:provider`, async (c) => {
    const provider = c.req.param('provider');
    if (!isForge(provider)) return c.json({ error: `No provider called ${provider}.` }, 404);
    const typed = await body(c.req.raw);
    const current = (host: string) =>
      provider === 'github' ? githubLogin(host) : gitlabLogin(host);
    if (typeof typed.token !== 'string' || typed.token.trim() === '') {
      // Edit: the token added here, kept as it is.
      const site = forgeAddress(provider, typeof typed.site === 'string' ? typed.site : '');
      const kept = 'host' in site ? current(site.host) : null;
      if (kept?.source === 'settings') typed.token = kept.token;
    }
    const input = tokenLoginInput(provider, typed);
    if ('problem' in input) {
      return c.json({ error: input.problem, field: input.field } satisfies JiraConnectError, 400);
    }
    const { login } = input;
    const name = NAME[provider];
    try {
      const existing = current(login.host);
      if (existing && existing.source !== 'settings') {
        const where = existing.source === 'env' ? "the server's environment" : 'secrets.env';
        return c.json(
          {
            error: `${login.host} has a ${name} login from ${where}: change it there, or use Move into Vitrine.`,
            field: 'site',
          } satisfies JiraConnectError,
          409,
        );
      }
      const checked = await checkTokenLogin(login, options);
      if (!checked.ok) {
        log(`vitrine: ${provider} ${login.host}: not connected: ${checked.problem}`);
        return c.json(
          { error: checked.problem, field: checked.field } satisfies JiraConnectError,
          422,
        );
      }
      const stamp = { token: login.token, account: checked.account, connectedAt: Date.now() };
      if (provider === 'github') saveGitHubLogin({ host: login.host, ...stamp });
      else saveGitLabLogin({ url: login.url, ...stamp });
      rememberCheck(provider, login.host, checked);
      log(`vitrine: ${provider} ${login.host}: connected as ${checked.account}`);
      const connection = await viewOf(provider, login.host);
      if (!connection) throw new Error(`${login.host} was saved but cannot be read back`);
      return c.json({ connection } satisfies ConnectResponse, 201);
    } catch (error) {
      const why = scrub(error instanceof Error ? error.message : String(error), login.token);
      log(`vitrine: ${provider} ${login.host}: not connected: ${why}`);
      return c.json(
        {
          error: `${login.host} was not connected: ${why}`,
          field: null,
        } satisfies JiraConnectError,
        500,
      );
    }
  });

  app.delete(`${CONNECTIONS_PREFIX}/:provider/:host`, async (c) => {
    const provider = c.req.param('provider');
    if (!isForge(provider)) return c.json({ error: `No provider called ${provider}.` }, 404);
    const host = c.req.param('host').toLowerCase();
    const login = await loginOfHost(provider, host);
    if (login && login.credential.source !== 'settings') {
      return c.json(
        {
          error: `${host}'s ${NAME[provider]} login is not from here: remove it where it comes from.`,
        },
        409,
      );
    }
    const projects = using()(provider, host);
    if (!removeLogin(provider, host)) {
      return c.json({ error: `${host} has no ${NAME[provider]} login added here.` }, 404);
    }
    log(`vitrine: ${provider} ${host}: removed`);
    return c.json({ ok: true, projects } satisfies ConnectionRemoveResponse);
  });

  /** Move into Vitrine: a login from the environment or secrets.env, copied once it passes. */
  app.post(`${CONNECTIONS_PREFIX}/:provider/:host/move`, async (c) => {
    const provider = c.req.param('provider');
    if (!isProvider(provider)) return c.json({ error: `No provider called ${provider}.` }, 404);
    const host = c.req.param('host').toLowerCase();
    const login = await loginOfHost(provider, host);
    if (!login) return c.json({ error: `No ${NAME[provider]} login is read for ${host}.` }, 404);
    const { source, token } = login.credential;
    if (source !== 'env' && source !== 'file') {
      return c.json(
        { error: `${host}'s ${NAME[provider]} login is not from the environment or secrets.env.` },
        409,
      );
    }
    try {
      const checked = await checkLogin(login, options);
      rememberCheck(provider, host, checked);
      if (!checked.ok) {
        return c.json(
          {
            error: `Not moved: ${checked.problem}`,
            field: checked.field,
          } satisfies JiraConnectError,
          422,
        );
      }
      keepLogin(login, checked.account);
      log(`vitrine: ${provider} ${host}: copied into connections.json`);
      const connection = connectionView(login, using());
      return c.json({
        connection,
        delete: connection.variables,
      } satisfies ConnectionMoveResponse);
    } catch (error) {
      const why = scrub(error instanceof Error ? error.message : String(error), token);
      log(`vitrine: ${provider} ${host}: not moved: ${why}`);
      return c.json({ error: `${host} was not moved: ${why}`, field: null }, 500);
    }
  });
}
