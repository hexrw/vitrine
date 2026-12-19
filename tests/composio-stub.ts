// Composio without Composio, for the Composio login (server and command tests) and the stages
// after it: a small HTTP server on this machine answering the REST v3.1 calls Vitrine makes, with
// the header and error shape Composio's documentation shows (docs.composio.dev, "Authenticating
// to Composio"). The client is pointed at it with VITRINE_COMPOSIO_API; tests never reach the
// real service.
//
//   GET /api/v3.1/auth/session/info    who the project key is: its project and organisation
//                                      (401 for any other key, or none)
//
// Every request is recorded: method, path, query, whether it carried the key in x-api-key, and
// the names of the headers it carried (never a value). Switches:
//   down   every answer is 503 with Composio's error shape
//   limit  the next `count` answers are 429 with `Retry-After: <retryAfter>`
//
// Later stages add their endpoints to ROUTES (sessions with filters, links, connected accounts
// with a `connect(toolkit)` that finishes a sign-in, revoke and delete, tools, each session's MCP
// endpoint with tools/list and tools/call) and their state to `Fake`, in this file.

export interface FakeComposioRequest {
  method: string;
  path: string;
  query: string;
  /** The key given to the fake arrived in x-api-key. */
  keyed: boolean;
  /** The names of the headers it carried, lower case; never their values. */
  headers: string[];
}

export interface FakeComposio {
  /** http://127.0.0.1:<port>: the value for VITRINE_COMPOSIO_API. */
  url: string;
  /** 127.0.0.1:<port> */
  host: string;
  requests: FakeComposioRequest[];
  down: boolean;
  limit: { count: number; retryAfter: string } | null;
  stop(): void;
}

/** What a route sees: the request, the fake's state, and whether the key was right. */
interface Call {
  req: Request;
  url: URL;
  keyed: boolean;
  fake: Fake;
}

interface Fake {
  project: { id: string; name: string };
  org: { id: string; name: string };
}

interface Route {
  method: string;
  path: RegExp;
  /** Answered without the key too: none so far; every v3.1 call needs x-api-key. */
  open?: boolean;
  answer(call: Call, match: RegExpMatchArray): Response | Promise<Response>;
}

/** Composio's error shape: `{ error: { message, code, status } }`. */
export const composioError = (status: number, message: string, code = status * 100) =>
  Response.json({ error: { message, code, status } }, { status });

const ROUTES: Route[] = [
  {
    method: 'GET',
    path: /^\/api\/v3\.1\/auth\/session\/info$/,
    answer: ({ fake }) =>
      Response.json({
        project: { id: fake.project.id, name: fake.project.name, org: { ...fake.org } },
        org: { ...fake.org },
        api_key: { name: 'vitrine' },
      }),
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
  const fake: Fake = {
    project: { id: 'pr_example01', name: project },
    org: { id: 'ok_example01', name: org },
  };
  const state: FakeComposio = {
    url: '',
    host: '',
    requests: [],
    down: false,
    limit: null,
    stop: () => server.stop(true),
  };
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url);
      const keyed = req.headers.get('x-api-key') === key;
      state.requests.push({
        method: req.method,
        path: url.pathname,
        query: url.search,
        keyed,
        headers: [...req.headers.keys()].map((h) => h.toLowerCase()).sort(),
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
        return await route.answer({ req, url, keyed, fake }, match);
      }
      return composioError(404, `No route for ${req.method} ${url.pathname}`);
    },
  });
  state.host = `127.0.0.1:${server.port}`;
  state.url = `http://${state.host}`;
  return state;
}
