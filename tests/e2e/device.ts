// A page as a paired device sees it. This server is reached over plain HTTP on this machine, never
// through remote access's way in, so the page is given an HTTPS address of its own: every request
// to it is answered here from the server under test, "who am I" as a paired device's, and the
// event streams open and stay silent, counted in `window.__streams`. The server still counts the
// caller as at the Mac, so what it refuses a device is its own tests' (tests/gate.test.ts), or a
// test's own route here.
import type { Page, Route } from '@playwright/test';
import type { RemoteWhoamiResponse } from '../../src/shared/types.ts';

export const DEVICE_ORIGIN = 'https://mac.example.ts.net';

/** What Playwright says of a request cut off as its test ends or its page closes. */
const CLOSED = /Test ended|has been closed|has been disposed/;

/**
 * Every page opened after it on DEVICE_ORIGIN is a paired device's; `baseURL` is the server's,
 * `zone` the time zone the Mac says it is in, `macOnlySettings` what it says only the Mac changes.
 */
export async function asDevice(
  page: Page,
  baseURL: string | undefined,
  zone?: string,
  macOnlySettings: readonly string[] = [],
): Promise<void> {
  const server = new URL(baseURL ?? '').origin;
  await page.addInitScript(() => {
    class SilentStream extends EventTarget {
      readyState = 0;
      onopen: ((event: Event) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      constructor() {
        super();
        const page = window as unknown as { __streams?: number };
        page.__streams = (page.__streams ?? 0) + 1;
        setTimeout(() => {
          if (this.readyState === 2) return;
          this.readyState = 1;
          this.onopen?.(new Event('open'));
        });
      }
      close() {
        this.readyState = 2;
      }
    }
    window.EventSource = SilentStream as unknown as typeof EventSource;
  });
  await page.route(`${DEVICE_ORIGIN}/**`, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/remote/whoami') {
      return route.fulfill({
        json: {
          caller: 'device',
          device: { id: 'd1', name: 'iPhone, Safari', pairedAt: Date.now() - 86_400_000 },
          macOnlySettings: [...macOnlySettings],
          port: Number(new URL(server).port),
          ...(zone ? { zone } : {}),
        } satisfies RemoteWhoamiResponse,
      });
    }
    try {
      const response = await route.fetch({
        url: `${server}${url.pathname}${url.search}`,
        headers: { ...request.headers(), origin: server, referer: `${server}/` },
      });
      await route.fulfill({ response });
    } catch (error) {
      // A page reads its lists until it closes, so a test may end with an answer still on its way:
      // nobody waits for that one, and it must not fail the test. Any other error does.
      if (!CLOSED.test(String(error))) throw error;
    }
  });
}
