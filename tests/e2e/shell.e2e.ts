// The app's one column (docs/web.md, "The column"): on every page a row of page icons at its top,
// the Sessions list below it and its foot; a row of the list opens its session on the Sessions
// page; every icon goes to its page by a click and by its key; ⌘B and L fold the column to its
// strip of icons and back; at 390 by 844 it is a drawer; at 1440 there is one column, not two.
// The list is Compact unless List density in Settings says Comfortable, which applies at once.
// With the column folded (or a drawer) the header's session switcher reaches the same list; with a
// session open, its bar is the page's one header row (docs/web.md, "The header").
import { expect, type Locator, type Page, test } from '@playwright/test';
import type { HostedSessionResponse, ProjectsResponse } from '../../src/shared/types.ts';
import { choosePage, column, openListView } from './column.ts';
import { SESSIONS } from './fixture.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

const LIST = 'Sessions running in Vitrine';
const list = (page: Page) => page.getByRole('navigation', { name: LIST });
const row = (page: Page, title: string) =>
  list(page).locator('[data-session-link]', { hasText: title });
const path = (page: Page) => new URL(page.url()).pathname;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
/**
 * Nothing focused, so a page's keys answer (a terminal or a field would take them): once the new
 * page has put the focus where it goes (its heading, a few frames and up to 350 ms after).
 */
const blur = async (page: Page) => {
  await page.waitForTimeout(400);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};

/** A session Vitrine runs, in the seeded shop project, removed by `remove`. */
async function hosted(page: Page, title: string) {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title, cols: 100, rows: 30 },
  });
  const { id } = ((await res.json()) as HostedSessionResponse).session;
  return {
    id,
    remove: () => page.request.delete(`/api/hosted-sessions/${id}`, { headers }),
  };
}

let problems: string[] = [];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
});
test.afterEach(() => expect(problems).toEqual([]));

test('the board, To do and Settings show the icons and the list in one column; a row opens its session', async ({
  page,
}) => {
  const session = await hosted(page, 'Shell one');
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const [at, name] of [
      ['/everything', 'Everything'],
      ['/todo', 'To do'],
      ['/settings', 'Settings'],
    ] as const) {
      await page.goto(at);
      await expect(column(page).getByRole('link', { name, exact: true })).toHaveAttribute(
        'data-active',
        'true',
      );
      await expect(row(page, 'Shell one')).toBeVisible();
      // One column: the app's sidebar holds the list; the page beside it holds none.
      await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(1);
      await expect(page.getByRole('navigation', { name: LIST })).toHaveCount(1);
      await expect(
        page.locator('[data-slot="sidebar-inset"]').getByRole('navigation', { name: LIST }),
      ).toHaveCount(0);
    }
    await row(page, 'Shell one').click();
    await expect.poll(() => path(page)).toBe(`/sessions/${session.id}`);
    await expect(page.locator('[data-terminal-title]')).toHaveText('Shell one');
    await expect(row(page, 'Shell one')).toHaveAttribute('data-active', 'true');
    await expect(page.locator('main').getByRole('navigation', { name: LIST })).toHaveCount(0);
    // The page uses the width beside the column: 1440 less the column, no sideways scroll.
    const widths = await page.evaluate(() => ({
      column: document.querySelector('[data-slot="sidebar-container"]')?.getBoundingClientRect()
        .width,
      main: document.getElementById('main')?.getBoundingClientRect().width,
      sideways: document.documentElement.scrollWidth > window.innerWidth,
    }));
    expect(widths.sideways).toBe(false);
    expect((widths.column ?? 0) + (widths.main ?? 0)).toBeGreaterThan(1400);
  } finally {
    await session.remove();
  }
});

