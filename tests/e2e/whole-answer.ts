// The server's answer to a request a spec changes on its way to the page. A page that holds an
// answer names its version (If-None-Match) and may get a 304 with no body, which there would be
// nothing in to change (src/server/kept-answer.ts).
import type { APIResponse, Route } from '@playwright/test';

export function wholeAnswer(
  route: Route,
  headers: Readonly<Record<string, string>> = {},
): Promise<APIResponse> {
  const { 'if-none-match': _held, ...asked } = route.request().headers();
  return route.fetch({ headers: { ...asked, ...headers } });
}

/**
 * Hands the page the server's answer with its JSON as `change` returns it. An answer that is not
 * the data asked for (a refusal, one with no body, one that is not JSON) goes through as it came.
 */
export async function changeAnswer<T>(
  route: Route,
  change: (body: T) => unknown,
  headers: Readonly<Record<string, string>> = {},
): Promise<void> {
  const response = await wholeAnswer(route, headers);
  const json = /\bjson\b/.test(response.headers()['content-type'] ?? '');
  if (!response.ok() || !json || (await response.body()).length === 0) {
    return route.fulfill({ response });
  }
  await route.fulfill({ response, json: change((await response.json()) as T) });
}
