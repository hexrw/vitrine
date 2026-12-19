// Composio without Composio, for the Composio login and apps (server and command tests) and the
// stages after them: a small HTTP server on this machine answering the REST v3.1 calls Vitrine
// makes, with the header and error shape Composio's documentation shows (docs.composio.dev,
// "Authenticating to Composio"). The client is pointed at it with VITRINE_COMPOSIO_API; tests
// never reach the real service.
//
//   GET    /api/v3.1/auth/session/info                 who the project key is (401 for any other)
//   GET    /api/v3.1/toolkits?search=&limit=           the catalogue (`toolkits`, invented)
//   POST   /api/v3.1/tool_router/session               a session for a user ({ user_id, ... })
//   POST   /api/v3.1/tool_router/session/:id/link      { toolkit, alias? }: a pending account and
//                                                      its sign-in page (`redirect_url`)
//   GET    /api/v3.1/connected_accounts?user_ids=&toolkit_slugs=   the accounts, filtered
//   GET    /api/v3.1/connected_accounts/:id            one account
//   POST   /api/v3.1/connected_accounts/:id/refresh    a new sign-in for it (back to INITIATED)
//   POST   /api/v3.1/connected_accounts/:id/revoke     revoked at the app's provider
//   DELETE /api/v3.1/connected_accounts/:id            gone
//   GET    /link/:token                                the sign-in page (no key: a browser opens it)
//   POST   /link/:token                                its Allow button: the account turns ACTIVE
//
// A sign-in is finished by the test, as the app's provider would: `connect(toolkit)` turns the
// newest pending account of that toolkit ACTIVE (or FAILED, EXPIRED); a browser test, whose fake
// runs in another process, presses Allow on the sign-in page instead.
//
// Every request is recorded: method, path, query, whether it carried the key in x-api-key, the
// names of the headers it carried (never a value) and its JSON body. Switches:
//   down   every answer is 503 with Composio's error shape
//   limit  the next `count` answers are 429 with `Retry-After: <retryAfter>`
//   fail   one route by its name (FakeRouteName) answers with that status until cleared
//
// Later stages add their endpoints to ROUTES (sessions with filters, tools, each session's MCP
// endpoint with tools/list and tools/call) and their state to `Fake`, in this file.

export interface FakeComposioRequest {
  method: string;
  path: string;
  query: string;
  /** The key given to the fake arrived in x-api-key. */
  keyed: boolean;
  /** The names of the headers it carried, lower case; never their values. */
  headers: string[];
  /** The JSON body it carried; null for none. */
  body: unknown;
}

export interface FakeToolkit {
  slug: string;
  name: string;
  description: string;
}

export type FakeAccountStatus = 'INITIATED' | 'ACTIVE' | 'FAILED' | 'EXPIRED' | 'INACTIVE';

export interface FakeAccount {
  id: string;
  userId: string;
  toolkit: string;
  status: FakeAccountStatus;
  alias: string | null;
  /** What the app's provider says the account is (an address); set when the sign-in finishes. */
  email: string | null;
  /** Revoked at the app's provider (revoke), not yet deleted. */
  revoked: boolean;
  createdAt: number;
  /** The token of its latest sign-in page (link, refresh). */
  link?: string | null;
}

export interface FakeSession {
  id: string;
  userId: string;
  /** The body it was made with, as sent. */
  config: unknown;
}

export type FakeRouteName =
  | 'who'
  | 'toolkits'
  | 'session'
  | 'link'
  | 'accounts'
  | 'account'
  | 'refresh'
  | 'revoke'
  | 'delete'
  | 'page'
  | 'allow';

