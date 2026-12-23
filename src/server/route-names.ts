// A request's route by its registered pattern (`GET /api/sessions/:id`), for the server's own
// measuring (src/server/load-log.ts). A name is only ever a pattern of the list it was made from:
// what a path holds (an id, a title, a folder) is never in one, nor is a query.

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

/** A path no registered pattern matches, or a request before the routes were given. */
export const UNNAMED = 'other';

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
    return this.#below.find(({ start }) => path.startsWith(start))?.pattern ?? UNNAMED;
  }
}
