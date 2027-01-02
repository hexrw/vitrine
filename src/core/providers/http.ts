// The one door to GitHub, GitLab and Jira: read-only requests, conditional
// requests where the API has ETags, and rate limits respected per host. A
// request the providers make goes through `HttpClient.get` or, for GitHub's
// GraphQL reads, `HttpClient.graphql`; nothing here can write.

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Stops calls to a host until its limit resets. Shared by every client of a sync. */
export class RateLimits {
  readonly #until = new Map<string, number>();

  constructor(readonly now: () => number = Date.now) {}

  /** When calls to the host may resume; null when they may now. */
  blockedUntil(host: string): number | null {
    const until = this.#until.get(host);
    if (until === undefined || until <= this.now()) return null;
    return until;
  }

  block(host: string, until: number): void {
    this.#until.set(host, Math.max(this.#until.get(host) ?? 0, until));
  }
}

/** Removes credentials from a URL: the user part and token-like query values. */
export function redactUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw.replace(/\/\/[^/@\s]+@/, '//');
  }
  url.username = '';
  url.password = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/token|secret|key|password|auth|signature/i.test(key)) url.searchParams.set(key, 'x');
  }
  return url.toString();
}

export interface HttpResult {
  status: number;
  /** 304: the resource did not change since the ETag sent. */
  notModified: boolean;
  etag: string | null;
  headers: Headers;
  /** The parsed JSON body; null when there was none or it was not JSON. */
  body: unknown;
}

