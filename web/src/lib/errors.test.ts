import { describe, expect, test } from 'bun:test';
import {
  browserName,
  describeError,
  detailRows,
  detailsText,
  type ErrorContext,
  kindOf,
  scrub,
  thingOfRoute,
} from './errors';

const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const AT = Date.UTC(2026, 11, 11, 13, 3, 22);

const ctx = (over: Partial<ErrorContext> = {}): ErrorContext => ({
  surface: 'page',
  href: '/s/abc123',
  route: '/s/$id',
  params: { id: 'abc123' },
  at: AT,
  build: { version: '0.3.0', commit: '1a2b3c4' },
  userAgent: CHROME,
  ...over,
});

/** A failed request as api/client.ts throws it: read by its shape, so built here by hand. */
function apiError(
  status: number,
  said: string | null,
  request: { method?: string; path?: string; errorId?: string | null } = {},
): Error {
  const e = new Error(said ?? 'The Vitrine server did not answer.') as Error &
    Record<string, unknown>;
  e.name = 'ApiError';
  Object.assign(e, {
    status,
    said,
    method: request.method ?? 'GET',
    path: request.path ?? '/api/sessions/abc123',
    errorId: request.errorId ?? null,
  });
  return e;
}

/** A thrown TypeError with a stack like a built page's. */
function broken(): TypeError {
  const e = new TypeError("Cannot read properties of undefined (reading 'title')");
  e.stack = `${e.name}: ${e.message}\n    at SessionPage (http://localhost:4747/assets/session-route-AbC123.js:1:2345)\n    at renderWithHooks (http://localhost:4747/assets/index-XyZ.js:9:87)`;
  return e;
}

describe('what kind of failure a thrown thing is', () => {
  test('a request: no answer, not found, the server failing, the server refusing', () => {
    expect(kindOf(apiError(0, null))).toBe('offline');
    expect(kindOf(apiError(404, 'no such session'))).toBe('gone');
    expect(kindOf(apiError(500, 'internal error', { errorId: '3f9a1c2b' }))).toBe('server');
    expect(kindOf(apiError(503, 'the session daemon is not running'))).toBe('server');
    expect(kindOf(apiError(400, 'bad id'))).toBe('refused');
    expect(kindOf(apiError(409, 'stale order'))).toBe('refused');
  });

  test('a part of the app that failed to load: a new version, or the server away', () => {
    const chunk = new TypeError(
      'Failed to fetch dynamically imported module: http://localhost:4747/assets/usage-route-D1x.js',
    );
    expect(kindOf(chunk)).toBe('stale');
    expect(kindOf(chunk, false)).toBe('offline');
    expect(kindOf(new TypeError('Importing a module script failed.'))).toBe('stale');
    expect(kindOf(new Error('Unable to preload CSS for /assets/x.css'))).toBe('stale');
    expect(kindOf(new TypeError('error loading dynamically imported module'))).toBe('stale');
  });

  test('a fetch that never reached the server; anything else is the code', () => {
    expect(kindOf(new TypeError('Failed to fetch'))).toBe('offline');
    expect(kindOf(new TypeError('NetworkError when attempting to fetch resource.'))).toBe(
      'offline',
    );
    expect(kindOf(new TypeError('Load failed'))).toBe('offline');
    expect(kindOf(broken())).toBe('broken');
    expect(kindOf('a string')).toBe('broken');
    expect(kindOf({ code: 7 })).toBe('broken');
    expect(kindOf(undefined)).toBe('broken');
    expect(kindOf(null)).toBe('broken');
  });
});

