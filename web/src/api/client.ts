// Talking to the Vitrine server.

import { FROM_HEADER } from '@shared/sent-hint';
import type { ErrorResponse } from '@shared/types';
import { isWrite, listsChange, OwnWrites } from '@/lib/change-rounds';
import { pageHints } from '@/lib/sent-from';

/** This page's own writes: the changes they bring are shown at once (api/live.ts). */
export const ownWrites = new OwnWrites(() => Date.now());

/** The request that failed, for an error's details (lib/errors.ts reads these fields). */
export interface RequestFacts {
  method?: string;
  /** The path, without its query (which may carry a token). */
  path?: string;
  /** The server's own error text, when it sent one. */
  said?: string | null;
  /** The server's error id for an unexpected failure, which its log carries with the stack. */
  errorId?: string | null;
}

export class ApiError extends Error {
  /** HTTP status; 0 when the server did not answer at all. */
  readonly status: number;
  readonly method: string;
  readonly path: string;
  readonly said: string | null;
  readonly errorId: string | null;

  constructor(status: number, message: string, request: RequestFacts = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.method = request.method ?? 'GET';
    this.path = request.path ?? '';
    this.said = request.said ?? null;
    this.errorId = request.errorId ?? null;
  }

  get unreachable(): boolean {
    return this.status === 0;
  }

  get notFound(): boolean {
    return this.status === 404;
  }
}

function errorBody(body: unknown): ErrorResponse | null {
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
    const id = 'id' in body && typeof body.id === 'string' ? body.id : null;
    return { error: body.error, id };
  }
  return null;
}

/** A request's method and path, without the query. */
export const requestFacts = (path: string, init: RequestInit = {}): RequestFacts => ({
  method: (init.method ?? 'GET').toUpperCase(),
  path: path.split('?')[0] ?? path,
});

/**
 * The last answer read for each address asked with GET, with its version (the server's ETag):
 * asked again, the page sends the version and an unchanged answer comes back as 304 with no body,
 * so a look at a busy session's page does not read the same answers again on every change.
 */
const known = new Map<string, { etag: string; body: unknown }>();
const KNOWN_MAX = 200;

/** Where this page is shown, as it says with what the owner writes (docs/sent-from.md). */
export const hintsNow = (): string =>
  typeof window === 'undefined'
    ? ''
    : pageHints({
        desktop: '__VITRINE_DESKTOP__' in window,
        width: window.innerWidth,
        touches: navigator.maxTouchPoints,
      });

/** How a request goes out: `fetch`, or an upload that tells the share sent (api/upload.ts). */
export type Fetch = (path: string, init: RequestInit & { headers: Headers }) => Promise<Response>;

export async function api<T>(
  path: string,
  init: RequestInit = {},
  send: Fetch = fetch,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  const request = requestFacts(path, init);
  const get = request.method === 'GET';
  if (!get) headers.set(FROM_HEADER, hintsNow());
  const held = get ? known.get(path) : undefined;
  if (held) headers.set('If-None-Match', held.etag);
  const answered = isWrite(request.method ?? 'GET') && listsChange(path) ? ownWrites.begin() : null;
  let res: Response;
  try {
    res = await send(path, { ...init, headers });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'The Vitrine server did not answer.', request);
  } finally {
    answered?.();
  }
  if (res.status === 304 && held) return held.body as T;
  if (!res.ok) {
    const body = errorBody(await res.json().catch(() => null));
    throw new ApiError(res.status, body?.error ?? (res.statusText || `HTTP ${res.status}`), {
      ...request,
      said: body?.error ?? null,
      errorId: body?.id ?? null,
    });
  }
  const body = (await res.json()) as T;
  const etag = get ? res.headers.get('ETag') : null;
  known.delete(path);
  if (etag) {
    known.set(path, { etag, body });
    if (known.size > KNOWN_MAX) known.delete(known.keys().next().value ?? '');
  }
  return body;
}

export const jsonBody = (value: unknown): string => JSON.stringify(value);
