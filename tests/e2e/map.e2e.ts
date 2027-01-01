// The Map (docs/map.md) with 300 invented sessions (map-rows.ts), and what it promises for so many:
// far out no session is an element of the page, nothing is asked of the server and nothing enters
// the page as it moves; nearer at most 120 are cards. Then what a person does there: search and go,
// open and come Back to the same place, the next one that waits, the arrow keys, a right click, which
// lines show, a session's own menu that leads here; what a screen reader gets, and a phone's width.
import { expect, type Page, test } from '@playwright/test';
import type { SettingsResponse } from '../../src/shared/types.ts';
import { mapRows } from './map-rows.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const MANY = 300;
const MOST_CARDS = 120;

const stage = (page: Page) => page.locator('[data-map-stage]');
const cards = (page: Page) => page.locator('[data-map-card]');
const chosen = (page: Page) => page.locator('[data-map-card][data-map-chosen]');
const links = (page: Page) =>
  page.getByRole('navigation', { name: 'Sessions on the map' }).getByRole('link');
const zoomOf = async (page: Page) =>
  Number.parseInt((await page.locator('[data-map-zoom]').textContent()) ?? '', 10);

/** The page with so many sessions; the lists are answered here, so nothing runs for them. */
async function open(page: Page, count: number, at = '') {
  const rows = mapRows(count);
  await page.route(/\/api\/hosted-sessions(\?.*)?$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: rows.list }) : route.continue(),
  );
  await page.route(/\/api\/map$/, (route) => route.fulfill({ json: rows.map }));
  await page.goto(`/map${at}`);
  await expect(links(page)).toHaveCount(Object.keys(rows.map.places.nodes).length);
  return rows;
}

/** Moves the map by the wheel for a second, as two fingers do; what the browser saw meanwhile. */
const panned = (page: Page) =>
  page.evaluate(async () => {
    const el = document.querySelector('[data-map-stage]');
    const layer = document.querySelector('[data-map-cards]');
    if (!el || !layer) throw new Error('no map');
    const box = el.getBoundingClientRect();
    let entered = 0;
    const changes = new MutationObserver((list) => {
      for (const change of list) entered += change.addedNodes.length;
    });
    changes.observe(layer, { childList: true, subtree: true });
    const long: number[] = [];
    const tasks = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) long.push(Math.round(entry.duration));
    });
    tasks.observe({ type: 'longtask' });
    const start = performance.now();
    let frames = 0;
    await new Promise<void>((done) => {
      const step = () => {
        frames += 1;
        el.dispatchEvent(
          new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            clientX: box.left + box.width / 2,
            clientY: box.top + box.height / 2,
            deltaX: Math.sin(frames / 12) * 25 + 0.1,
            deltaY: Math.cos(frames / 12) * 25 + 0.1,
          }),
        );
        if (performance.now() - start < 1000) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
    changes.disconnect();
    tasks.disconnect();
    return { frames, entered, longest: Math.max(0, ...long), long: long.length };
  });