describe('the full page', () => {
  test('a thrown error: what failed in the owner’s terms, never only "something went wrong"', () => {
    const view = describeError(broken(), ctx());
    expect(view.kind).toBe('broken');
    expect(view.title).toBe('This page could not be shown');
    expect(view.hint).toContain('Try again');
    expect(view.title.toLowerCase()).not.toContain('something went wrong');
  });

  test('each kind has its own title', () => {
    const title = (thrown: unknown, over: Partial<ErrorContext> = {}) =>
      describeError(thrown, ctx(over)).title;
    expect(title(apiError(0, null))).toBe('Vitrine’s server is not answering');
    expect(title(new TypeError('Failed to fetch dynamically imported module: x'))).toBe(
      'This page was updated',
    );
    expect(title(apiError(500, 'internal error'))).toBe('Vitrine’s server ran into a problem');
    expect(title(apiError(400, 'bad id'))).toBe('The server turned this page down');
    expect(describeError(apiError(400, 'bad id'), ctx()).hint).toBe('It said: bad id.');
    // The server away: a command at the Mac, nothing to type on a paired device.
    expect(describeError(apiError(0, null), ctx()).hint).toContain('vitrine serve');
    const onDevice = describeError(apiError(0, null), ctx({ away: true })).hint;
    expect(onDevice).not.toContain('vitrine serve');
    expect(onDevice).toContain('The Mac may be asleep');
    expect(
      describeError(apiError(500, 'internal error', { errorId: '3f9a1c2b' }), ctx()).hint,
    ).toBe(
      'Its log has it under error 3f9a1c2b. Try again; if it fails again, copy the details for the developer.',
    );
  });

  test('a route names what its page is about', () => {
    expect(thingOfRoute('/s/$id')).toBe('session');
    expect(thingOfRoute('/p/$id')).toBe('project');
    expect(thingOfRoute('/settings')).toBe('page');
    expect(thingOfRoute(undefined)).toBe('page');
  });

  test('not found says what was not found', () => {
    const gone = apiError(404, 'no such session');
    expect(describeError(gone, ctx({ thing: 'session' })).title).toBe(
      'This session no longer exists',
    );
    expect(describeError(gone, ctx({ thing: 'project' })).title).toBe(
      'This project no longer exists',
    );
    expect(describeError(gone, ctx()).title).toBe('There is no page at this address');
  });
});

describe('a part of the page and an action', () => {
  test('a part names itself and says the rest still works', () => {
    const part = { surface: 'part' as const, name: 'The Activity panel' };
    expect(describeError(broken(), ctx(part))).toMatchObject({
      title: 'The Activity panel could not be shown',
      hint: 'The rest of the page still works. Try again, or copy the details for the developer.',
    });
    expect(describeError(apiError(0, null), ctx(part)).title).toBe(
      'The Activity panel could not be loaded',
    );
    expect(describeError(new TypeError('Importing a module script failed.'), ctx(part)).title).toBe(
      'The Activity panel was updated',
    );
  });

  test('an action keeps its own title; the hint says why in words', () => {
    const action = { surface: 'action' as const, name: 'Could not save the setting' };
    const hint = (thrown: unknown) => describeError(thrown, ctx(action)).hint;
    expect(describeError(apiError(0, null), ctx(action)).title).toBe('Could not save the setting');
    expect(hint(apiError(0, null))).toBe(
      'Vitrine’s server is not answering. Try again once it is back.',
    );
    expect(hint(apiError(500, 'internal error', { errorId: '3f9a1c2b' }))).toBe(
      'The server ran into a problem (error 3f9a1c2b in its log).',
    );
    expect(hint(apiError(409, 'the order changed meanwhile'))).toBe(
      'The server said: the order changed meanwhile.',
    );
    expect(hint(apiError(409, 'Look again. Nothing was put back.'))).toBe(
      'The server said: Look again. Nothing was put back.',
    );
    expect(hint(apiError(404, null))).toBe('It no longer exists.');
    expect(hint(new Error('the box is gone'))).toBe('the box is gone');
  });
});

