// The server's whole answer to a request a spec changes on its way to the page. A page that holds
// an answer names its version (If-None-Match) and may get a 304 with no body, which there would be
// nothing in to change (src/server/kept-answer.ts).
import type { APIResponse, Route } from '@playwright/test';

export function wholeAnswer(
  route: Route,
  headers: Readonly<Record<string, string>> = {},
): Promise<APIResponse> {
  const { 'if-none-match': _held, ...asked } = route.request().headers();
  return route.fetch({ headers: { ...asked, ...headers } });
}
