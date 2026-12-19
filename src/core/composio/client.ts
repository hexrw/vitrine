// Composio's REST API (docs.composio.dev, API v3.1) as Vitrine calls it: plain fetch, no SDK.
// One project API key in the x-api-key header ("Authenticating to Composio"), sent only to the
// key's own region's host over https, or to this machine (the tests' fake, tests/composio-stub.ts,
// chosen with VITRINE_COMPOSIO_API). A redirect is never followed, so the key goes nowhere else.
//
// The key is held in a private field and never put in a returned object, a thrown message or a
// log line: every answer in words is scrubbed of it. A read that Composio limits (429) waits its
// Retry-After once, when that is short, and asks again; anything else is said in a plain sentence
// with Composio's own message. Tool calls (later stages) are never retried: "a retry after a
// timeout could repeat a side effect" (docs, "Avoid rate limits").
import { type CheckResult, type ConnectField, scrub } from '../connections.ts';
import type { FetchLike } from '../providers/http.ts';

export type ComposioRegion = 'us' | 'eu';

/** Each region's API host: "An API key works only with the API host of its own region". */
const REGION_HOST: Record<ComposioRegion, string> = {
  us: 'backend.composio.dev',
  eu: 'backend-eu.composio.dev',
};

export const REGION_NAME: Record<ComposioRegion, string> = { us: 'US', eu: 'EU' };

export const isRegion = (v: unknown): v is ComposioRegion => v === 'us' || v === 'eu';

export const regionHost = (region: ComposioRegion) => REGION_HOST[region];

/** The variable that points the client at another base address: the tests' fake Composio. */
export const COMPOSIO_API_VARIABLE = 'VITRINE_COMPOSIO_API';

/**
 * Who a project key is: its project and organisation. Documented only by name (the page
 * "Authenticating to Composio" mentions it, without its fields); `answeredAs` reads it leniently.
 * Not confirmed for a project key: if it refuses one, this path is the one line to change.
 */
export const WHO_PATH = '/api/v3.1/auth/session/info';