describe('the details', () => {
  test('a failed request: where, the request with the server’s words and id, when, app, browser', () => {
    const view = describeError(
      apiError(500, 'internal error', {
        method: 'PATCH',
        path: '/api/settings',
        errorId: '3f9a1c2b',
      }),
      ctx({ href: '/settings?q=accent', route: '/settings', params: {} }),
    );
    expect(detailRows(view.details)).toEqual([
      ['Error', 'ApiError: internal error'],
      ['Where', '/settings?q=accent (route /settings)'],
      ['Request', 'PATCH /api/settings → 500, the server said: internal error'],
      ['Server error id', '3f9a1c2b'],
      ['When', '2026-12-11 13:03:22 UTC'],
      ['App', 'Vitrine 0.3.0, build 1a2b3c4'],
      ['Browser', 'Chrome 143 on macOS'],
    ]);
  });

  test('a thrown error: the route and its parameters, the stack, the component stack', () => {
    const view = describeError(
      broken(),
      ctx({ componentStack: '\n    at SessionPage\n    at SessionRoute\n' }),
    );
    expect(view.details.where).toBe('/s/abc123 (route /s/$id; id abc123)');
    expect(view.details.request).toBeNull();
    expect(view.details.stack).toContain('at SessionPage (http://localhost:4747/assets/');
    expect(view.details.componentStack).toBe('    at SessionPage\n    at SessionRoute');
  });

  test('a string, an object and nothing are shown as they are', () => {
    expect(describeError('the cable', ctx()).details.error).toBe('the cable');
    expect(describeError({ code: 7 }, ctx()).details.error).toBe('object: {"code":7}');
    expect(describeError(undefined, ctx()).details.error).toBe(
      'nothing was thrown, only an empty value',
    );
    expect(describeError('x', ctx()).details.stack).toBeNull();
  });

  test('a part says which part; an unknown commit leaves the build out', () => {
    const view = describeError(
      broken(),
      ctx({
        surface: 'part',
        name: 'The Activity panel',
        build: { version: '0.3.0', commit: null },
      }),
    );
    expect(view.details.where).toBe('/s/abc123 (route /s/$id; id abc123) in the Activity panel');
    expect(view.details.app).toBe('Vitrine 0.3.0');
  });
});

describe('Copy details', () => {
  test('plain text with the title, every row and the stacks, to paste into a chat', () => {
    const view = describeError(broken(), ctx({ componentStack: '    at SessionPage' }));
    expect(detailsText(view)).toBe(
      [
        'Vitrine error report',
        'This page could not be shown',
        '',
        "Error: TypeError: Cannot read properties of undefined (reading 'title')",
        'Where: /s/abc123 (route /s/$id; id abc123)',
        'When: 2026-12-11 13:03:22 UTC',
        'App: Vitrine 0.3.0, build 1a2b3c4',
        'Browser: Chrome 143 on macOS',
        '',
        'Stack trace:',
        "TypeError: Cannot read properties of undefined (reading 'title')",
        '    at SessionPage (http://localhost:4747/assets/session-route-AbC123.js:1:2345)',
        '    at renderWithHooks (http://localhost:4747/assets/index-XyZ.js:9:87)',
        '',
        'Component stack:',
        '    at SessionPage',
        '',
      ].join('\n'),
    );
  });

  test('nothing secret goes in: tokens in addresses and messages; home folders read from ~', () => {
    const e = new Error(
      'open /Users/me/Work/shop/.env failed with Authorization: Bearer abcdefghijklmnop and ghp_0123456789abcdefghij0123',
    );
    const view = describeError(
      e,
      ctx({
        href: '/sessions/s1?token=s3cr3t-value&tab=chat',
        route: '/sessions/{-$id}',
        params: {},
      }),
    );
    const text = detailsText(view);
    expect(text).not.toContain('s3cr3t-value');
    expect(text).not.toContain('abcdefghijklmnop');
    expect(text).not.toContain('ghp_0123456789');
    expect(text).not.toContain('/Users/me');
    expect(text).toContain('open ~/Work/shop/.env failed');
    expect(text).toContain('/sessions/s1?token=…&tab=chat');
    expect(text).toContain('Bearer …');
  });

  test('scrub leaves ordinary text alone', () => {
    expect(scrub('GET /api/sessions/abc → 404')).toBe('GET /api/sessions/abc → 404');
    expect(scrub('/home/me')).toBe('~');
  });
});

describe('the browser in words', () => {
  test('the usual agents', () => {
    expect(browserName(CHROME)).toBe('Chrome 143 on macOS');
    expect(
      browserName(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
      ),
    ).toBe('Safari 18.2 on macOS');
    expect(
      browserName('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'),
    ).toBe('Firefox 133 on Linux');
    expect(
      browserName(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
      ),
    ).toBe('Edge 143 on Windows');
    expect(
      browserName(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('Safari 18.2 on iOS');
    expect(browserName('curl/8.0')).toBe('curl/8.0');
  });
});
