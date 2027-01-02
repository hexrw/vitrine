// Anything thrown (an Error, a failed request, a string, an unknown) as what an error surface
// shows: a title in the owner's terms, one sentence on what to do, and the details, readable and
// copied as plain text. Plain data in and out; the surfaces are in features/errors/.
import { ERRORS, type Thing } from './glossary-errors';

export type ErrorKind = 'offline' | 'stale' | 'gone' | 'server' | 'refused' | 'broken';

/** Where the error shows: the whole page, a part of it in its own space, or an action's toast. */
export type Surface = 'page' | 'part' | 'action';

/** A failed request as the API client throws it (`ApiError`), read by its shape. */
export interface FailedRequest {
  method: string;
  path: string;
  /** 0 when the server did not answer at all. */
  status: number;
  /** The server's own error text (`ErrorResponse.error`). */
  said: string | null;
  /** The server's error id, which its log carries with the stack (`ErrorResponse.id`). */
  errorId: string | null;
}

export interface ErrorContext {
  surface: Surface;
  /** A part's name ("The Activity panel"), or an action's title ("Could not save the setting"). */
  name?: string;
  /** What the page is about, for a 404: "This session no longer exists". */
  thing?: Thing;
  /** The address (path and query), and the route's pattern and parameters when known. */
  href?: string | null;
  route?: string | null;
  params?: Readonly<Record<string, string>> | null;
  /** React's component stack, when an error boundary caught it. */
  componentStack?: string | null;
  /** When it happened, ms since the epoch. */
  at: number;
  /** This page's build: the version `vitrine --version` names and the commit, when the build knew it. */
  build: { version: string; commit: string | null };
  userAgent: string;
  /** False while the server does not answer: a part that failed to load is then its absence. */
  online?: boolean;
  /** This page is a paired device's: its reader has no terminal on the Mac at hand. */
  away?: boolean;
}

export interface ErrorDetails {
  /** "TypeError: Cannot read properties of undefined". */
  error: string;
  where: string | null;
  /** "GET /api/sessions/abc → 500, the server said: internal error". */
  request: string | null;
  errorId: string | null;
  /** "2026-12-11 13:03:22 UTC". */
  when: string;
  app: string;
  browser: string;
  stack: string | null;
  componentStack: string | null;
}

export interface ErrorView {
  kind: ErrorKind;
  title: string;
  hint: string;
  details: ErrorDetails;
}

const CHUNK =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|Loading (?:CSS )?chunk \S+ failed|ChunkLoadError/i;
const NETWORK =
  /^(?:Failed to fetch|NetworkError when attempting to fetch resource\.?|Load failed|Network request failed)$/i;

/** The request a thrown value carries, when it is the API client's error. */
export function requestOf(thrown: unknown): FailedRequest | null {
  if (!(thrown instanceof Error) || thrown.name !== 'ApiError') return null;
  const e = thrown as Error & Partial<Record<keyof FailedRequest, unknown>>;
  if (typeof e.status !== 'number') return null;
  return {
    method: typeof e.method === 'string' ? e.method : 'GET',
    path: typeof e.path === 'string' ? e.path : '',
    status: e.status,
    said: typeof e.said === 'string' ? e.said : null,
    errorId: typeof e.errorId === 'string' ? e.errorId : null,
  };
}

const ROUTE_THING: Readonly<Record<string, Thing>> = {
  '/s/$id': 'session',
  '/t/$ticket': 'ticket',
  '/w/$id': 'work',
  '/p/$id': 'project',
  '/p/$id/tickets': 'project',
  '/team/$id': 'team',
};

/** What a route's page is about, for a 404 on it: the session of `/s/$id`; else the page. */
export const thingOfRoute = (routeId: string | null | undefined): Thing =>
  (routeId && ROUTE_THING[routeId]) || 'page';