export interface FakeComposio {
  /** http://127.0.0.1:<port>: the value for VITRINE_COMPOSIO_API. */
  url: string;
  /** 127.0.0.1:<port> */
  host: string;
  requests: FakeComposioRequest[];
  down: boolean;
  limit: { count: number; retryAfter: string } | null;
  /** A route by name answers with this status (and Composio's error shape) until cleared. */
  fail: Partial<Record<FakeRouteName, number>>;
  /** The catalogue the toolkits route searches. */
  toolkits: FakeToolkit[];
  /** Every account the fake holds, any user's; tests may add one made elsewhere. */
  accounts: FakeAccount[];
  sessions: FakeSession[];
  /**
   * Finishes the newest pending sign-in of `toolkit`, as the app's provider would: ACTIVE with
   * the address it names, unless `status` says FAILED or EXPIRED. Throws when none is pending.
   */
  connect(
    toolkit: string,
    options?: { status?: FakeAccountStatus; email?: string; userId?: string },
  ): FakeAccount;
  stop(): void;
}

/** What a route sees: the request, the fake's state, and whether the key was right. */
interface Call {
  req: Request;
  url: URL;
  keyed: boolean;
  fake: Fake;
  body: unknown;
}

interface Fake {
  project: { id: string; name: string };
  org: { id: string; name: string };
  state: FakeComposio;
  /** Counts for the ids the fake makes. */
  next: number;
}

interface Route {
  name: FakeRouteName;
  method: string;
  path: RegExp;
  /** Answered without the key: only the sign-in page, which a browser opens. */
  open?: boolean;
  answer(call: Call, match: RegExpMatchArray): Response | Promise<Response>;
}

/** Composio's error shape: `{ error: { message, code, status } }`. */
export const composioError = (status: number, message: string, code = status * 100) =>
  Response.json({ error: { message, code, status } }, { status });

/** The invented catalogue: a few apps, and the three Vitrine keeps as its own connections. */
export const FAKE_TOOLKITS: readonly FakeToolkit[] = [
  { slug: 'gmail', name: 'Gmail', description: 'Read, search and send mail in a Google mailbox.' },
  { slug: 'outlook', name: 'Outlook', description: 'Mail and calendar of a Microsoft account.' },
  { slug: 'googlecalendar', name: 'Google Calendar', description: 'Events and calendars.' },
  { slug: 'slack', name: 'Slack', description: 'Channels, messages and users of a workspace.' },
  { slug: 'notion', name: 'Notion', description: 'Pages and databases of a workspace.' },
  { slug: 'github', name: 'GitHub', description: 'Repositories, issues and pull requests.' },
  { slug: 'gitlab', name: 'GitLab', description: 'Projects, issues and merge requests.' },
  { slug: 'jira', name: 'Jira', description: 'Issues and projects of an Atlassian site.' },
];

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * An account as Composio's connected-accounts routes show it. `data` carries what the provider
 * said and a token-like value, so a test can check that Vitrine passes neither on but the address.
 */
const accountJson = (a: FakeAccount) => ({
  id: a.id,
  user_id: a.userId,
  status: a.status,
  alias: a.alias,
  toolkit: { slug: a.toolkit },
  auth_config: { id: `ac_${a.toolkit}`, is_composio_managed: true },
  data: a.email ? { email: a.email, access_token: `fake-token-${a.id}` } : {},
  is_disabled: a.revoked,
  created_at: iso(a.createdAt),
  updated_at: iso(a.createdAt),
});

const field = (body: unknown, name: string): unknown =>
  body && typeof body === 'object' ? (body as Record<string, unknown>)[name] : undefined;

const accountOf = (fake: Fake, id: string | undefined) =>
  fake.state.accounts.find((a) => a.id === id) ?? null;