test('a slow first load asks each of the column’s answers once; a session’s change leaves the settings', async ({
  page,
}) => {
  // A stream that says only what the test says, so nothing else asks again.
  await page.addInitScript(() => {
    const streams = new Set<EventTarget>();
    class Quiet extends EventTarget {
      constructor() {
        super();
        streams.add(this);
        const source = Object.assign(this, {
          onopen: null as (() => void) | null,
          onerror: null as (() => void) | null,
        });
        setTimeout(() => source.onopen?.(), 0);
      }
      close() {
        streams.delete(this);
      }
    }
    Object.assign(window, {
      EventSource: Quiet,
      tellChange: (data: string) => {
        for (const one of streams) one.dispatchEvent(new MessageEvent('change', { data }));
      },
    });
  });
  const asked: Record<string, number> = {};
  const count = (path: string) => asked[path] ?? 0;
  const cancelled: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    asked[pathname] = count(pathname) + 1;
  });
  page.on('requestfailed', (request) => cancelled.push(new URL(request.url()).pathname));
  // The board late enough for the pending page to show (a second), the hosted sessions later still:
  // the pending page's column asks for them, the app's own shows them.
  const late = (path: string, ms: number) =>
    page.route(
      (url) => url.pathname === path,
      async (route) => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        await route.continue();
      },
    );
  await late('/api/sessions', 1800);
  await late('/api/hosted-sessions', 2500);
  const answered = page.waitForResponse(
    (res) => new URL(res.url()).pathname === '/api/hosted-sessions',
  );
  await page.goto('/sessions');
  await expect(page.getByRole('status', { name: 'Loading' }).first()).toBeVisible();
  await answered;
  await expect(list(page)).toBeVisible();
  await page.waitForTimeout(500);
  for (const path of ['/api/settings', '/api/sessions', '/api/hosted-sessions']) {
    expect(count(path), path).toBe(1);
  }
  expect(cancelled.filter((path) => path === '/api/hosted-sessions')).toEqual([]);

  // A session's change asks the sessions again, never the settings; one that names none asks both.
  const tell = (sessions: string[] | null) =>
    page.evaluate(
      (data) => (window as unknown as { tellChange: (data: string) => void }).tellChange(data),
      JSON.stringify({ at: Date.now(), sessions }),
    );
  await tell(['a-session']);
  await expect.poll(() => count('/api/hosted-sessions')).toBe(2);
  expect(count('/api/settings')).toBe(1);
  await tell(null);
  await expect.poll(() => count('/api/settings')).toBe(2);
});

test('the page’s name is its one h1, in the bar, and stays there as the page scrolls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.goto('/settings?group=sessions');
  const header = page.locator('header[data-app-header]');
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveCount(1);
  await expect(title).toHaveText('Settings');
  await expect(header.locator('h1')).toHaveCSS('font-size', '13px');
  // 40 px, flush with the window's top, flat; the list's bar beside it ends on the same line.
  const bar = await header.boundingBox();
  expect(bar?.y).toBe(0);
  expect(bar?.height).toBe(40);
  await expect(header).toHaveCSS('box-shadow', 'none');
  await page.evaluate(() => window.scrollTo({ top: 500 }));
  await expect(title).toBeInViewport();
  expect(await header.boundingBox()).toEqual(bar);

  // A session's page has its title there.
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await expect(title).toHaveCount(1);
  await expect(title).toContainText(SESSIONS.cart.name);
});

test('a theme the server did not save is drawn back, and the page says so', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings');
  const theme = page.getByRole('button', { name: /^Theme: / });
  const was = (await theme.getAttribute('aria-label')) ?? '';
  await page.route('**/api/settings', (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ status: 500, json: { error: 'internal error', id: '0a1b2c3d' } })
      : route.fallback(),
  );
  await theme.click();
  const toast = page.locator('[data-sonner-toast]', { hasText: 'Could not save the setting' });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(theme).toHaveAttribute('aria-label', was);
  // The browser's own line for the answer above, and nothing of the page's.
  expect(problems.splice(0)).toEqual([expect.stringContaining('status of 500')]);
});

