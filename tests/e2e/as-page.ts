// A spec's own requests (`page.request`, the `request` fixture) stand for the owner's page, so they
// carry what a browser puts on a page's. Without that a request is a command's to the server, and
// where it cannot tell whose, as when `lsof` is slow twice on a loaded machine, it answers 503 and
// does nothing (src/server/owner-only.ts).
import { type APIRequestContext, request } from '@playwright/test';

const READS: readonly string[] = ['GET', 'HEAD'];
let asPage = false;

/**
 * From now on every request a spec of this worker makes by itself has a page's headers, those it
 * names itself kept. `from`: the server a path alone is asked of. Playwright's setting for this,
 * `extraHTTPHeaders`, would put them on the pages' requests too, another site's among them.
 */
export async function requestsAsPage(from: string): Promise<void> {
  if (asPage) return;
  asPage = true;
  const context = await request.newContext();
  // post, patch, put and delete all go through fetch.
  const shared = Object.getPrototypeOf(context) as APIRequestContext;
  await context.dispose();
  const send = shared.fetch;
  shared.fetch = function (this: APIRequestContext, to, options) {
    const headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' };
    if (!READS.includes(options?.method?.toUpperCase() ?? 'GET')) {
      headers.origin = new URL(typeof to === 'string' ? to : to.url(), from).origin;
    }
    for (const [name, value] of Object.entries(options?.headers ?? {})) {
      headers[name.toLowerCase()] = value;
    }
    return send.call(this, to, { ...options, headers });
  };
}
