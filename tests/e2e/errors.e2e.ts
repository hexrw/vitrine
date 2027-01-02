// Where Vitrine says something failed: a page whose code breaks shows the error page (the app's
// name, a title for what failed, the details with the message and the stack, Copy details, and
// each way out working); a failed request names the server's error id; a part that breaks stays
// in its part; the server going away and coming back shows a calm note that clears by itself,
// and says Reload when it came back with a newer build; a page an update left behind offers
// Reload; a page hidden for long lets go of the live updates and catches up as it shows; 390 px;
// a slow line, where every place says that it waits.
// Requests are changed in the browser only: the e2e server and its data stay as they are for the
// specs after this one (a title given here is taken back).
import { expect, type Page, type Route, test } from '@playwright/test';
import type { HostedSessionResponse, ProjectsResponse } from '../../src/shared/types.ts';
import { undoneAfterEachTest } from './after-test.ts';
import { choosePage, column } from './column.ts';
import { SESSIONS } from './fixture.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);
const afterTest = undoneAfterEachTest();

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const BROKEN = `/s/${SESSIONS.search.id}`;

/** The session's answer, shaped so its page throws as it draws. */
const breakSession = (page: Page) =>
  page.route(`**/api/sessions/${SESSIONS.search.id}`, (route) =>
    route.fulfill({ json: { session: null, items: [], work: null } }),
  );

test('a page that breaks: the error page, its details, Copy details and every way out', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/everything');
  await expect(column(page).getByRole('link', { name: 'Search everything' })).toBeVisible();
  await breakSession(page);
  await page.goto(BROKEN);

  const title = page.getByRole('heading', { level: 1, name: 'This page could not be shown' });
  await expect(title).toBeVisible();
  // The app's name above it, its title in the window's, the alert a screen reader hears first.
  await expect(page.getByRole('main').getByText('Vitrine', { exact: true }).first()).toBeVisible();
  await expect(page).toHaveTitle(/This page could not be shown/);
  await expect(page.getByRole('alert').filter({ has: title })).toBeVisible();
  await expect(page.getByText('Something in its code failed.')).toBeVisible();

  // The details, open: the error, where (the route and its id), when, the build, the stack.
  const details = page.locator('details').first();
  await expect(details).toHaveAttribute('open', '');
  await expect(details).toContainText('TypeError');
  await expect(details).toContainText(`route /s/$id; id ${SESSIONS.search.id}`);
  await expect(details).toContainText('Vitrine ');
  await expect(details).toContainText('Stack trace');
  await page.getByRole('button', { name: 'Copy details' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Vitrine error report\nThis page could not be shown\n');
  expect(copied).toContain(`Where: ${BROKEN} (route /s/$id; id ${SESSIONS.search.id})`);
  expect(copied).toMatch(/\nStack trace:\nTypeError: /);

  // Try again runs it again without a reload: with the answer whole, the page shows.
  await page.unroute(`**/api/sessions/${SESSIONS.search.id}`);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { level: 1, name: SESSIONS.search.name })).toBeVisible();

  // Go to the start page (Sessions), then Back to the broken page, then Back, then Reload.
  await breakSession(page);
  await page.goto(BROKEN);
  await expect(title).toBeVisible();
  await page.getByRole('button', { name: 'Go to the start page' }).click();
  await expect(page).toHaveURL(/\/sessions$/);
  await page.goBack();
  await expect(title).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/everything$/);
  await page.goto(BROKEN);
  await expect(title).toBeVisible();
  await page.unroute(`**/api/sessions/${SESSIONS.search.id}`);
  await page.getByRole('button', { name: 'Reload' }).click();
  await expect(page.getByRole('heading', { level: 1, name: SESSIONS.search.name })).toBeVisible();
});