test('every page icon goes to its page, by a click and by its key', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings');
  const pages = [
    ['Inbox', '/inbox', 'n'],
    ['To do', '/todo', 'i'],
    ['Sessions', '/sessions', 'c'],
    ['Skills', '/skills', 'k'],
    ['Day by day', '/days', 'd'],
    ['Map', '/map', 'w'],
    ['Projects', '/projects', 'p'],
    ['Usage', '/usage', 'y'],
    ['Data', '/data', 'a'],
    ['Storage and backup', '/storage', 'o'],
    ['Trash', '/trash', 'x'],
    ['Master', '/master', 'm'],
    ['Settings', '/settings', 's'],
    ['Everything', '/everything', 'b'],
  ] as const;
  for (const [name, at] of pages) {
    const mark = await choosePage(page, name);
    await expect.poll(() => path(page)).toBe(at);
    await expect(mark).toHaveAttribute('data-active', 'true');
  }
  for (const [name, at, key] of pages) {
    await blur(page);
    await page.keyboard.press('g');
    await page.keyboard.press(key);
    await expect.poll(() => path(page), { message: name }).toBe(at);
  }
  // Search, last: its field takes the keys.
  await column(page).getByRole('link', { name: 'Search everything', exact: true }).click();
  await expect.poll(() => path(page)).toBe('/search');
  // From a page without a list of its own to filter.
  await page.goto('/usage');
  await blur(page);
  await page.keyboard.press('/');
  await expect.poll(() => path(page)).toBe('/search');
});

test('the rail: the main pages with their word, the others as icons, More for what has no room', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/todo');
  const icons = column(page).locator('[data-slot="sidebar-header"] [data-column-icon]');
  await expect(icons.filter({ hasText: /./ })).toHaveText([
    'Sessions',
    'Map',
    'To do',
    'Inbox',
    'Search',
  ]);
  const names = () =>
    icons.evaluateAll((all) => all.map((el) => el.getAttribute('data-column-icon') ?? ''));
  await expect
    .poll(async () => (await names()).slice(0, 5))
    .toEqual(['sessions', 'map', 'todo', 'inbox', 'search']);
  const rail = page.locator('[data-rail]');
  expect((await rail.boundingBox())?.width).toBe(56);
  const all = await names();
  expect(all.length).toBeGreaterThan(8);
  // The same rail beside the narrowest list, and with the list folded: nothing on it moves.
  const places = () =>
    icons.evaluateAll((each) =>
      each.map((el) => {
        const { x, y } = el.getBoundingClientRect();
        return `${Math.round(x)},${Math.round(y)}`;
      }),
    );
  const before = await places();
  await blur(page);
  await page.keyboard.press(`${mod}+b`);
  await expect(list(page)).toBeHidden();
  expect(await places()).toEqual(before);
  // A low window: the last ones go in More, none is lost.
  await page.setViewportSize({ width: 1440, height: 560 });
  await expect.poll(async () => (await names()).length).toBeLessThan(all.length);
  const kept = await names();
  expect(all.slice(0, kept.length)).toEqual(kept);
  await column(page).getByRole('button', { name: 'More pages', exact: true }).click();
  const more = page.getByRole('list', { name: 'More pages' });
  await expect(more.getByRole('link')).toHaveCount(all.length - kept.length + 4);
});

