// A call to an endpoint behind the terminal bridge's checks, with the per-install terminal token
// (src/shared/types.ts, hosted sessions). Apart from hosted.ts, whose queries and mutations come with
// the pages that run sessions and which exports these too: the first load sends the read marks with it.
import type { HostedTokenResponse } from '@shared/types';
import { ApiError, api, type Fetch } from './client';

let token: Promise<string> | null = null;

/** The terminal token: asked once per page; `fresh` asks again (after the server refused it). */
export function terminalToken(fresh = false): Promise<string> {
  if (fresh || !token) {
    const asked = api<HostedTokenResponse>('/api/hosted-sessions/token').then((r) => r.token);
    token = asked;
    asked.catch(() => {
      if (token === asked) token = null;
    });
  }
  return token;
}

const wrongToken = (error: unknown) =>
  error instanceof ApiError && error.status === 403 && /terminal token/.test(error.message);

/** A call to /api/hosted-sessions<path> with the token; a token the server no longer takes is asked for again once. */
export function hostedApi<T>(path: string, init: RequestInit = {}, send?: Fetch): Promise<T> {
  return bridgeApi<T>(`/api/hosted-sessions${path}`, init, send);
}

/**
 * A call to an endpoint behind the terminal bridge's checks (hosted sessions, the helper, Jira
 * connections) with the token; a token the server no longer takes is asked for again once.
 */
export async function bridgeApi<T>(url: string, init: RequestInit = {}, send?: Fetch): Promise<T> {
  const call = async (fresh: boolean) => {
    const headers = new Headers(init.headers);
    headers.set('X-Vitrine-Token', await terminalToken(fresh));
    return api<T>(url, { ...init, headers }, send);
  };
  try {
    return await call(false);
  } catch (error) {
    if (wrongToken(error)) return call(true);
    throw error;
  }
}