/** What kind of failure a thrown value is. */
export function kindOf(thrown: unknown, online = true): ErrorKind {
  const request = requestOf(thrown);
  if (request) {
    if (request.status === 0) return 'offline';
    if (request.status === 404) return 'gone';
    return request.status >= 500 ? 'server' : 'refused';
  }
  const message = thrown instanceof Error ? thrown.message : '';
  if (thrown instanceof Error && (thrown.name === 'ChunkLoadError' || CHUNK.test(message))) {
    return online ? 'stale' : 'offline';
  }
  if (thrown instanceof TypeError && NETWORK.test(message.trim())) return 'offline';
  return 'broken';
}

// Secrets never go into the details: a token in an address, an Authorization value, the shapes of
// the usual API keys. Paths in the owner's home read from `~`, as everywhere else on the page.
const SECRET_PARAM =
  /([?&][\w.-]*(?:token|secret|passw(?:or)?d|api[_-]?key|auth|signature|sig)[\w.-]*=)[^&#\s]*/gi;
const SECRET_VALUE =
  /\b(?:bearer\s+[\w.~+/=-]{8,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|sk-[\w-]{16,}|xox[abposr]-[\w-]{10,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})/gi;

/** Text with secrets cut out and home folders shortened. */
export function scrub(text: string): string {
  return text
    .replace(/(^|[\s('"=:])\/(?:Users|home)\/[^/\s'"]+(?=[/\s'"]|$)/g, '$1~')
    .replace(SECRET_PARAM, '$1…')
    .replace(SECRET_VALUE, (m) => (/^bearer/i.test(m) ? 'Bearer …' : '…'));
}

const BROWSERS: [RegExp, string][] = [
  [/\bEdg\/(\d+)/, 'Edge'],
  [/\bOPR\/(\d+)/, 'Opera'],
  [/\b(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
  [/(?:\b|Headless)(?:Chrome|CriOS)\/(\d+)/, 'Chrome'],
  [/Version\/(\d+(?:\.\d+)?).*Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad/, 'iOS'],
  [/Android/, 'Android'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Windows/, 'Windows'],
  [/Linux|X11/, 'Linux'],
];

/** "Chrome 143 on macOS": the browser and system a user agent names, or the agent itself. */
export function browserName(ua: string): string {
  const found = BROWSERS.find(([pattern]) => pattern.test(ua));
  if (!found) return ua.trim() || 'unknown';
  const name = `${found[1]} ${found[0].exec(ua)?.[1] ?? ''}`.trim();
  const system = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1];
  return system ? `${name} on ${system}` : name;
}

/** "2026-12-11 13:03:22 UTC". */
export function whenText(at: number): string {
  return `${new Date(at).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

function errorLine(thrown: unknown): string {
  if (thrown instanceof Error) return `${thrown.name}: ${thrown.message}`;
  if (thrown === null || thrown === undefined) return ERRORS.nothingThrown;
  if (typeof thrown === 'string') return thrown;
  try {
    return `${typeof thrown}: ${JSON.stringify(thrown)}`;
  } catch {
    return String(thrown);
  }
}

function whereLine(ctx: ErrorContext): string | null {
  const parts: string[] = [];
  if (ctx.href) parts.push(ctx.href);
  const params = Object.entries(ctx.params ?? {})
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k} ${v}`);
  if (ctx.route && ctx.route !== ctx.href) {
    parts.push(
      params.length > 0 ? `(route ${ctx.route}; ${params.join(', ')})` : `(route ${ctx.route})`,
    );
  }
  if (ctx.surface === 'part' && ctx.name) parts.push(`in ${ctx.name.replace(/^The /, 'the ')}`);
  return parts.length > 0 ? scrub(parts.join(' ')) : null;
}

function requestLine(r: FailedRequest): string {
  const call = `${r.method} ${r.path || '(unknown path)'}`;
  if (r.status === 0) return `${call}: no answer`;
  return r.said ? `${call} → ${r.status}, ${ERRORS.said(r.said)}` : `${call} → ${r.status}`;
}

/** The plain sentence a server's refusal gets: its own words, or the status. */
const saidOf = (r: FailedRequest): string => r.said?.trim() || `HTTP ${r.status}`;

/** The details of a thrown value: every field the surfaces list and Copy details copies. */
export function detailsOf(thrown: unknown, ctx: ErrorContext): ErrorDetails {
  const request = requestOf(thrown);
  const stack = thrown instanceof Error && thrown.stack ? thrown.stack : null;
  return {
    error: scrub(errorLine(thrown)),
    where: whereLine(ctx),
    request: request ? scrub(requestLine(request)) : null,
    errorId: request?.errorId ?? null,
    when: whenText(ctx.at),
    app: ERRORS.build(ctx.build.version, ctx.build.commit),
    browser: browserName(ctx.userAgent),
    stack: stack ? scrub(stack.trim()) : null,
    componentStack: ctx.componentStack
      ? scrub(ctx.componentStack.replace(/^\s*\n/, '').trimEnd())
      : null,
  };
}

function titleAndHint(kind: ErrorKind, thrown: unknown, ctx: ErrorContext): [string, string] {
  const request = requestOf(thrown);
  const said = request ? saidOf(request) : '';
  const message = thrown instanceof Error ? thrown.message : errorLine(thrown);
  if (ctx.surface === 'page') {
    if (kind === 'gone') {
      const gone = ERRORS.gone[ctx.thing ?? 'page'];
      return [gone.title, gone.hint];
    }
    if (kind === 'refused') return [ERRORS.page.refused.title, ERRORS.page.refused.hint(said)];
    if (kind === 'server') {
      return [ERRORS.page.server.title, ERRORS.page.server.hint(request?.errorId ?? null)];
    }
    if (kind === 'offline' && ctx.away) {
      return [ERRORS.page.offline.title, ERRORS.page.offline.hintOnDevice];
    }
    const page = ERRORS.page[kind];
    return [page.title, page.hint];
  }
  const name = ctx.name ?? ERRORS.parts.section;
  const hint =
    kind === 'offline'
      ? ERRORS.hint.offline
      : kind === 'stale'
        ? ERRORS.hint.stale
        : kind === 'server'
          ? ERRORS.hint.server(request?.errorId ?? null)
          : kind === 'refused'
            ? ERRORS.hint.refused(said)
            : kind === 'gone'
              ? request?.said
                ? ERRORS.hint.refused(said)
                : ERRORS.hint.gone
              : ctx.surface === 'part'
                ? ERRORS.part.brokenHint
                : scrub(message);
  if (ctx.surface === 'action') return [name, hint];
  const title =
    kind === 'broken'
      ? ERRORS.part.broken(name)
      : kind === 'stale'
        ? ERRORS.part.stale(name)
        : ERRORS.part.failed(name);
  return [title, hint];
}

/** Anything thrown as what a surface shows: its kind, title, hint and details. */
export function describeError(thrown: unknown, ctx: ErrorContext): ErrorView {
  const kind = kindOf(thrown, ctx.online ?? true);
  const [title, hint] = titleAndHint(kind, thrown, ctx);
  return { kind, title, hint, details: detailsOf(thrown, ctx) };
}

/** The details as label and value, in the order they show; empty ones left out. */
export function detailRows(details: ErrorDetails): [label: string, value: string][] {
  const rows: [string, string | null][] = [
    [ERRORS.rows.error, details.error],
    [ERRORS.rows.where, details.where],
    [ERRORS.rows.request, details.request],
    [ERRORS.rows.errorId, details.errorId],
    [ERRORS.rows.when, details.when],
    [ERRORS.rows.app, details.app],
    [ERRORS.rows.browser, details.browser],
  ];
  return rows.filter((r): r is [string, string] => r[1] !== null && r[1] !== '');
}

/**
 * What Copy details puts on the clipboard: plain text to paste into a chat with the developer.
 * The title, every row, then the stacks, each under its name.
 */
export function detailsText(view: Pick<ErrorView, 'title' | 'details'>): string {
  const { details } = view;
  const lines = [ERRORS.report, view.title, ''];
  for (const [label, value] of detailRows(details)) lines.push(`${label}: ${value}`);
  if (details.stack) lines.push('', `${ERRORS.rows.stack}:`, details.stack);
  if (details.componentStack)
    lines.push('', `${ERRORS.rows.componentStack}:`, details.componentStack);
  return `${lines.join('\n')}\n`;
}