test('the Guide: its pages, a search, a result opened, a link to another page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings');
  await choosePage(page, 'Guide');
  await expect.poll(() => path(page)).toBe('/guide');
  await expect(page.getByRole('heading', { level: 1, name: 'Guide' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Remote access' })).toBeVisible();
  // A card per section, two of them side by side; a row is one link, its description too.
  const lefts = await page
    .locator('[data-guide-section]')
    .evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().left)));
  expect(new Set(lefts).size).toBe(2);
  const row = page.getByRole('main').getByRole('link', { name: 'Pair a phone or another device' });
  expect((await row.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  // The search `vitrine guide` runs; the words stay in the address.
  await page.getByRole('searchbox', { name: 'Search the guide' }).fill('how to pair a device');
  const found = page.getByRole('region', { name: 'Pages found' });
  const first = found.getByRole('link').first();
  await expect(first).toHaveAccessibleName('Pair a phone or another device');
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('how to pair a device');
  await first.click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Pair a phone or another device' }),
  ).toBeVisible();

  // A link in the text opens the page it names, here, and Back returns to what was found.
  const article = page.locator('[data-guide-page="remote/pair-a-device"]');
  await article.getByRole('link', { name: 'Turn on remote access' }).first().click();
  await expect(page.locator('[data-guide-page="remote/turn-on-remote-access"]')).toBeVisible();
  await page.goBack();
  await expect(article).toBeVisible();
  await page.goBack();
  await expect(first).toBeVisible();
});

test('the Guide: "how do I begin" finds Start here first, with its numbered steps', async ({
  page,
}) => {
  await page.goto('/guide?q=how+do+I+begin');
  const first = page.getByRole('region', { name: 'Pages found' }).getByRole('link').first();
  await expect(first).toHaveAccessibleName('Start here');
  await first.click();
  const article = page.locator('[data-guide-page="start/start-here"]');
  await expect(
    article.getByRole('heading', { level: 2, name: 'Your first ten minutes' }),
  ).toBeVisible();
  // The steps stand above the pages, each with a link to its page.
  const steps = article.locator('ol').first().locator(':scope > li');
  await expect(steps).toHaveCount(6);
  for (const step of await steps.all()) {
    await expect(step.getByRole('link').first()).toBeVisible();
  }
});