test('a failed request says what failed and the id the server logged; not found says what', async ({
  page,
}) => {
  await page.route(`**/api/sessions/${SESSIONS.search.id}`, (route) =>
    route.fulfill({ status: 500, json: { error: 'internal error', id: '0a1b2c3d' } }),
  );
  await page.goto(BROKEN);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Vitrine’s server ran into a problem' }),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByText('Details', { exact: true }).click();
  const details = page.locator('details').first();
  await expect(details).toContainText(
    `GET /api/sessions/${SESSIONS.search.id} → 500, the server said: internal error`,
  );
  await expect(details).toContainText('Server error id');
  await expect(details).toContainText('0a1b2c3d');

  await page.goto('/s/e2e00000-0000-4000-8000-00000000dead');
  await expect(
    page.getByRole('heading', { level: 1, name: 'This session no longer exists' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Search Vitrine' })).toBeVisible();
  await page.goto('/no/such/page');
  await expect(
    page.getByRole('heading', { level: 1, name: 'There is no page at this address' }),
  ).toBeVisible();
});

test('a part that breaks stays in its part; a part an update replaced offers Reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // The Activity panel's own file is gone, as after a deploy.
  await page.route('**/assets/activity-panel-*.js', (route) => route.fulfill({ status: 404 }));
  await page.goto(`/s/${SESSIONS.cart.id}`);
  const name = page.getByRole('heading', { level: 1 });
  await expect(name).toBeVisible();
  await showEntry(page, 'Activity');
  const region = page.getByRole('main').getByRole('region', { name: 'Activity', exact: true });
  const toggle = region.getByRole('button', { name: /^Activity/ }).first();
  // It reloads once by itself (nothing typed is at stake); missing again, it says so and waits.
  const box = region.getByRole('alert').filter({ hasText: 'The Activity panel was updated' });
  await expect
    .poll(
      async () => {
        const open = await toggle.getAttribute('aria-expanded').catch(() => null);
        if (open === 'false') await toggle.click().catch(() => {});
        return box.isVisible();
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  await expect(region.getByRole('button', { name: 'Reload' })).toBeVisible();
  // The rest of the page still works.
  await expect(name).toBeVisible();
  await expect(page.getByRole('button', { name: /Pin/ }).first()).toBeEnabled();
});

test('a page an update left behind offers Reload', async ({ page }) => {
  await page.goto('/everything');
  await expect(column(page).getByRole('link', { name: 'Search everything' })).toBeVisible();
  await page.route('**/assets/storage-route-*.js', (route) => route.fulfill({ status: 404 }));
  await choosePage(page, 'Storage and backup');
  // The router reloads once, the page once more; the file still missing, it asks.
  await expect(page.getByRole('heading', { level: 1, name: 'This page was updated' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('the server away: a calm note that clears by itself, then Reload for a newer build', async ({
  page,
}) => {
  // The event stream as short answers the browser asks again for each half second, so a test
  // can stop and start "the server" by refusing requests.
  let away = false;
  let newer = false;
  await page.route('**/*', async (route: Route) => {
    if (away) return route.abort('connectionrefused');
    const url = new URL(route.request().url());
    if (url.pathname === '/api/events') {
      return route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' },
        body: 'retry: 500\n: connected\n\n',
      });
    }
    if (newer && url.pathname === '/' && route.request().resourceType() === 'fetch') {
      const res = await route.fetch();
      const html = (await res.text()).replace(
        /\/assets\/index-[\w-]+\.js/,
        '/assets/index-next.js',
      );
      return route.fulfill({ response: res, body: html });
    }
    return route.fallback();
  });
  await page.goto('/settings');
  const search = page.getByRole('searchbox', {
    name: 'Search the settings by name or description',
  });
  await search.fill('cursor');
  const note = page.locator('[data-away]');
  await expect(note).toHaveAttribute('data-away', 'none', { timeout: 10_000 });

  away = true;
  await expect(note).toHaveAttribute('data-away', 'away', { timeout: 10_000 });
  await expect(note).toContainText('Reconnecting to Vitrine’s server');
  await expect(note).toHaveAttribute('role', 'status');
  away = false;
  await expect(note).toHaveAttribute('data-away', 'back', { timeout: 10_000 });
  await expect(note).toContainText('Back in touch with the server');
  await expect(note).toHaveAttribute('data-away', 'none', { timeout: 10_000 });
  // What was typed is still there.
  await expect(search).toHaveValue('cursor');

  // Back with a newer build: this page's files are gone, so the note stays with Reload.
  newer = true;
  away = true;
  await expect(note).toHaveAttribute('data-away', 'away', { timeout: 10_000 });
  away = false;
  await expect(note).toHaveAttribute('data-away', 'updated', { timeout: 10_000 });
  // The server is back for good: the handler goes, and the page gets the real stream, which stays
  // open. Each short stream above ended in a reconnect that asked for / again; one answered after
  // Close would bring the note back, and one still in the handler as the test ends reads an
  // answer the closing page dropped ("Response has been disposed"). Playwright passes a check
  // under way to the server, so its handler's late answer throws: those errors are ignored.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await expect(note).toContainText('Vitrine was updated');
  await expect(note.getByRole('button', { name: 'Reload' })).toBeVisible();
  await note.getByRole('button', { name: 'Close the note' }).click();
  await expect(note).toHaveAttribute('data-away', 'none');
});

test('a proxy answers for the stopped server with 502: the page comes back in touch by itself', async ({
  page,
}) => {
  // An event stream answered with an error status is closed for good by the browser.
  let stopped = true;
  let asked = 0;
  await page.route('**/api/events', (route: Route) => {
    asked++;
    return stopped ? route.fulfill({ status: 502, body: '' }) : route.fallback();
  });
  await page.goto('/settings');
  const note = page.locator('[data-away]');
  await expect(note).toHaveAttribute('data-away', 'away', { timeout: 10_000 });
  await expect.poll(() => asked, { timeout: 10_000 }).toBeGreaterThan(1);
  stopped = false;
  await expect(note).toHaveAttribute('data-away', 'none', { timeout: 20_000 });
});

test('hidden for long, a page lets go of the live updates; shown again, it takes them back and catches up once', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Real = window.EventSource;
    const made: EventSource[] = [];
    (window as unknown as { __live: EventSource[] }).__live = made;
    window.EventSource = class extends Real {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        if (String(url).endsWith('/api/events')) made.push(this);
      }
    };
  });
  /** Each stream of live updates the page opened: 1 open, 2 closed. */
  const streams = () =>
    page.evaluate(() =>
      (window as unknown as { __live: EventSource[] }).__live.map((s) => s.readyState),
    );
  const say = (state: 'hidden' | 'visible') =>
    page.evaluate((now) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => now });
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => now === 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  let boards = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/sessions') boards++;
  });
  const { search } = SESSIONS;
  const rename = async (title: string | null) =>
    expect(
      (await page.request.put(`/api/sessions/${search.id}/title`, { data: { title } })).ok(),
    ).toBe(true);
  // Tall enough that the board opens its Idle section, where the card is.
  await page.setViewportSize({ width: 1440, height: 900 });
  // The page's own clock, so half a minute hidden passes at once.
  await page.clock.install();
  afterTest(() => rename(null));
  await page.goto('/everything?group=sessions');
  const card = page.locator(`main a[data-entry="s:${search.id}"]`);
  await expect(card).toContainText(search.name);
  await expect.poll(streams).toEqual([1]);

  // A short look elsewhere closes nothing.
  await say('hidden');
  await page.clock.fastForward(25_000);
  expect(await streams()).toEqual([1]);
  // Past 30 s the stream is let go, and a change made meanwhile does not reach the page.
  await page.clock.fastForward(6000);
  await expect.poll(streams).toEqual([2]);
  await rename('Search, renamed while the page was hidden');
  await page.waitForTimeout(500);
  await expect(card).toContainText(search.name);
  expect(await streams()).toEqual([2]);

  // Shown again: a new stream, and the change on the page, the board asked for once.
  boards = 0;
  await say('visible');
  await expect.poll(streams).toEqual([2, 1]);
  await expect(card).toContainText('Search, renamed while the page was hidden');
  expect(boards).toBe(1);
});