/** The address the client talks to: VITRINE_COMPOSIO_API when set, else the region's host. */
export function composioBase(
  region: ComposioRegion,
  env: Record<string, string | undefined> = process.env,
): string {
  const set = env[COMPOSIO_API_VARIABLE]?.trim();
  return set ? set.replace(/\/+$/, '') : `https://${REGION_HOST[region]}`;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Where the key may go: https on the region's own host (no other port), or this machine over
 * http or https (the tests' fake). Anything else is refused before a request is made.
 */
export function keyDestination(
  base: string,
  region: ComposioRegion,
): { origin: string; host: string } | { problem: string } {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return { problem: `${COMPOSIO_API_VARIABLE} is not a web address, so the key was not sent.` };
  }
  const hostname = url.hostname.toLowerCase();
  const web = url.protocol === 'http:' || url.protocol === 'https:';
  const own = url.protocol === 'https:' && hostname === REGION_HOST[region] && url.port === '';
  if (own || (web && LOOPBACK.has(hostname))) {
    return { origin: `${url.protocol}//${url.host.toLowerCase()}`, host: url.host.toLowerCase() };
  }
  return {
    problem: `The Composio key goes only to ${REGION_HOST[region]} (the ${REGION_NAME[region]} region) or to this machine; ${url.host || base} is neither, so it was not sent.`,
  };
}

/** How long a Retry-After asks to wait, in ms: seconds or an HTTP date; null when unreadable. */
export function retryAfterMs(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const at = Date.parse(v);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

/** Composio's own words in an error answer: `error.message`, else `message`, `error`, `detail`. */
export function serviceSays(body: unknown): string | null {
  const o = obj(body);
  if (!o) return typeof body === 'string' ? text(body.slice(0, 200)) : null;
  const said = text(obj(o.error)?.message) ?? text(o.message) ?? text(o.error) ?? text(o.detail);
  return said ? said.slice(0, 200).replace(/[.\s]+$/, '') : null;
}

/** Who the key answered as, from WHO_PATH's answer: "project Agents in Example Org". */
export function answeredAs(body: unknown): string | null {
  const o = obj(body);
  if (!o) return null;
  const project = obj(o.project);
  const org = obj(o.org) ?? obj(project?.org) ?? obj(o.organization);
  const name = text(project?.name) ?? text(project?.nano_id) ?? text(project?.id);
  const orgName = text(org?.name);
  if (name) return `project ${name}${orgName ? ` in ${orgName}` : ''}`;
  return orgName ? `a project in ${orgName}` : null;
}

export interface ComposioClientOptions {
  region: ComposioRegion;
  key: string;
  fetch?: FetchLike;
  /** How long Composio has to answer one request. */
  timeoutMs?: number;
  /** The longest Retry-After waited before asking again once; longer is said instead. */
  maxRetryWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  env?: Record<string, string | undefined>;
}

export type ComposioAnswer =
  | {
      ok: true;
      status: number;
      body: unknown;
      /** The `mcp-session-id` header an MCP endpoint answered with, when one did. */
      mcpSession?: string | null;
    }
  | { ok: false; status: number | null; problem: string; field: ConnectField | null };

const sleeper = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * An MCP endpoint may answer a POST as a stream of server-sent events (MCP, Streamable HTTP): the
 * last `data:` event is the answer. Anything else is the text as it came.
 */
export function eventData(raw: string, contentType: string | null): string {
  if (!(contentType ?? '').includes('text/event-stream')) return raw;
  const events = raw.split(/\r?\n\r?\n/).map((block) =>
    block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n'),
  );
  return events.filter((e) => e.trim() !== '').at(-1) ?? '';
}

export class ComposioClient {
  readonly region: ComposioRegion;
  readonly #key: string;
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;
  readonly #maxRetryWaitMs: number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #base: string;

  constructor(options: ComposioClientOptions) {
    this.region = options.region;
    this.#key = options.key;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#maxRetryWaitMs = options.maxRetryWaitMs ?? 10_000;
    this.#sleep = options.sleep ?? sleeper;
    this.#base = composioBase(options.region, options.env);
  }

  /** Text without the key, then without anything else that looks like a secret. */
  #clean(words: string): string {
    return scrub(words, this.#key);
  }

  #fail(problem: string, status: number | null, field: ConnectField | null): ComposioAnswer {
    return { ok: false, status, problem: this.#clean(problem), field };
  }

  /** A read: GET, its Retry-After waited once. */
  get(path: string, query: Record<string, string> = {}): Promise<ComposioAnswer> {
    return this.request('GET', path, { query, retry: true });
  }

  /**
   * One request. `retry` (reads only) waits a 429's Retry-After once when it is at most
   * maxRetryWaitMs and asks again. Never throws: what went wrong comes back in words.
   */
  async request(
    method: string,
    path: string,
    options: {
      query?: Record<string, string>;
      body?: unknown;
      retry?: boolean;
      /** More headers (an MCP endpoint's Accept and session); never x-api-key, which is set here. */
      headers?: Record<string, string>;
    } = {},
  ): Promise<ComposioAnswer> {
    const where = keyDestination(this.#base, this.region);
    if ('problem' in where) return this.#fail(where.problem, null, null);
    const url = new URL(path, where.origin);
    for (const [k, v] of Object.entries(options.query ?? {})) url.searchParams.set(k, v);
    let waited = false;
    for (;;) {
      const sent = await this.#send(
        method,
        url.toString(),
        where.host,
        options.body,
        options.headers,
      );
      if ('problem' in sent) return this.#fail(sent.problem, null, null);
      const { response } = sent;
      if (response.status === 429 && options.retry && !waited) {
        const wait = retryAfterMs(response.headers.get('retry-after'));
        if (wait !== null && wait <= this.#maxRetryWaitMs) {
          await response.body?.cancel();
          waited = true;
          await this.#sleep(wait);
          continue;
        }
      }
      return await this.#answer(response, where.host);
    }
  }

  async #send(
    method: string,
    url: string,
    host: string,
    body: unknown,
    more: Record<string, string> = {},
  ): Promise<{ response: Response } | { problem: string }> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...Object.fromEntries(Object.entries(more).filter(([k]) => k.toLowerCase() !== 'x-api-key')),
      'x-api-key': this.#key,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      const response = await this.#fetch(url, {
        method,
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(this.#timeoutMs),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { response };
    } catch (error) {
      const name = obj(error)?.name;
      const late = name === 'TimeoutError' || name === 'AbortError';
      return {
        problem: `Composio (${host}) could not be reached (${late ? 'it did not answer in time' : 'the connection failed'}). Check this machine's network, then try again.`,
      };
    }
  }

  async #answer(response: Response, host: string): Promise<ComposioAnswer> {
    const { status } = response;
    const raw = await response.text().catch(() => '');
    let body: unknown = raw;
    try {
      body = raw ? JSON.parse(eventData(raw, response.headers.get('content-type'))) : null;
    } catch {
      // Not JSON: kept as text, for the error's words.
    }
    if (status >= 200 && status < 300) {
      if (raw && typeof body === 'string') {
        return this.#fail(
          `${host} answered, but not as Composio does. Check the region.`,
          status,
          'site',
        );
      }
      return { ok: true, status, body, mcpSession: response.headers.get('mcp-session-id') };
    }
    const said = serviceSays(body);
    const quoted = said ? ` ("${said}")` : '';
    const region = REGION_NAME[this.region];
    if (status >= 300 && status < 400) {
      const to = response.headers.get('location');
      return this.#fail(
        `Composio answered with a redirect${to ? ` to ${new URL(to, `https://${host}`).host}` : ''}; the key is not sent on. Check the region.`,
        status,
        'site',
      );
    }
    if (status === 401) {
      return this.#fail(
        `Composio did not accept this key${quoted}. Copy the project API key again (Settings → Project Settings → API Keys), and check that it was made in the ${region} region: a key works only in its own region.`,
        status,
        'token',
      );
    }
    if (status === 403) {
      return this.#fail(
        `Composio knows this key but refused the request${quoted}. Check the key's permissions, and whether the project lets in only some IP addresses.`,
        status,
        'token',
      );
    }
    if (status === 404) {
      return this.#fail(
        `Composio's ${region} region has no such address (HTTP 404)${quoted}. Check the region.`,
        status,
        'site',
      );
    }
    if (status === 429) {
      const wait = retryAfterMs(response.headers.get('retry-after'));
      const seconds = wait === null ? null : Math.max(1, Math.ceil(wait / 1000));
      return this.#fail(
        `Composio is limiting requests (HTTP 429): try again in ${seconds === null ? 'a minute' : `${seconds} second${seconds === 1 ? '' : 's'}`}.`,
        status,
        null,
      );
    }
    if (status >= 500) {
      return this.#fail(
        `Composio had a problem (HTTP ${status})${quoted}. Try again shortly.`,
        status,
        null,
      );
    }
    return this.#fail(`Composio refused the request (HTTP ${status})${quoted}.`, status, null);
  }
}

/**
 * Test: asks Composio who the key is (WHO_PATH, read-only) and says in plain words why it was
 * not accepted. A 200 whose answer names no project still passes: Composio accepted the key.
 */
export async function checkComposioKey(
  login: { region: ComposioRegion; key: string },
  options: Omit<ComposioClientOptions, 'region' | 'key'> = {},
): Promise<CheckResult> {
  const client = new ComposioClient({ ...options, region: login.region, key: login.key });
  const answer = await client.get(WHO_PATH);
  if (!answer.ok) return { ok: false, problem: answer.problem, field: answer.field };
  return { ok: true, account: answeredAs(answer.body) ?? 'this key’s project' };
}