test('⌘B and L fold the list and bring it back; the rail stays and the pane takes the room', async ({
  page,
}) => {
  const session = await hosted(page, 'Shell two');
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${session.id}`);
    await expect(page.locator('[data-terminal-title]')).toHaveText('Shell two');
    const pane = () =>
      page.locator('[data-terminal-bar]').evaluate((el) => el.getBoundingClientRect().width);
    const beside = await pane();
    await blur(page);
    await page.keyboard.press(`${mod}+b`);
    await expect(list(page)).toBeHidden();
    // Folded, every page is still one click away on the rail.
    await expect(column(page).getByRole('link', { name: 'Inbox', exact: true })).toBeVisible();
    await expect(column(page).getByRole('link', { name: 'Settings', exact: true })).toBeVisible();
    await expect.poll(pane).toBeGreaterThan(beside + 200);
    // L, as on the Sessions page before, brings it back; and ⌘B folds it again on another page.
    await blur(page);
    await page.keyboard.press('l');
    await expect(list(page)).toBeVisible();
    await expect.poll(pane).toBeCloseTo(beside, -1);
    await page.goto('/todo');
    await blur(page);
    await page.keyboard.press(`${mod}+b`);
    await expect(list(page)).toBeHidden();
    await column(page).getByRole('link', { name: 'Inbox', exact: true }).click();
    await expect.poll(() => path(page)).toBe('/inbox');
    await blur(page);
    await page.keyboard.press(`${mod}+b`);
    await expect(list(page)).toBeVisible();
  } finally {
    await session.remove();
  }
});

// Six connections are all a browser opens to one address over HTTP/1.1, and a stream keeps one
// (lib/stream-plan.ts): the tabs share theirs (docs/web.md, "Many tabs, few connections").
test('at half a screen the list starts folded; unfolded by hand it stays so through a reload; wider it starts open', async ({
  page,
}) => {
  const column = page.locator('[data-slot="sidebar"][data-state]');
  const state = async (width: number, open: boolean) => {
    await page.setViewportSize({ width, height: 900 });
    await expect(column).toHaveAttribute('data-state', open ? 'expanded' : 'collapsed');
  };
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto('/todo');
  await state(800, false);
  // Its dropdown stands in the bar in its place.
  await expect(page.locator('header [data-session-switcher]')).toBeVisible();
  // Nothing chosen: the window's width alone says, also as it changes.
  await state(1024, true);
  await state(800, false);
  // Unfolded by hand: kept through a reload and at every width.
  await page.keyboard.press('ControlOrMeta+b');
  await state(800, true);
  await page.reload();
  await state(800, true);
  // Folded by hand in a wide window: kept too.
  await state(1024, true);
  await page.keyboard.press('ControlOrMeta+b');
  await state(1024, false);
  await page.reload();
  await state(1024, false);
});

test('two tabs hold one stream of changes: both hear a change, and so does the one left', async ({
  page,
  context,
}) => {
  /** How many times a page opened the stream. */
  const opened = (of: Page) => {
    const streams = { count: 0 };
    of.on('response', (res) => {
      if (new URL(res.url()).pathname === '/api/events') streams.count++;
    });
    return streams;
  };
  const first = await context.newPage();
  const [firsts, seconds] = [opened(first), opened(page)];
  const sessions = [await hosted(page, 'Tabs alpha')];
  try {
    for (const tab of [first, page]) {
      await tab.setViewportSize({ width: 1440, height: 900 });
      await tab.goto('/todo');
      await expect(row(tab, 'Tabs alpha')).toBeVisible();
    }
    sessions.push(await hosted(page, 'Tabs bravo'));
    for (const tab of [first, page]) await expect(row(tab, 'Tabs bravo')).toBeVisible();
    expect([firsts.count, seconds.count]).toEqual([1, 0]);

    await first.close();
    await expect.poll(() => seconds.count).toBe(1);
    sessions.push(await hosted(page, 'Tabs charlie'));
    await expect(row(page, 'Tabs charlie')).toBeVisible();
    expect(seconds.count).toBe(1);
  } finally {
    for (const session of sessions) await session.remove();
  }
});

test('at 390 by 844 the column is a drawer: it opens on the page in view, goes and closes', async ({
  page,
}) => {
  const session = await hosted(page, 'Shell three');
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/todo');
    await expect(page.locator('#main')).toBeVisible();
    const drawer = page.locator('[data-sidebar="sidebar"][data-mobile="true"]');
    await expect(drawer).toHaveCount(0);
    // The page uses the whole width, no sideways scroll.
    const full = await page.evaluate(() => ({
      main: document.getElementById('main')?.getBoundingClientRect().width ?? 0,
      sideways: document.documentElement.scrollWidth > window.innerWidth,
    }));
    expect(full.main).toBeGreaterThan(360);
    expect(full.sideways).toBe(false);

    await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
    await expect(drawer).toBeVisible();
    // It opens on the page in view.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.activeElement;
          return `${el?.tagName}:${el?.getAttribute('aria-label') ?? el?.textContent?.slice(0, 40)}:${el?.closest('[data-slot]')?.getAttribute('data-slot')}`;
        }),
      )
      .toBe('A:To do:tooltip-trigger');
    await expect(drawer.getByRole('navigation', { name: LIST })).toBeVisible();
    await drawer.getByRole('link', { name: 'Inbox', exact: true }).click();
    await expect.poll(() => path(page)).toBe('/inbox');
    await expect(drawer).toHaveCount(0);

    // A row in the drawer opens its session, and the drawer goes.
    await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
    await drawer.locator('[data-session-link]', { hasText: 'Shell three' }).click();
    await expect.poll(() => path(page)).toBe(`/sessions/${session.id}`);
    await expect(drawer).toHaveCount(0);
    await expect(page.locator('[data-terminal-title]')).toHaveText('Shell three');
  } finally {
    // The page is left first: its terminal may still be connecting, and one whose session is removed
    // meanwhile is refused, which the console says as an error.
    await page.goto('about:blank');
    await session.remove();
  }
});

test('the list is compact by default; List density, in its View menu, makes it comfortable at once', async ({
  page,
}) => {
  const session = await hosted(page, 'Shell four');
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/settings?group=sessions');
    const one = list(page).locator('[data-session-row]').filter({ hasText: 'Shell four' });
    await expect(one).toBeVisible();
    // The list's bar ends where the page's does, and its first line stands right under it.
    const [listBar, pageBar] = [
      await list(page).locator('[data-list-bar]').boundingBox(),
      await page.locator('header[data-app-header]').boundingBox(),
    ];
    expect([listBar?.y, listBar?.height]).toEqual([pageBar?.y, pageBar?.height]);
    const first = await list(page).locator('[data-group-heading]').first().boundingBox();
    expect(first?.y ?? 0).toBeGreaterThanOrEqual(40);
    expect(first?.y ?? 99).toBeLessThanOrEqual(80);
    // An idle card: its height, its type, its icon first, its state's mark in the column before the
    // age, and its project's heading.
    await expect(one.locator('[data-state-mark="idle"]')).toBeVisible({ timeout: 15_000 });
    const size = () =>
      one.evaluate((el) => {
        const row = el.getBoundingClientRect();
        const words = el.querySelector('[data-line-words]');
        const mark = el.querySelector('[data-state-mark]')?.getBoundingClientRect();
        const icon = el.querySelector('[data-icon-mark]')?.getBoundingClientRect();
        const heading = document.querySelector('[data-group-heading^="p:"]');
        return {
          row: Math.round(row.height),
          title: words ? getComputedStyle(words).fontSize : '',
          icon: icon ? [Math.round(icon.left - row.left), Math.round(icon.width)] : [],
          words: words ? Math.round(words.getBoundingClientRect().left - row.left) : 0,
          mark: mark ? Math.round(row.right - mark.left - mark.width / 2) : 0,
          heading: Math.round(heading?.getBoundingClientRect().height ?? 0),
        };
      });
    const compact = { row: 36, title: '14px', icon: [10, 18], words: 36, mark: 46, heading: 28 };
    expect(await size()).toEqual(compact);
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH' && r.ok(),
    );
    // The submenu can fold again as the pointer, which jumps here, leaves its entry: opened again then.
    const density = (await openListView(page)).getByRole('menuitem', { name: 'List density' });
    await expect(async () => {
      await density.click({ timeout: 2_000 });
      await page.getByRole('menuitemradio', { name: 'Comfortable' }).click({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await saved;
    await expect.poll(size).toEqual({ ...compact, row: 52 });
  } finally {
    await page.request.patch('/api/settings', { data: { sessionsDensity: 'compact' } });
    await session.remove();
  }
});

test('cards have one corner and stand apart, each in its icon’s colour; a long title is one line, the open one’s too; a key once', async ({
  page,
}) => {
  // A title that is only its ticket key, and one that starts with a key and is long.
  const key = await hosted(page, 'SHOP-907');
  const long = await hosted(
    page,
    'SHOP-908 Coupon rounding on invoices paid in two parts, with a refund in between them',
  );
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/settings');
    const rowOf = (text: string) =>
      list(page).locator('[data-session-row]').filter({ hasText: text });
    const one = rowOf('SHOP-907');
    const two = rowOf('Coupon rounding on invoices');
    await expect(one).toBeVisible();
    await expect(two).toBeVisible();

    // The key once: a title that is only the key shows it alone; one that starts with it, once.
    await expect(one.locator('[data-row-title]')).toHaveText('SHOP-907');
    const longTitle = (await two.locator('[data-row-title]').textContent()) ?? '';
    expect(longTitle.match(/SHOP-908/g)?.length).toBe(1);

    const shape = (row: Locator) =>
      row.evaluate((el) => {
        const words = el.querySelector('[data-line-words]');
        const lineHeight = words ? parseFloat(getComputedStyle(words).lineHeight) : 1;
        return {
          radius: getComputedStyle(el).borderTopLeftRadius,
          lines: Math.round((words?.getBoundingClientRect().height ?? 0) / lineHeight),
          height: Math.round(el.getBoundingClientRect().height),
        };
      });
    const quiet = { radius: '10px', lines: 1 };
    await expect.poll(() => shape(one)).toMatchObject(quiet);
    await expect.poll(() => shape(two)).toMatchObject(quiet);
    // 4 px between a card and the next.
    const gaps = await list(page)
      .locator('ul > li > [data-session-row]')
      .evaluateAll((rows) =>
        rows.slice(1).flatMap((row, i) => {
          const above = rows[i];
          if (!above || above.closest('ul') !== row.closest('ul')) return [];
          return [
            Math.round(row.getBoundingClientRect().top - above.getBoundingClientRect().bottom),
          ];
        }),
      );
    expect(gaps.length).toBeGreaterThan(0);
    expect(new Set(gaps)).toEqual(new Set([4]));
    // Its fill is its icon's colour laid on thinly: not the frame's, and the open one's is stronger.
    const fill = (row: Locator) => row.evaluate((el) => getComputedStyle(el).backgroundColor);
    const [tint, ink] = await two.evaluate((el) => [
      el.style.getPropertyValue('--session-tint'),
      (el.querySelector('[data-icon-mark]') as HTMLElement).style.color,
    ]);
    expect(tint).toMatch(/^var\(--icon-[a-z]+\)$/);
    expect(tint).toBe(ink);
    const resting = await fill(two);
    // The whole title in its tooltip. Opened, the card keeps its line and its height, so the list
    // stays where it is; the session's own bar has the title whole.
    await expect(two.locator('[data-row-title]')).toHaveAttribute('title', /in between them/);
    await two.locator('[data-session-link]').click();
    await expect(two.locator('[data-session-link]')).toHaveAttribute('aria-current', 'page');
    expect(await shape(two)).toMatchObject(quiet);
    await page.mouse.move(900, 600);
    await expect.poll(() => fill(two)).not.toBe(resting);
  } finally {
    await key.remove();
    await long.remove();
  }
});

test('the header’s session switcher: the column folded, ⌘O opens it, typing filters, Enter opens; at 390 the bar is one row', async ({
  page,
}) => {
  const alpha = await hosted(page, 'Switcher alpha');
  const bravo = await hosted(page, 'Switcher bravo');
  const long = await hosted(
    page,
    'Switcher charlie, a title long enough that a phone has to cut it short',
  );
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/todo');
    await expect(page.locator('#main')).toBeVisible();
    await expect(list(page)).toBeVisible();
    // Beside the open column the list is there: no switcher.
    await expect(page.locator('[data-session-switcher]')).toHaveCount(0);
    await blur(page);
    await page.keyboard.press(`${mod}+b`);
    await expect(list(page)).toBeHidden();
    const switcher = page.locator('header [data-session-switcher]');
    await expect(switcher).toBeVisible();
    await expect(switcher).toHaveAccessibleName('Switch session');

    // Its key opens it with the focus in its field; the rows are the column's sessions.
    await blur(page);
    await page.keyboard.press(`${mod}+o`);
    const popup = page.locator('[data-switcher-list]');
    await expect(popup).toBeVisible();
    await expect(popup.getByPlaceholder('Find a session')).toBeFocused();
    await expect(popup.locator('[data-switcher-row]', { hasText: 'Switcher alpha' })).toBeVisible();
    // Each is the session's card, as the column draws it: its colour, 36 px or 52 with a second
    // line, set 4 px apart.
    // Measured once it has opened: it grows to its size.
    await page.evaluate(() =>
      Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY)
          .map((a) => a.finished),
      ).then(() => undefined),
    );
    const cards = await popup.locator('[data-switcher-row]').evaluateAll((all) =>
      all.map((el) => {
        const { y, height } = el.getBoundingClientRect();
        const group = el.closest('[cmdk-group-items]');
        const look = getComputedStyle(el);
        return {
          y,
          height,
          group: group ? [...document.querySelectorAll('[cmdk-group-items]')].indexOf(group) : -1,
          tint: look.getPropertyValue('--session-tint'),
          corner: look.borderTopLeftRadius,
        };
      }),
    );
    for (const [i, card] of cards.entries()) {
      expect([36, 52]).toContain(Math.round(card.height));
      expect(card.tint).toMatch(/^var\(--icon-|^#/);
      expect(card.corner).toBe('10px');
      const above = cards[i - 1];
      if (above?.group === card.group) {
        expect(Math.round(card.y - above.y - above.height)).toBe(4);
      }
    }
    await expect(popup.locator('[data-switcher-new]')).toBeVisible();
    await expect(popup.locator('[data-switcher-all]')).toBeVisible();
    await page.keyboard.type('switcher bravo');
    await expect(popup.locator('[data-switcher-row]')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect.poll(() => path(page)).toBe(`/sessions/${bravo.id}`);
    await expect(popup).toHaveCount(0);
    await expect(page.locator('[data-terminal-title]')).toHaveText('Switcher bravo');
    // Its terminal takes the focus as it attaches, which may be after the title shows. Ctrl+B pressed
    // there is Claude Code's own key, so what follows waits until it has.
    await expect(page.locator('[data-terminal] .xterm-helper-textarea')).toBeFocused();

    // With a session open its bar is the header, and its title is the switcher's button; the
    // list marks the open session.
    await expect(page.locator('header[data-app-header]')).toHaveCount(0);
    const title = page.locator('[data-terminal-bar] [data-session-switcher]');
    await expect(title).toHaveAccessibleName('Switch session: Switcher bravo');
    await title.click();
    await expect(popup.locator('[data-switcher-row][aria-current="page"]')).toContainText(
      'Switcher bravo',
    );
    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
    await blur(page);
    await page.keyboard.press(`${mod}+b`);
    await expect(list(page)).toBeVisible();
    await expect(page.locator('[data-session-switcher]')).toHaveCount(0);

    // At 390 by 844: one row, the title cut with an ellipsis rather than stacked letter by letter.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/sessions/${long.id}`);
    const bar = page.locator('[data-terminal-bar]');
    await expect(bar.locator('[data-terminal-title]')).toContainText('Switcher charlie');
    const shape = await bar.evaluate((el) => {
      const name = el.querySelector<HTMLElement>('[data-terminal-title]');
      return {
        height: el.getBoundingClientRect().height,
        titleHeight: name?.getBoundingClientRect().height ?? 0,
        cut: name ? name.scrollWidth > name.clientWidth : false,
        sideways: el.scrollWidth > el.clientWidth,
      };
    });
    // 40 px, 48 on a coarse pointer; the title one line.
    expect(shape.height).toBeLessThanOrEqual(49);
    expect(shape.titleHeight).toBeLessThan(24);
    expect(shape.cut).toBe(true);
    expect(shape.sideways).toBe(false);
  } finally {
    await alpha.remove();
    await bravo.remove();
    await long.remove();
  }
});

test('the session switcher opened before its list is here: the field has the focus once it comes', async ({
  page,
}) => {
  const delta = await hosted(page, 'Switcher delta');
  let send = () => {};
  const held = new Promise<void>((resolve) => {
    send = resolve;
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route('**/assets/switcher-list-*.js', async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/todo');
    await expect(list(page)).toBeVisible();
    await blur(page);
    await page.keyboard.press(`${mod}+o`);
    await expect(page.getByText('Loading the sessions…')).toBeVisible();
    send();
    const popup = page.locator('[data-switcher-list]');
    await expect(popup.getByPlaceholder('Find a session')).toBeFocused();
    await page.keyboard.type('switcher delta');
    await expect(popup.locator('[data-switcher-row]')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect.poll(() => path(page)).toBe(`/sessions/${delta.id}`);
  } finally {
    send();
    await delta.remove();
  }
});