/** A request that was not made, or failed before an answer: rate-limited, refused or unreachable. */
export class HttpError extends Error {
  constructor(
    message: string,
    readonly kind: 'rate-limited' | 'network' | 'refused',
    /** rate-limited: when calls may resume. */
    readonly until: number | null = null,
    /** network: the request ran out of time (rather than failing to connect or being cancelled). */
    readonly timedOut = false,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 20_000;
/** Below this many calls left in a window, a host is left alone until it resets. */
const RESERVE = 25;

function seconds(value: string | null): number | null {
  if (value === null || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * When a host's limit resets, from the headers GitHub (x-ratelimit-*), GitLab
 * (ratelimit-*) and Jira (retry-after, x-ratelimit-reset as a date) send; null
 * when they say nothing about it.
 */
export function limitReset(headers: Headers, now: number): number | null {
  const retry = headers.get('retry-after');
  if (retry !== null) {
    const s = seconds(retry);
    if (s !== null) return now + s * 1000;
    const date = Date.parse(retry);
    if (Number.isFinite(date)) return date;
  }
  const reset = headers.get('x-ratelimit-reset') ?? headers.get('ratelimit-reset');
  if (reset !== null) {
    const s = seconds(reset);
    // Epoch seconds (GitHub, GitLab), or seconds from now (the IETF draft).
    if (s !== null) return s > 1_000_000_000 ? s * 1000 : now + s * 1000;
    const date = Date.parse(reset);
    if (Number.isFinite(date)) return date;
  }
  return null;
}

function remaining(headers: Headers): number | null {
  return seconds(headers.get('x-ratelimit-remaining') ?? headers.get('ratelimit-remaining'));
}

export interface ClientOptions {
  fetch?: FetchLike;
  limits?: RateLimits;
  timeoutMs?: number;
  /**
   * follow: a redirect within the same site is followed (a renamed repository), one to another is
   * answered as it is (3xx with Location), so a login never leaves its host. manual: each is.
   */
  redirect?: 'follow' | 'manual';
}

/** Redirects followed one after another. */
const MAX_HOPS = 5;
/** Far more than a page of any provider's answers. */
const MAX_ANSWER = 20 * 1024 * 1024;

/** Where an answer sends the request on, when that is the same site and the request stays the same. */
function nextWithin(url: string, method: 'GET' | 'POST', res: Response): string | null {
  const repeats = res.status === 307 || res.status === 308;
  if (!repeats && !(method === 'GET' && (res.status === 301 || res.status === 302))) return null;
  const from = new URL(url);
  const to = URL.parse(res.headers.get('location') ?? '', url);
  if (!to || to.host !== from.host) return null;
  return to.protocol === from.protocol || to.protocol === 'https:' ? to.href : null;
}

/** An answer's text, given up when it is longer than any real one. */
async function textOf(res: Response, host: string): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_ANSWER)
      throw new HttpError(`${host} sent an answer too long to read`, 'network');
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/** Counts the calls it makes; every call is a GET, or a GraphQL query (never a mutation). */
export class HttpClient {
  calls = 0;
  readonly limits: RateLimits;
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;
  readonly #redirect: 'follow' | 'manual';

  constructor({
    fetch: f = fetch,
    limits = new RateLimits(),
    timeoutMs = TIMEOUT_MS,
    redirect = 'follow',
  }: ClientOptions) {
    this.#fetch = f;
    this.limits = limits;
    this.#timeoutMs = timeoutMs;
    this.#redirect = redirect;
  }

  /** `signal`: the caller's own cancel (a search typed further), besides the client's deadline. */
  get(
    url: string,
    headers: Record<string, string>,
    etag: string | null = null,
    signal?: AbortSignal,
  ) {
    return this.#send(url, 'GET', headers, null, etag, signal);
  }

  /** A GraphQL read. Refuses anything but a query document. */
  graphql(
    url: string,
    headers: Record<string, string>,
    query: string,
    variables: object,
    signal?: AbortSignal,
  ) {
    const document = query.replace(/#[^\n]*/g, '').trim();
    if (!/^(query\b|\{)/.test(document) || /\b(mutation|subscription)\b/.test(document)) {
      throw new HttpError('only GraphQL queries are sent', 'refused');
    }
    return this.#send(url, 'POST', headers, JSON.stringify({ query, variables }), null, signal);
  }

  async #send(
    url: string,
    method: 'GET' | 'POST',
    headers: Record<string, string>,
    body: string | null,
    etag: string | null,
    signal?: AbortSignal,
  ): Promise<HttpResult> {
    const host = new URL(url).host;
    const until = this.limits.blockedUntil(host);
    if (until !== null) {
      throw new HttpError(
        `${host} rate limit: waiting until ${new Date(until).toISOString()}`,
        'rate-limited',
        until,
      );
    }
    const all: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'vitrine',
      ...headers,
    };
    if (etag) all['If-None-Match'] = etag;
    if (body !== null) all['Content-Type'] = 'application/json';
    let res: Response;
    this.calls++;
    const deadline = AbortSignal.timeout(this.#timeoutMs);
    const init: RequestInit = {
      method,
      headers: all,
      body,
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    };
    try {
      res = await this.#fetch(url, init);
      let at = url;
      for (let hop = 0; hop < MAX_HOPS && this.#redirect === 'follow'; hop++) {
        const next = nextWithin(at, method, res);
        if (!next) break;
        await res.body?.cancel();
        at = next;
        res = await this.#fetch(at, init);
      }
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new HttpError(`${method} ${redactUrl(url)}: ${why}`, 'network', null, timedOut);
    }
    const now = this.limits.now();
    const left = remaining(res.headers);
    const limited =
      res.status === 429 ||
      ((res.status === 403 || res.status === 503) &&
        (left === 0 || res.headers.has('retry-after')));
    if (limited) {
      const resume = limitReset(res.headers, now) ?? now + 60_000;
      this.limits.block(host, resume);
      await res.body?.cancel();
      throw new HttpError(
        `${host} rate limit (HTTP ${res.status}): waiting until ${new Date(resume).toISOString()}`,
        'rate-limited',
        resume,
      );
    }
    if (left !== null && left < RESERVE) {
      // Polite: keep the rest of the window for the owner's own tools.
      const resume = limitReset(res.headers, now);
      if (resume !== null) this.limits.block(host, resume);
    }
    if (res.status === 304) {
      return { status: 304, notModified: true, etag, headers: res.headers, body: null };
    }
    const text = await textOf(res, host);
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    return {
      status: res.status,
      notModified: false,
      etag: res.headers.get('etag'),
      headers: res.headers,
      body: parsed,
    };
  }
}

/** A short reason for a failed answer, from the body providers send, without echoing secrets. */
export function failure(result: HttpResult): string {
  const body = result.body;
  let message = '';
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    const parts = [
      b.message,
      b.error,
      b.error_description,
      ...(Array.isArray(b.errorMessages) ? b.errorMessages : []),
    ];
    message = parts.filter((p): p is string => typeof p === 'string').join('; ');
  }
  return `HTTP ${result.status}${message ? `: ${message.slice(0, 200)}` : ''}`;
}