const ROUTES: Route[] = [
  {
    name: 'who',
    method: 'GET',
    path: /^\/api\/v3\.1\/auth\/session\/info$/,
    answer: ({ fake }) =>
      Response.json({
        project: { id: fake.project.id, name: fake.project.name, org: { ...fake.org } },
        org: { ...fake.org },
        api_key: { name: 'vitrine' },
      }),
  },
  {
    name: 'toolkits',
    method: 'GET',
    path: /^\/api\/v3\.1\/toolkits$/,
    answer: ({ url, fake }) => {
      const words = (url.searchParams.get('search') ?? '').trim().toLowerCase();
      const limit = Number(url.searchParams.get('limit') ?? '20') || 20;
      const found = fake.state.toolkits.filter(
        (t) =>
          !words ||
          t.slug.includes(words) ||
          t.name.toLowerCase().includes(words) ||
          t.description.toLowerCase().includes(words),
      );
      return Response.json({
        items: found.slice(0, limit).map((t) => ({
          slug: t.slug,
          name: t.name,
          meta: { description: t.description, logo: null },
        })),
        next_cursor: null,
        total_items: found.length,
      });
    },
  },
  {
    name: 'session',
    method: 'POST',
    path: /^\/api\/v3\.1\/tool_router\/session$/,
    answer: ({ body, fake, url }) => {
      const userId = field(body, 'user_id');
      if (typeof userId !== 'string' || !userId) return composioError(400, 'user_id is required');
      fake.next++;
      const session: FakeSession = { id: `trs_fake${fake.next}`, userId, config: body };
      fake.state.sessions.push(session);
      return Response.json(
        {
          session_id: session.id,
          mcp: { type: 'http', url: `${url.origin}/tool_router/${session.id}/mcp` },
        },
        { status: 201 },
      );
    },
  },
  {
    name: 'link',
    method: 'POST',
    path: /^\/api\/v3\.1\/tool_router\/session\/([^/]+)\/link$/,
    answer: ({ body, fake, url }, match) => {
      const session = fake.state.sessions.find((s) => s.id === match[1]);
      if (!session) return composioError(404, 'Session not found');
      const toolkit = field(body, 'toolkit');
      if (typeof toolkit !== 'string' || !fake.state.toolkits.some((t) => t.slug === toolkit)) {
        return composioError(400, `Unknown toolkit ${String(toolkit)}`);
      }
      const alias = field(body, 'alias');
      fake.next++;
      const account: FakeAccount = {
        id: `ca_fake${fake.next}`,
        userId: session.userId,
        toolkit,
        status: 'INITIATED',
        alias: typeof alias === 'string' && alias ? alias : null,
        email: null,
        revoked: false,
        createdAt: Date.now(),
      };
      const token = `lk_fake${fake.next}`;
      account.link = token;
      fake.state.accounts.push(account);
      return Response.json({
        link_token: token,
        redirect_url: `${url.origin}/link/${token}`,
        expires_at: iso(Date.now() + 10 * 60_000),
        connected_account_id: account.id,
      });
    },
  },
  {
    name: 'accounts',
    method: 'GET',
    path: /^\/api\/v3\.1\/connected_accounts$/,
    answer: ({ url, fake }) => {
      const list = (name: string) =>
        (url.searchParams.get(name) ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      const users = list('user_ids');
      const toolkits = list('toolkit_slugs');
      const items = fake.state.accounts.filter(
        (a) =>
          (users.length === 0 || users.includes(a.userId)) &&
          (toolkits.length === 0 || toolkits.includes(a.toolkit)),
      );
      return Response.json({ items: items.map(accountJson), next_cursor: null });
    },
  },
  {
    name: 'account',
    method: 'GET',
    path: /^\/api\/v3\.1\/connected_accounts\/([^/]+)$/,
    answer: ({ fake }, match) => {
      const account = accountOf(fake, match[1]);
      return account
        ? Response.json(accountJson(account))
        : composioError(404, 'Connected account not found');
    },
  },
  {
    name: 'refresh',
    method: 'POST',
    path: /^\/api\/v3\.1\/connected_accounts\/([^/]+)\/refresh$/,
    answer: ({ fake, url }, match) => {
      const account = accountOf(fake, match[1]);
      if (!account) return composioError(404, 'Connected account not found');
      account.status = 'INITIATED';
      fake.next++;
      account.link = `lk_fake${fake.next}`;
      return Response.json({
        id: account.id,
        status: account.status,
        redirect_url: `${url.origin}/link/${account.link}`,
      });
    },
  },
  {
    name: 'revoke',
    method: 'POST',
    path: /^\/api\/v3\.1\/connected_accounts\/([^/]+)\/revoke$/,
    answer: ({ fake }, match) => {
      const account = accountOf(fake, match[1]);
      if (!account) return composioError(404, 'Connected account not found');
      account.revoked = true;
      account.status = 'INACTIVE';
      return Response.json({ success: true });
    },
  },
  {
    name: 'delete',
    method: 'DELETE',
    path: /^\/api\/v3\.1\/connected_accounts\/([^/]+)$/,
    answer: ({ fake }, match) => {
      const account = accountOf(fake, match[1]);
      if (!account) return composioError(404, 'Connected account not found');
      fake.state.accounts.splice(fake.state.accounts.indexOf(account), 1);
      return Response.json({ success: true });
    },
  },
  {
    name: 'page',
    method: 'GET',
    path: /^\/link\/([^/]+)$/,
    open: true,
    answer: () =>
      new Response(
        '<!doctype html><title>Sign in</title><p>The fake Composio sign-in page.</p><form method="post"><button>Allow</button></form>',
        { headers: { 'Content-Type': 'text/html' } },
      ),
  },
  {
    name: 'allow',
    method: 'POST',
    path: /^\/link\/([^/]+)$/,
    open: true,
    answer: ({ fake }, match) => {
      const account = fake.state.accounts.find(
        (a) => a.link === match[1] && a.status === 'INITIATED',
      );
      if (!account) return new Response('No sign-in is waiting on this page.', { status: 404 });
      account.status = 'ACTIVE';
      account.email = 'agents@example.com';
      return new Response(
        '<!doctype html><title>Signed in</title><p>Signed in. You can close this tab.</p>',
        { headers: { 'Content-Type': 'text/html' } },
      );
    },
  },
];

export function startFakeComposio({
  key,
  project = 'Agents',
  org = 'Example Org',
}: {
  /** The one project key the fake accepts. */
  key: string;
  project?: string;
  org?: string;
}): FakeComposio {
  const state: FakeComposio = {
    url: '',
    host: '',
    requests: [],
    down: false,
    limit: null,
    fail: {},
    toolkits: FAKE_TOOLKITS.map((t) => ({ ...t })),
    accounts: [],
    sessions: [],
    connect: (toolkit, options = {}) => {
      const pending = state.accounts
        .filter(
          (a) =>
            a.toolkit === toolkit &&
            a.status === 'INITIATED' &&
            (options.userId === undefined || a.userId === options.userId),
        )
        .at(-1);
      if (!pending) throw new Error(`no pending sign-in for ${toolkit}`);
      pending.status = options.status ?? 'ACTIVE';
      if (pending.status === 'ACTIVE') {
        pending.email = options.email ?? 'agents@example.com';
      }
      return pending;
    },
    stop: () => server.stop(true),
  };
  const fake: Fake = {
    project: { id: 'pr_example01', name: project },
    org: { id: 'ok_example01', name: org },
    state,
    next: 0,
  };
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url);
      const keyed = req.headers.get('x-api-key') === key;
      const raw = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text();
      let body: unknown = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      state.requests.push({
        method: req.method,
        path: url.pathname,
        query: url.search,
        keyed,
        headers: [...req.headers.keys()].map((h) => h.toLowerCase()).sort(),
        body,
      });
      if (state.down) return composioError(503, 'Service temporarily unavailable');
      if (state.limit && state.limit.count > 0) {
        state.limit.count--;
        const limited = composioError(429, 'Rate limit exceeded');
        limited.headers.set('Retry-After', state.limit.retryAfter);
        return limited;
      }
      for (const route of ROUTES) {
        const match = route.method === req.method ? url.pathname.match(route.path) : null;
        if (!match) continue;
        if (!keyed && !route.open) {
          return composioError(401, 'Invalid API key provided', 10401);
        }
        const failing = state.fail[route.name];
        if (failing) return composioError(failing, `The fake's ${route.name} route is failing`);
        return await route.answer({ req, url, keyed, fake, body }, match);
      }
      return composioError(404, `No route for ${req.method} ${url.pathname}`);
    },
  });
  state.host = `127.0.0.1:${server.port}`;
  state.url = `http://${state.host}`;
  return state;
}