test('300 sessions: far out none is in the page and nothing is asked, nearer 120 at most', async ({
  page,
}) => {
  await open(page, MANY);
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'far');
  await expect(cards(page)).toHaveCount(0);

  const asked: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (/^\/api\/(hosted-)?sessions\/[0-9a-f-]{36}/.test(pathname)) asked.push(pathname);
  });
  const far = await panned(page);
  console.log(`far: ${JSON.stringify(far)}`);
  expect(far.entered, 'elements that entered the page while it moved').toBe(0);
  expect(asked, 'what was asked of single sessions').toEqual([]);
  // Loose, for two slow shared cores that draw without a graphics card; docs/map.md has a Mac's.
  expect(far.longest, 'the longest task of the page, in ms').toBeLessThan(250);

  await page.goto('/map?at=1400,900,40');
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'mid');
  await expect(cards(page).first()).toBeVisible();
  const mid = await panned(page);
  const now = await cards(page).count();
  console.log(`mid: ${now} cards, ${JSON.stringify(mid)}`);
  expect(now).toBeGreaterThan(20);
  expect(now).toBeLessThanOrEqual(MOST_CARDS);
  expect(asked).toEqual([]);
});

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`the whole map has its colours, motion: ${motion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await open(page, 60);
    await expect(stage(page)).toHaveAttribute('data-map-stage', 'far');
    // The canvas as it is drawn: a region's ground, tiles in several icons' colours, marks, names.
    const colours = () =>
      page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>('[data-map-stage] canvas');
        const { width, height } = canvas ?? { width: 0, height: 0 };
        const dots = canvas?.getContext('2d')?.getImageData(0, 0, width, height).data ?? [];
        const often = new Map<string, number>();
        for (let i = 0; i < dots.length; i += 4) {
          const colour = `${dots[i]},${dots[i + 1]},${dots[i + 2]},${dots[i + 3]}`;
          often.set(colour, (often.get(colour) ?? 0) + 1);
        }
        // Those that fill a place of their own; the edges of letters have many faint ones.
        return [...often.values()].filter((n) => n > 5000).length;
      });
    await expect.poll(colours).toBeGreaterThan(5);
  });
}

test('search goes to a session, Enter opens it, and Back returns to the same place', async ({
  page,
}) => {
  const { list } = await open(page, 60);
  // A title with a number is one session's alone.
  const target = list.sessions.find((s) => s.state === 'running' && / \d+$/.test(s.title ?? ''));
  if (!target) throw new Error('no session to look for');

  await page.keyboard.press('/');
  const field = page.getByRole('textbox', { name: 'Search the map' });
  await expect(field).toBeFocused();
  // It has a row of its own: in the map it would hide the region in the corner.
  const bottom = await page.getByRole('search').evaluate((el) => el.getBoundingClientRect().bottom);
  const top = await stage(page).evaluate((el) => el.getBoundingClientRect().top);
  expect(top).toBeGreaterThanOrEqual(bottom);
  await field.fill('no session has this name');
  await expect(page.getByText('Nothing found')).toBeVisible();
  await field.fill(target.title ?? '');
  await expect(page.getByRole('search').getByText(/^\d+ sessions?$/)).toBeVisible();
  await field.press('Enter');
  await expect(field).toHaveCount(0);
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'near');
  await expect(chosen(page)).toContainText(target.title ?? '');
  await expect.poll(() => zoomOf(page)).toBe(100);

  // The address has the place by now; opening and Back keep it.
  await expect(page).toHaveURL(/\/map\?at=-?\d+(,|%2C)-?\d+(,|%2C)100$/);
  const place = page.url();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/sessions/${target.id}`));
  await page.goBack();
  await expect(page).toHaveURL(place);
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'near');
  await expect(cards(page).filter({ hasText: target.title ?? '' })).toBeInViewport();
});

test('W goes round those that wait, the arrows go to neighbours, Escape goes back out', async ({
  page,
}) => {
  await open(page, 60);
  const waiting = page.locator('[data-map-card][data-needs]');
  await page.keyboard.press('w');
  await expect(chosen(page)).toHaveAttribute('data-needs', 'true');
  const first = await chosen(page).getAttribute('data-map-card');
  await page.keyboard.press('w');
  await expect(chosen(page)).not.toHaveAttribute('data-map-card', first ?? '');
  await expect(waiting.and(chosen(page))).toBeInViewport();

  const before = await chosen(page).getAttribute('data-map-card');
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft']) {
    await page.keyboard.press(key);
  }
  await expect(chosen(page)).toBeInViewport();
  expect(before).toBeTruthy();
  // The ring and the reader's place are one.
  const key = await chosen(page).getAttribute('data-map-card');
  await expect(page.locator(`[data-map-node="${key}"]`)).toBeFocused();

  await page.keyboard.press('1');
  await expect.poll(() => zoomOf(page)).toBe(100);
  await page.keyboard.press('Escape');
  await expect.poll(() => zoomOf(page)).toBeLessThan(100);
  // The whole map: its tile says what it is, until the next Escape lets it go.
  await page.keyboard.press('0');
  const label = page.locator(`[data-map-label="${key}"]`);
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'far');
  await expect(label).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(label).toHaveCount(0);
});

