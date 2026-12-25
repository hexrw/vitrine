// A request's route by its registered pattern (`GET /api/sessions/:id`), for the server's own
// measuring (src/server/load-log.ts). A name is only ever a pattern of the list it was made from:
// what a path holds (an id, a title, a folder) is never in one, nor is a query. What the app's three
// catch-alls answer goes by what it is, in the fixed words below: one name for all of them said
// nothing about who asks.
import type { Hono } from 'hono';

/** A route as an app registers it. */
export interface RegisteredRoute {
  /** `ALL`: whatever the method (`app.all`), or ahead of the routes (`app.use`). */
  method: string;
  path: string;
  /** Runs ahead of the routes and answers for none itself (`app.use`): its handler takes `next`. */
  before: boolean;
}

/** What an app registers, for the measuring here and for the gate's walk over every route. */
export const routesOf = (app: Hono): RegisteredRoute[] =>
  app.routes.map(({ method, path, handler }) => ({
    method,
    path,
    before: method === 'ALL' && handler.length > 1,
  }));

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

/** A path no registered pattern matches, or a request before the routes were given. */
export const UNNAMED = 'other';

/** A file of the built UI: its scripts, styles and icons, a hundred or so for a page's first load. */
const ASSET = 'static asset';
/** Any other address outside the API: the UI's one page (`sendUi`, src/server/app.ts). */
const PAGE = 'page';
/** What the catch-alls answer, but the UI's own. */
const CATCH_ALLS: Readonly<Record<string, string>> = {
  '/api/*': 'unmatched /api',
  '/files/*': 'attachment',
};
/** The build's folder, and the few files beside it: the icons and the manifest. */
const ASSET_PATH = /^\/(assets\/|[^/]+\.(css|ico|js|json|png|svg|txt|webmanifest)$)/;

export class RouteNames {
  /** The patterns without a parameter. */
  readonly #fixed = new Set<string>();
  /** Those with parameters, by how many parts they have, in the order they were registered. */
  readonly #shaped = new Map<number, { pattern: string; parts: string[] }[]>();
  /** Those that end in a star, the longest first. */
  readonly #below: { pattern: string; start: string }[] = [];

  constructor(routes: Iterable<{ path: string }>) {
    for (const pattern of new Set([...routes].map((route) => route.path))) {
      if (pattern.endsWith('*')) this.#below.push({ pattern, start: pattern.slice(0, -1) });
      else if (pattern.includes('/:')) {
        const parts = pattern.split('/');
        const same = this.#shaped.get(parts.length);
        if (same) same.push({ pattern, parts });
        else this.#shaped.set(parts.length, [{ pattern, parts }]);
      } else this.#fixed.add(pattern);
    }
    this.#below.sort((a, b) => b.start.length - a.start.length);
  }

  /** The route's name; `path` as the request has it, without its query. */
  nameOf(method: string, path: string): string {
    return `${METHODS.has(method) ? method : UNNAMED} ${this.#patternOf(path)}`;
  }

  #patternOf(path: string): string {
    if (this.#fixed.has(path)) return path;
    const asked = path.split('/');
    for (const { pattern, parts } of this.#shaped.get(asked.length) ?? []) {
      const fits = parts.every((part, i) =>
        part.startsWith(':') ? asked[i] !== '' : part === asked[i],
      );
      if (fits) return pattern;
    }
    const pattern = this.#below.find(({ start }) => path.startsWith(start))?.pattern;
    if (pattern === undefined) return UNNAMED;
    if (pattern === '/*') return ASSET_PATH.test(path) ? ASSET : PAGE;
    return CATCH_ALLS[pattern] ?? pattern;
  }
}
