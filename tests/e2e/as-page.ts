// A spec's own requests (`page.request`, the `request` fixture) stand for the owner's page, so they
// carry what a browser puts on a page's. Without that a request is a command's to the server, and
// where it cannot tell whose, as when `lsof` is slow twice on a loaded machine, it answers 503 and
// does nothing (src/server/owner-only.ts). Not `Sec-Fetch-Site`: some routes take that for the
// proof that a page asks, and a spec shows that they refuse a request without it.
import { type APIRequestContext, type APIResponse, type Request, request } from '@playwright/test';

const READS: readonly string[] = ['GET', 'HEAD'];
/** Claude Code's hooks, which no page may call: they refuse an `Origin`. */
const HOOKS = '/api/hooks/';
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
  shared.fetch = function <T>(
    this: APIRequestContext,
    to: string | Request,
    options?: Parameters<APIRequestContext['fetch']>[1],
  ): Promise<APIResponse<T>> {
    // Through `call` alone the answer's type would be lost.
    const sendFor = send<T>;
    const { origin, pathname } = new URL(typeof to === 'string' ? to : to.url(), from);
    if (pathname.startsWith(HOOKS)) return sendFor.call(this, to, options);
    const read = READS.includes(options?.method?.toUpperCase() ?? 'GET');
    const headers: Record<string, string> = read ? { referer: `${origin}/` } : { origin };
    for (const [name, value] of Object.entries(options?.headers ?? {})) {
      headers[name.toLowerCase()] = value;
    }
    return sendFor.call(this, to, { ...options, headers });
  };
}