test('a click chooses, a right click opens the row’s menu, and a session’s menu leads here', async ({
  page,
}) => {
  await open(page, 12);
  const card = cards(page).first();
  await card.click();
  await expect(card).toHaveAttribute('data-map-chosen', 'true');
  await card.click({ button: 'right' });
  const menu = page.getByRole('menu').first();
  await expect(menu.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Open elsewhere' }).hover();
  await expect(page.getByRole('menuitem', { name: 'Map', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  const id = (await card.getAttribute('data-map-card')) ?? '';
  await page.goto(`/map?to=${id}`);
  await expect(chosen(page)).toHaveAttribute('data-map-card', id);
  await expect.poll(() => zoomOf(page)).toBe(100);
  await expect(page).not.toHaveURL(/to=/);
});

test('a region’s name stays at the top of the window while its head is above it', async ({
  page,
}) => {
  const { map } = await open(page, 60);
  const [lowest] = Object.values(map.places.nodes).sort((a, b) => b.row - a.row);
  if (!lowest || lowest.row < 2) throw new Error('no region is taller than the window');
  await page.goto(`/map?to=${encodeURIComponent(lowest.key)}`);
  await expect(chosen(page)).toHaveAttribute('data-map-card', lowest.key);
  await expect.poll(() => zoomOf(page)).toBe(100);
  // Pressed there, over the cards, the whole region shows.
  const box = await stage(page).boundingBox();
  if (!box) throw new Error('no map');
  await page.mouse.click(box.x + box.width / 2, box.y + 10);
  await expect.poll(() => zoomOf(page)).toBeLessThan(80);
});

test('which lines show is kept', async ({ page }) => {
  const kept = async () => {
    const res = await page.request.get('/api/settings');
    return ((await res.json()) as SettingsResponse).settings.mapLines;
  };
  await open(page, 60);
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  const files = page.getByRole('menuitemcheckbox', { name: 'Same files' });
  await expect(files).toBeChecked();
  await files.click();
  await expect(files).not.toBeChecked();
  await expect.poll(kept).toEqual(['started']);
  await files.click();
  await expect.poll(kept).toEqual(['started', 'files']);
});

test('a screen reader gets every session as a link under its region, with one Tab stop', async ({
  page,
}) => {
  const { map } = await open(page, MANY);
  const nav = page.getByRole('navigation', { name: 'Sessions on the map' });
  await expect(nav.getByRole('heading')).toHaveCount(Object.keys(map.places.regions).length);
  await expect(nav.getByRole('heading', { name: /^Checkout, team, 5 sessions/ })).toHaveCount(1);
  expect(await links(page).evaluateAll((all) => all.filter((a) => a.tabIndex === 0).length)).toBe(
    1,
  );
  // What the canvas draws, the list says: who started whom.
  await expect(links(page).filter({ hasText: 'Started by' }).first()).toBeAttached();
});

test('on a phone’s width nothing goes sideways and the map shows', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await open(page, 60);
  await expect(stage(page)).toBeVisible();
  const { wide, room, high } = await page.evaluate(() => ({
    wide: document.documentElement.scrollWidth,
    room: document.documentElement.clientWidth,
    high: document.querySelector('[data-map-stage]')?.getBoundingClientRect().height ?? 0,
  }));
  expect(wide).toBeLessThanOrEqual(room);
  expect(high).toBeGreaterThan(400);
  await page.getByRole('button', { name: 'Search the map' }).click();
  await expect(page.getByRole('textbox', { name: 'Search the map' })).toBeInViewport();
});