test('the error page at 390 px: nothing wider than the screen, every way out in reach', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await breakSession(page);
  await page.goto(BROKEN);
  await expect(
    page.getByRole('heading', { level: 1, name: 'This page could not be shown' }),
  ).toBeVisible();
  for (const way of ['Try again', 'Reload', 'Go to the start page']) {
    await expect(page.getByRole('button', { name: way })).toBeInViewport();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('a slow or broken line: what nothing waits for takes nothing with it, and a wait is never an empty page', async ({
  page,
}) => {
  // The program itself is on its way: the page says so, and is drawn when it is here.
  let start = () => {};
  const coming = new Promise<void>((done) => {
    start = done;
  });
  await page.route('**/assets/index-*.js', async (route) => {
    await coming;
    await route.continue();
  });
  await page.goto('/everything', { waitUntil: 'commit' });
  await expect(page.getByRole('status', { name: 'Loading' })).toBeVisible();
  start();
  await expect(column(page)).toBeVisible();
  await expect(page.locator('body > .first-wait')).toBeHidden();

  // The Sessions list's file is on its way: its column says so, and has the list when it is here.
  let bring = () => {};
  const list = new Promise<void>((done) => {
    bring = done;
  });
  await page.route('**/assets/sessions-host-*.js', async (route) => {
    await list;
    await route.continue();
  });
  await page.goto('/everything');
  await expect(column(page).getByRole('status', { name: 'Loading' })).toBeVisible();
  bring();
  await expect(column(page).locator('[data-column-list] > *').first()).toBeVisible();
  await expect(column(page).getByRole('status', { name: 'Loading' })).toBeHidden();

  // The toasts' file breaks off once. The page stays as it is, and the toasts come a moment later.
  let asked = 0;
  await page.route('**/assets/sonner-*.js', (route) => {
    asked++;
    return asked === 1 ? route.abort() : route.continue();
  });
  await page.goto('/everything');
  const search = column(page).getByRole('link', { name: 'Search everything' });
  await expect(search).toBeVisible();
  // A mark on the document: a page that was loaded anew has lost it.
  await page.evaluate(() => document.documentElement.setAttribute('data-same-page', ''));
  await expect.poll(() => asked, { timeout: 15_000 }).toBe(1);
  await expect.poll(() => asked, { timeout: 15_000 }).toBe(2);
  await expect(search).toBeVisible();
  await expect(page.locator('html[data-same-page]')).toHaveCount(1);

  // The error page's own file is on its way: the page says that it loads.
  let arrive = () => {};
  const held = new Promise<void>((done) => {
    arrive = done;
  });
  await page.route('**/assets/surfaces-*.js', async (route) => {
    await held;
    await route.continue();
  });
  await breakSession(page);
  await page.goto(BROKEN);
  await expect(page.getByRole('main').getByRole('status', { name: 'Loading' })).toBeVisible();
  arrive();
  await expect(page.getByRole('button', { name: 'Copy details' })).toBeVisible();
});

test('the Sessions page on a slow line: its pane says what it waits for, with no session open and with a chat', async ({
  page,
}) => {
  const hold = async (file: string) => {
    let bring = () => {};
    const coming = new Promise<void>((done) => {
      bring = done;
    });
    await page.route(file, async (route) => {
      await coming;
      await route.continue();
    });
    return () => bring();
  };
  const main = page.getByRole('main');

  const bringHome = await hold('**/assets/home-pane-*.js');
  await page.goto('/sessions');
  const waits = main.getByRole('status', { name: 'Loading what needs you and what is new' });
  await expect(waits).toBeVisible();
  bringHome();
  await expect(main.getByRole('heading', { name: /^Needs you/ })).toBeVisible();
  await expect(waits).toBeHidden();

  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: projects.find((p) => p.name === 'shop')?.roots[0]?.path, cols: 100, rows: 30 },
  });
  const { session } = (await res.json()) as HostedSessionResponse;
  afterTest(() => page.request.delete(`/api/hosted-sessions/${session.id}`, { headers }));
  await page.evaluate(() => localStorage.setItem('vitrine.sessions.pane', 'chat'));
  const bringChat = await hold('**/assets/chat-view-*.js');
  await page.goto(`/sessions/${session.id}`);
  const reads = main.getByRole('status').filter({ hasText: 'Reading the conversation' });
  await expect(reads).toBeVisible();
  bringChat();
  await expect(main.getByRole('textbox', { name: 'Message Claude' })).toBeVisible();
  await expect(reads).toBeHidden();
});
